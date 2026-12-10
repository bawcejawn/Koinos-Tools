// Gas and griefing tests of the FEE version of the EVM swap contract (HtlcSwapFee.sol, afp-htlc-fee/2) on a local
// Hardhat chain. TEST ONLY. A claim makes two payments (receiver and fee wallet), so these check that:
//  - at the lowest gas limit a claim goes through with, BOTH payments are made (nothing is starved into "waiting");
//  - one gas below, the contract's own check refuses the whole claim (it can't be forced into "waiting", and nothing
//    runs out of gas after the check);
//  - a receiver or a fee wallet that burns all its gas, or refuses coins, only makes its own payment wait, and the
//    claim still counts with the page's gas limit (CLAIM_GAS_FEE);
//  - payOut / payOutFee pay the waiting parts to the right wallet only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compile } from '../evm/build.js';
import { NATIVE, readEvmBalance, selector, topic } from '../src/evm.js';
import { buildEvmTestContracts } from './build-test-contracts.js';
import { reverted, startEvmChain } from './evm-chain.js';

const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
export const CLAIM_GAS_FEE = 1_300_000n; // what a page should send with a claim on this contract

test('EVM swap contract with fee: gas boundary and griefing', { timeout: 5 * 60_000 }, async (t) => {
  const evm = await startEvmChain({ port: 18645 });
  t.after(() => evm.stop());
  const built = compile('HtlcSwapFee');
  assert.equal(createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex'),
    readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim(), 'tests run the published build');
  const T = buildEvmTestContracts();
  const [D, A, B, C, FEE] = evm.accounts.map((a) => a.toLowerCase());
  const deployFee = async (feeTo) => (await evm.deploy(D, `${built.bytecode}${addrWord(feeTo)}`)).toLowerCase();
  const E = await deployFee(FEE);
  const enc = (s, d) => `${'40'.padStart(64, '0')}${d.toString(16).padStart(64, '0')}${s.length.toString(16).padStart(64, '0')}${Buffer.from(s).toString('hex').padEnd(64, '0')}`;
  const USDC = (await evm.deploy(D, `${T.TestToken}${enc('USDC', 6)}`)).toLowerCase();

  const LOCK = selector('lock(address,address,uint256,bytes32,uint64,uint256)');
  const CLAIM = selector('claim(uint256,bytes32)');
  const now = async () => Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp));
  const readLock = async (c, id) => {
    const out = (await evm.raw('eth_call', [{ to: c, data: `${selector('getLock(uint256)')}${word(id)}` }, 'latest'])).slice(2);
    const w = (i) => BigInt(`0x${out.slice(64 * i, 64 * (i + 1))}`);
    return { state: Number(w(8)), payout: Number(w(10)), fee: w(11), feePayout: Number(w(12)) };
  };
  const lockCount = async (c) => BigInt(await evm.raw('eth_call', [{ to: c, data: selector('lockCount()') }, 'latest']));
  // locks `amount` (fee = the full 0.15%) and returns { id, secret }
  const lock = async (c, { token = NATIVE, receiver = A, amount = 10n ** 18n } = {}) => {
    const secret = randomBytes(32).toString('hex');
    const hashlock = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
    const fee = (amount * 15n) / 10000n;
    if (token !== NATIVE) {
      await evm.send(D, { to: token, data: `${selector('mint(address,uint256)')}${addrWord(B)}${word(amount)}` });
      await evm.send(B, { to: token, data: `${selector('approve(address,uint256)')}${addrWord(c)}${word(amount)}` });
    }
    await evm.send(B, {
      to: c, data: `${LOCK}${addrWord(receiver)}${addrWord(token)}${word(amount)}${hashlock}${word((await now()) + 86400)}${word(fee)}`,
      value: token === NATIVE ? `0x${amount.toString(16)}` : '0x0',
    });
    return { id: await lockCount(c), secret, fee, amount };
  };
  const claimData = (id, secret) => `${CLAIM}${word(id)}${secret}`;
  const passes = async (c, data, g) => {
    try { await evm.raw('eth_call', [{ from: C, to: c, data, gas: `0x${g.toString(16)}` }, 'latest']); return ''; } catch (e) { return String(e.message) || 'failed'; }
  };
  const lowest = async (c, data) => {
    let lo = 21_000n;
    let hi = CLAIM_GAS_FEE;
    assert.equal(await passes(c, data, hi), '', 'the page gas limit is enough');
    while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (!(await passes(c, data, mid))) hi = mid; else lo = mid; }
    return hi;
  };

  await t.test('lowest gas: both paid; one below: the contract refuses the whole claim', async () => {
    for (const token of [NATIVE, USDC, (await evm.deploy(D, T.SlowBalanceToken)).toLowerCase()]) {
      const l = await lock(E, { token, amount: token === USDC ? 5n * 10n ** 6n : 10n ** 18n });
      const data = claimData(l.id, l.secret);
      const hi = await lowest(E, data);
      t.diagnostic(`${token === NATIVE ? 'coin' : token === USDC ? 'USDC-like' : 'slow balance'}: lowest gas ${hi}`);
      assert.ok((hi * 115n) / 100n <= CLAIM_GAS_FEE, 'the page gas limit is at least 15% above the lowest');
      assert.match(await passes(E, data, hi - 1n), /not enough gas/, 'one below: the contract\'s own check, never out of gas after it');
      const feeBefore = await readEvmBalance(evm.url, token, FEE);
      assert.equal(await reverted(evm.send(C, { to: E, data, gas: `0x${hi.toString(16)}` })), 'ok');
      const got = await readLock(E, l.id);
      assert.deepEqual([got.state, got.payout, got.feePayout], [2, 1, 1], 'claimed, receiver PAID, fee PAID at the boundary');
      assert.equal(await readEvmBalance(evm.url, token, FEE) - feeBefore, l.fee);
    }
  });

  await t.test('a receiver that burns all its gas: the claim counts, the fee is paid, the receiver waits', async () => {
    const GB = (await evm.deploy(D, T.GasBurner)).toLowerCase();
    const l = await lock(E, { receiver: GB });
    const feeBefore = await readEvmBalance(evm.url, NATIVE, FEE);
    assert.equal(await reverted(evm.send(C, { to: E, data: claimData(l.id, l.secret), gas: `0x${CLAIM_GAS_FEE.toString(16)}` })), 'ok');
    const got = await readLock(E, l.id);
    assert.deepEqual([got.state, got.payout, got.feePayout], [2, 2, 1]);
    assert.equal(await readEvmBalance(evm.url, NATIVE, FEE) - feeBefore, l.fee);
    assert.notEqual(await reverted(evm.send(C, { to: E, data: `${selector('payOut(uint256)')}${word(l.id)}`, gas: '0x7a120' })), 'ok', 'still refused: stays for that receiver');
    assert.match(await reverted(evm.send(C, { to: E, data: `${selector('payOutFee(uint256)')}${word(l.id)}` })), /no waiting fee/);
  });

  await t.test('a fee wallet that burns its gas or refuses coins: the receiver is paid, the fee waits, and only goes to it', async () => {
    for (const bad of [T.GasBurner, T.NoReturnToken]) {
      const W = (await evm.deploy(D, bad)).toLowerCase();
      const E2 = await deployFee(W);
      const l = await lock(E2, { receiver: A });
      const aBefore = await readEvmBalance(evm.url, NATIVE, A);
      assert.equal(await reverted(evm.send(C, { to: E2, data: claimData(l.id, l.secret), gas: `0x${CLAIM_GAS_FEE.toString(16)}` })), 'ok');
      const got = await readLock(E2, l.id);
      assert.deepEqual([got.state, got.payout, got.feePayout], [2, 1, 2]);
      assert.equal(await readEvmBalance(evm.url, NATIVE, A) - aBefore, l.amount - l.fee, 'receiver got amount - fee');
      assert.equal(await readEvmBalance(evm.url, NATIVE, E2), l.fee, 'only the fee stays in the contract');
      assert.notEqual(await reverted(evm.send(C, { to: E2, data: `${selector('payOutFee(uint256)')}${word(l.id)}`, gas: '0x7a120' })), 'ok');
      assert.equal(await readEvmBalance(evm.url, NATIVE, E2), l.fee);
    }
  });

  await t.test('a frozen fee wallet (USDC-style freeze): receiver paid, fee waits, payOutFee pays it once unfrozen', async () => {
    const F = (await evm.deploy(D, T.FreezableToken)).toLowerCase();
    const l = await lock(E, { token: F });
    await evm.send(D, { to: F, data: `${selector('freeze(address,bool)')}${addrWord(FEE)}${word(1)}` });
    assert.equal(await reverted(evm.send(C, { to: E, data: claimData(l.id, l.secret), gas: `0x${CLAIM_GAS_FEE.toString(16)}` })), 'ok');
    assert.deepEqual(Object.values(await readLock(E, l.id)).slice(0, 2).concat((await readLock(E, l.id)).feePayout), [2, 1, 2]);
    assert.equal(await readEvmBalance(evm.url, F, A), l.amount - l.fee);
    await evm.send(D, { to: F, data: `${selector('freeze(address,bool)')}${addrWord(FEE)}${word(0)}` });
    assert.equal(await reverted(evm.send(C, { to: E, data: `${selector('payOutFee(uint256)')}${word(l.id)}` })), 'ok');
    assert.equal(await readEvmBalance(evm.url, F, FEE), l.fee);
    assert.equal(await readEvmBalance(evm.url, F, E), 0n);
    assert.match(await reverted(evm.send(C, { to: E, data: `${selector('payOutFee(uint256)')}${word(l.id)}` })), /no waiting fee/, 'never twice');
  });

  await t.test('lock rules: fee over 0.15% refused, the fee wallet can not be the receiver, no fee wallet no contract', async () => {
    const amount = 10n ** 18n;
    const h = '11'.repeat(32);
    const call = (receiver, fee) => ({ to: E, data: `${LOCK}${addrWord(receiver)}${addrWord(NATIVE)}${word(amount)}${h}`, value: `0x${amount.toString(16)}` });
    const at = async () => word((await now()) + 86400);
    assert.match(await reverted(evm.send(B, { ...call(A), data: `${call(A).data}${await at()}${word((amount * 15n) / 10000n + 1n)}` })), /at most 0\.15%/);
    assert.match(await reverted(evm.send(B, { ...call(FEE), data: `${call(FEE).data}${await at()}${word(0)}` })), /bad receiver/);
    assert.notEqual(await reverted(evm.send(D, { data: `${built.bytecode}${'0'.repeat(64)}`, gas: '0x1c9c380' })), 'ok');
  });

  // AB-115: the sender alone, from the deadline on, can send the refund to another wallet: the whole amount, no fee
  await t.test('refundTo: the sender only, after the deadline, the whole amount and no fee, never to the contract', async () => {
    const RT = selector('refundTo(uint256,address)');
    for (const token of [NATIVE, USDC]) {
      const eBefore = await readEvmBalance(evm.url, token, E);
      const l = await lock(E, { token, amount: token === USDC ? 5n * 10n ** 6n : 10n ** 18n });
      const to = (who) => ({ to: E, data: `${RT}${word(l.id)}${addrWord(who)}`, value: '0x0' });
      assert.match(await reverted(evm.send(B, to(C))), /not yet/);
      await evm.raw('evm_increaseTime', [86400 + 5]);
      await evm.raw('evm_mine');
      assert.match(await reverted(evm.send(C, to(C))), /only the sender/);
      assert.match(await reverted(evm.send(B, to(E))), /bad wallet/);
      assert.match(await reverted(evm.send(B, to(NATIVE))), /bad wallet/);
      const cBefore = await readEvmBalance(evm.url, token, C);
      const feeBefore = await readEvmBalance(evm.url, token, FEE);
      const r = await evm.send(B, to(C));
      assert.ok(r.logs.some((g) => g.topics[0] === topic('RefundedTo(uint256,address)') && BigInt(g.topics[1]) === l.id), 'RefundedTo names the lock');
      assert.equal(await readEvmBalance(evm.url, token, C), cBefore + l.amount, 'the whole amount, to the wallet the sender named');
      assert.equal(await readEvmBalance(evm.url, token, FEE), feeBefore, 'no fee on a refund');
      assert.equal(await readEvmBalance(evm.url, token, E), eBefore);
      assert.equal((await readLock(E, l.id)).state, 3);
      assert.match(await reverted(evm.send(B, to(C))), /no open lock/);
    }
  });
});
