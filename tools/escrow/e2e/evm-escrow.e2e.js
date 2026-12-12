// A Few Pools' EVM escrow with a fee (tools/escrow/evm/EscrowFee.sol, afp-escrow-fee/3) on a local Hardhat chain.
// TEST ONLY. Checks every rule, every coin, the fee limits, the attacks (fee-on-transfer tokens, reentry, frozen
// wallets), and a random run that checks after every step that the contract holds exactly what open deals put in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { compile, ESCROW_SOL } from '../../cross-chain-swap/evm/build.js';
import { NATIVE, readEvmBalance, selector, topic } from '../../cross-chain-swap/src/evm.js';
import { buildEvmTestContracts } from '../../cross-chain-swap/e2e/build-test-contracts.js';
import { reverted, startEvmChain } from '../../cross-chain-swap/e2e/evm-chain.js';
import {
  ESCROW_GAS, buildEvmCancel, buildEvmCancelTo, buildEvmMake, buildEvmTake, checkEvmEscrow, checkEvmEscrowCreation, dealIdFromReceipt, escrowDeployData, maxEscrowFee, readEvmDeal,
} from '../src/evm-escrow.js';

const solc = createRequire(new URL('../../cross-chain-swap/evm/package.json', import.meta.url))('solc');
function compileTest(name, src) {
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources: { 'T.sol': { content: src } },
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
  })));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  return `0x${out.contracts['T.sol'][name].evm.bytecode.object}`;
}
// TEST ONLY (audit AB-101): creation code that writes a fake open deal (maker = `maker`, `amount` of the chain's coin)
// at deal number `id`, optionally sets dealCount, and then puts the GENUINE escrow runtime code at the address.
const planter = ({ runtime, feeTo, maker, amount, deadline, id, count = 0n }) => compileTest('Planter', `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
contract Planter {
  constructor() payable {
    bytes memory rt = hex"${runtime.replace(/^0x/, '')}";
    bytes32 base = keccak256(abi.encode(uint256(${id}), uint256(2))); // deals: slot 2
    assembly {
      sstore(0, ${feeTo})
      sstore(1, ${count})
      sstore(base, ${maker})
      sstore(add(base, 3), ${amount})
      sstore(add(base, 4), 0x000000000000000000000000000000000000dEaD)
      sstore(add(base, 5), 1)
      sstore(add(base, 6), or(${deadline}, shl(192, 1)))
      return(add(rt, 32), mload(rt))
    }
  }
}`);
// TEST ONLY (audit AB-105): keeps 10% of every transfer() (not transferFrom), so pulls arrive in full but payouts don't.
const OUT_TAX = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
contract OutTaxToken {
  mapping(address => uint256) public balanceOf;
  mapping(address => mapping(address => uint256)) public allowance;
  function mint(address to, uint256 v) external { balanceOf[to] += v; }
  function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
  function transferFrom(address f, address to, uint256 v) external returns (bool) {
    allowance[f][msg.sender] -= v; balanceOf[f] -= v; balanceOf[to] += v; return true;
  }
  function transfer(address to, uint256 v) external returns (bool) {
    balanceOf[msg.sender] -= v; uint256 tax = v / 10; balanceOf[address(0xdead)] += tax; balanceOf[to] += v - tax; return true;
  }
}`;

const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const hex = (v) => `0x${BigInt(v).toString(16)}`;
const MAKE = selector('make(address,uint256,address,uint256,address,uint64)');
const TAKE = selector('take(uint256,address,address,uint256,address,uint256,uint256,uint256)'); // names the maker (AB-154)
const CANCEL = selector('cancel(uint256)');
const RETURN = selector('returnExpired(uint256)');
const fee = (v) => (BigInt(v) * 15n) / 10000n;

// A tiny seeded random source, so a failing run can be repeated with FUZZ_SEED.
function rng(seed) {
  let s = BigInt(seed) || 1n;
  return (n) => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number((s >> 33n) % BigInt(n));
  };
}

test('EVM escrow with fee (afp-escrow-fee/3) on a local chain', { timeout: 10 * 60_000 }, async (t) => {
  const evm = await startEvmChain({ port: 18655 });
  t.after(() => evm.stop());
  const built = compile('EscrowFee', ESCROW_SOL);
  assert.equal(createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex'),
    readFileSync(new URL('../evm/runtime-fee.sha256', import.meta.url), 'utf8').trim(), 'tests run the published build');
  const T = buildEvmTestContracts();
  const [D, M, K, X, FEE] = evm.accounts.map((a) => a.toLowerCase()); // deployer, maker, taker, stranger, fee wallet
  const enc = (s, d) => `${'40'.padStart(64, '0')}${d.toString(16).padStart(64, '0')}${s.length.toString(16).padStart(64, '0')}${Buffer.from(s).toString('hex').padEnd(64, '0')}`;
  const deploy = async (code) => (await evm.deploy(D, code)).toLowerCase();
  const E = await deploy(`${built.bytecode}${addrWord(FEE)}`);
  const USDC = await deploy(`${T.FreezableToken}`);
  const WETH = await deploy(`${T.TestToken}${enc('WETH', 18)}`);
  const USDT = await deploy(T.NoReturnToken);

  const call = async (c, data) => (await evm.raw('eth_call', [{ to: c, data }, 'latest'])).slice(2);
  const nowTs = async () => Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp));
  const dealCount = async () => BigInt(`0x${await call(E, selector('dealCount()'))}`);
  const readDeal = async (id) => {
    const out = await call(E, `${selector('getDeal(uint256)')}${word(id)}`);
    const w = (i) => BigInt(`0x${out.slice(64 * i, 64 * (i + 1))}`);
    const a = (i) => `0x${out.slice(64 * i + 24, 64 * (i + 1))}`;
    return { maker: a(0), taker: a(1), sellToken: a(2), sellAmount: w(3), wantToken: a(4), wantAmount: w(5), deadline: w(6), state: Number(w(9)), payFee: w(10), getFee: w(11) };
  };
  const bal = (token, who) => readEvmBalance(evm.url, token, who);
  // gives `who` `amount` of a test token and lets the escrow pull it
  const fund = async (token, who, amount) => {
    if (token === NATIVE) return;
    await evm.send(D, { to: token, data: `${selector('mint(address,uint256)')}${addrWord(who)}${word(amount)}` });
    await evm.send(who, { to: token, data: `${selector('approve(address,uint256)')}${addrWord(E)}${word(amount)}` });
  };
  const make = async ({ from = M, sell = WETH, sellAmount = 10n ** 18n, want = USDC, wantAmount = 3000n * 10n ** 6n, taker = NATIVE, days = 7, value } = {}) => {
    await fund(sell, from, sellAmount);
    await evm.send(from, {
      to: E, data: `${MAKE}${addrWord(sell)}${word(sellAmount)}${addrWord(want)}${word(wantAmount)}${addrWord(taker)}${word((await nowTs()) + days * 86400)}`,
      value: hex(value ?? (sell === NATIVE ? sellAmount : 0n)), gas: hex(500_000),
    });
    return dealCount();
  };
  const takeData = (id, d, pf = 0n, gf = 0n) => `${TAKE}${word(id)}${addrWord(d.maker ?? NATIVE)}${addrWord(d.sellToken)}${word(d.sellAmount)}${addrWord(d.wantToken)}${word(d.wantAmount)}${word(pf)}${word(gf)}`;
  // terms: what the taker was shown (default: the stored deal, what an honest node shows)
  const take = async (id, { from = K, payFee, getFee, value, fundIt = true, terms } = {}) => {
    const d = await readDeal(id);
    const pf = payFee ?? fee(d.wantAmount);
    const gf = getFee ?? fee(d.sellAmount);
    const seen = { ...d, ...terms };
    if (fundIt) await fund(d.wantToken, from, d.wantAmount + pf);
    return evm.send(from, {
      to: E, data: `${TAKE}${word(id)}${addrWord(seen.maker)}${addrWord(seen.sellToken)}${word(seen.sellAmount)}${addrWord(seen.wantToken)}${word(seen.wantAmount)}${word(pf)}${word(gf)}`,
      value: hex(value ?? (d.wantToken === NATIVE ? d.wantAmount + pf : 0n)), gas: hex(600_000),
    });
  };

  await t.test('AB-124: a take names the terms the taker reviewed; a lying node\'s deal is refused', async () => {
    // The maker sells a worthless token; a lying node shows the taker WETH (or other amounts) instead.
    const JUNK = await deploy(`${T.TestToken}${enc('JUNK', 18)}`);
    const id = await make({ sell: JUNK, sellAmount: 10n ** 18n, want: USDC, wantAmount: 10n ** 6n });
    const before = await bal(USDC, K);
    for (const terms of [{ sellToken: WETH }, { sellAmount: 10n ** 19n }, { wantToken: USDT }, { wantAmount: 10n ** 5n }, { maker: X }, { maker: NATIVE }]) { // maker: AB-154
      assert.match(await reverted(take(id, { terms })), /not the ones you reviewed/, JSON.stringify(terms, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
    }
    assert.equal((await readDeal(id)).state, 1, 'still open');
    assert.equal(await bal(JUNK, K), 0n);
    // the taker funded each try but paid nothing
    assert.ok(await bal(USDC, K) >= before);
    assert.equal(await reverted(take(id)), 'ok', 'the real terms work');
    assert.equal(await bal(JUNK, K), 10n ** 18n - fee(10n ** 18n));
  });

  await t.test('the fee wallet is fixed at deploy; a zero fee wallet is refused', async () => {
    assert.equal(`0x${(await call(E, selector('feeTo()'))).slice(24)}`, FEE);
    assert.notEqual(await reverted(evm.deploy(D, `${built.bytecode}${word(0)}`)), 'ok');
  });

  await t.test('token for token: the maker gets exactly the price, the taker the rest, the fee wallet both fees', async () => {
    const id = await make();
    const d = await readDeal(id);
    const before = { mU: await bal(USDC, M), kW: await bal(WETH, K), fU: await bal(USDC, FEE), fW: await bal(WETH, FEE) };
    assert.equal(await reverted(take(id)), 'ok');
    assert.equal(await bal(USDC, M) - before.mU, d.wantAmount, 'maker: exactly what they asked');
    assert.equal(await bal(WETH, K) - before.kW, d.sellAmount - fee(d.sellAmount), 'taker: the tokens less 0.15%');
    assert.equal(await bal(USDC, FEE) - before.fU, fee(d.wantAmount));
    assert.equal(await bal(WETH, FEE) - before.fW, fee(d.sellAmount));
    assert.equal(await bal(USDC, E), 0n);
    assert.equal(await bal(WETH, E), 0n);
    const after = await readDeal(id);
    assert.deepEqual([after.state, after.taker, after.payFee, after.getFee], [2, K, fee(d.wantAmount), fee(d.sellAmount)]);
    assert.match(await reverted(take(id)), /no open deal/, 'a deal is taken once');
  });

  await t.test('the chain\'s own coin on either side, and a token that returns nothing (USDT style)', async () => {
    const a = await make({ sell: NATIVE, sellAmount: 2n * 10n ** 18n, want: USDT, wantAmount: 5000n * 10n ** 6n });
    const feeEth = await bal(NATIVE, FEE);
    assert.equal(await reverted(take(a)), 'ok');
    assert.equal(await bal(NATIVE, FEE) - feeEth, fee(2n * 10n ** 18n));
    assert.equal(await bal(USDT, FEE), fee(5000n * 10n ** 6n));
    assert.equal(await bal(NATIVE, E), 0n);
    const b = await make({ sell: USDT, sellAmount: 100n * 10n ** 6n, want: NATIVE, wantAmount: 10n ** 16n });
    const mEth = await bal(NATIVE, M);
    assert.match(await reverted(take(b, { value: 10n ** 16n })), /send exactly the amount/, 'the fee must be sent too');
    assert.equal(await reverted(take(b)), 'ok');
    assert.equal(await bal(NATIVE, M) - mEth, 10n ** 16n);
  });

  await t.test('fees: up to 0.15% of each side, zero allowed, more refused', async () => {
    const id = await make();
    const d = await readDeal(id);
    assert.match(await reverted(take(id, { payFee: fee(d.wantAmount) + 1n })), /at most 0.15%/);
    assert.match(await reverted(take(id, { getFee: fee(d.sellAmount) + 1n })), /at most 0.15%/);
    assert.equal(await reverted(take(id, { payFee: 0n, getFee: 0n })), 'ok', 'a smaller fee (the $30 cap) is fine');
  });

  await t.test('who may take, cancel and return; deadlines', async () => {
    const only = await make({ taker: K });
    assert.match(await reverted(take(only, { from: X })), /another wallet/);
    assert.match(await reverted(take(only, { from: M })), /own deal/);
    assert.match(await reverted(evm.send(X, { to: E, data: `${CANCEL}${word(only)}` })), /only the maker/);
    assert.match(await reverted(evm.send(X, { to: E, data: `${RETURN}${word(only)}` })), /not yet/);
    const w = await bal(WETH, M);
    // AB-154: Cancelled(id, to) names the maker for a plain cancel and for a return after the deadline
    const cancelledTo = (r, id) => {
      const ev = r.logs.find((l) => l.topics[0] === topic('Cancelled(uint256,address)'));
      return ev && BigInt(ev.topics[1]) === BigInt(id) ? `0x${ev.topics[2].slice(26)}`.toLowerCase() : null;
    };
    assert.equal(cancelledTo(await evm.send(M, { to: E, data: `${CANCEL}${word(only)}` }), only), M.toLowerCase());
    assert.equal(await bal(WETH, M) - w, 10n ** 18n, 'cancel returns everything, no fee');
    assert.match(await reverted(take(only)), /no open deal/);

    const late = await make({ days: 1 });
    await evm.later(86400);
    assert.match(await reverted(take(late)), /deadline has passed/);
    const w2 = await bal(WETH, M);
    assert.equal(cancelledTo(await evm.send(X, { to: E, data: `${RETURN}${word(late)}` }), late), M.toLowerCase(), 'anyone can return it, to the maker');
    assert.equal(await bal(WETH, M) - w2, 10n ** 18n, 'to the maker only');
  });

  await t.test('make rules', async () => {
    const at = await nowTs();
    const m = (sell, sa, want, wa, taker, dl, value = 0n) => reverted(evm.send(M, { to: E, data: `${MAKE}${addrWord(sell)}${word(sa)}${addrWord(want)}${word(wa)}${addrWord(taker)}${word(dl)}`, value: hex(value), gas: hex(500_000) }));
    assert.match(await m(NATIVE, 1n, NATIVE, 1n, NATIVE, at + 999, 1n), /different tokens/);
    assert.match(await m(NATIVE, 0n, USDC, 1n, NATIVE, at + 999), /more than 0/);
    assert.match(await m(NATIVE, 1n, USDC, 0n, NATIVE, at + 999, 1n), /more than 0/);
    assert.match(await m(NATIVE, 1n, USDC, 1n, M, at + 999, 1n), /bad taker/);
    assert.match(await m(NATIVE, 1n, USDC, 1n, NATIVE, at, 1n), /in the future/);
    assert.match(await m(NATIVE, 1n, USDC, 1n, NATIVE, at + 367 * 86400, 1n), /366 days/);
    assert.match(await m(NATIVE, 2n, USDC, 1n, NATIVE, at + 999, 1n), /exactly the amount/);
    assert.match(await m(NATIVE, 1n, X, 1n, NATIVE, at + 999, 1n), /token contract/, 'a wallet is not a token');
    await fund(WETH, M, 5n);
    assert.match(await m(WETH, 5n, USDC, 1n, NATIVE, at + 999, 1n), /no coins with a token/);
  });

  await t.test('fee-on-transfer tokens are refused on both sides', async () => {
    const FT = await deploy(T.FeeToken);
    await fund(FT, M, 10n ** 18n);
    assert.match(await reverted(make({ sell: FT })), /full amount/);
    const id = await make({ want: FT, wantAmount: 10n ** 18n });
    assert.match(await reverted(take(id)), /full amount/);
    assert.equal((await readDeal(id)).state, 1, 'still open');
  });

  await t.test('a frozen fee wallet makes the whole take fail and nothing moves; with no fee in that token it goes through', async () => {
    const id = await make({ want: USDC, wantAmount: 10n ** 6n });
    await evm.send(D, { to: USDC, data: `${selector('freeze(address,bool)')}${addrWord(FEE)}${word(1)}` });
    const kU = await bal(USDC, K);
    assert.notEqual(await reverted(take(id)), 'ok');
    assert.equal((await readDeal(id)).state, 1);
    assert.equal(await bal(USDC, K), kU + 10n ** 6n + fee(10n ** 6n), 'the taker keeps their USDC (funded, not taken)');
    assert.equal(await reverted(take(id, { payFee: 0n, fundIt: false })), 'ok', 'with no USDC fee nothing goes to the frozen wallet');
    await evm.send(D, { to: USDC, data: `${selector('freeze(address,bool)')}${addrWord(FEE)}${word(0)}` });
  });

  await t.test('reentry from a token is refused (busy), and the take still pays everyone once', async () => {
    const R = await deploy(T.ReenterToken);
    const exp = await make({ days: 1 });
    await evm.later(86400 + 10);
    // without the busy lock this call would go through: the deal is past its deadline and anyone may return it
    const hook = `${RETURN}${word(exp)}`;
    await evm.send(D, { to: R, data: `${selector('arm(address,bytes)')}${addrWord(E)}${word(64)}${word((hook.length - 2) / 2)}${hook.slice(2).padEnd(128, '0')}` });
    const probe = await make({ sell: R, sellAmount: 10n ** 18n, want: USDC, wantAmount: 10n ** 6n });
    const kR = await bal(R, K);
    assert.equal(await reverted(take(probe)), 'ok');
    assert.equal(BigInt(`0x${await call(R, selector('tried()'))}`), 1n, 'the token tried');
    assert.equal(BigInt(`0x${await call(R, selector('reentered()'))}`), 0n, 'and was refused');
    assert.equal(await bal(R, K) - kR, 10n ** 18n - fee(10n ** 18n), 'the take paid once');
    assert.equal((await readDeal(exp)).state, 1, 'the expired deal was not touched by the reentry');
    assert.equal(await reverted(evm.send(X, { to: E, data: `${RETURN}${word(exp)}` })), 'ok', 'and can be returned normally');
  });

  await t.test('a token that moves slightly less: a take fails as a whole, the maker can still get out', async () => {
    const S = await deploy(T.ShortToken);
    const id = await make({ sell: S, sellAmount: 10n ** 18n });
    const other = await make({ sell: S, sellAmount: 10n ** 18n });
    await evm.send(D, { to: S, data: `${selector('setShort(bool)')}${word(1)}` });
    assert.match(await reverted(take(id)), /different amount/);
    assert.equal(await reverted(evm.send(M, { to: E, data: `${CANCEL}${word(id)}` })), 'ok');
    assert.equal(await bal(S, E), 10n ** 18n + 1n, 'the other deal is still fully covered (plus the 1 unit left over)');
    await evm.send(D, { to: S, data: `${selector('setShort(bool)')}${word(0)}` });
    assert.equal(await reverted(take(other)), 'ok');
  });

  await t.test('edges: coins sent with a token, the escrow as taker, take and return at the exact deadline', async () => {
    const id = await make({ want: USDC, wantAmount: 10n ** 6n });
    assert.match(await reverted(take(id, { value: 1n })), /no coins with a token/);
    const at = await nowTs();
    assert.match(await reverted(evm.send(M, { to: E, data: `${MAKE}${addrWord(NATIVE)}${word(1)}${addrWord(USDC)}${word(1)}${addrWord(E)}${word(at + 999)}`, value: '0x1', gas: hex(500_000) })), /bad taker/);
    const d = await readDeal(id);
    const setNext = async (ts) => evm.raw('evm_setNextBlockTimestamp', [Number(ts)]);
    await fund(USDC, K, d.wantAmount + fee(d.wantAmount));
    await setNext(d.deadline - 1n);
    assert.match(await reverted(evm.send(X, { to: E, data: `${RETURN}${word(id)}` })), /not yet/, 'one second before: no return');
    await setNext(d.deadline);
    assert.match(await reverted(evm.send(K, { to: E, data: takeData(id, d), gas: hex(600_000) })), /deadline has passed/, 'at the deadline: no take');
    assert.equal(await reverted(evm.send(X, { to: E, data: `${RETURN}${word(id)}` })), 'ok', 'from the deadline: return');
  });

  await t.test('the page library end to end: check, make, read, take and cancel, each using under 70% of its gas limit (room for a token proxy like USDC)', async () => {
    const E2 = (await evm.deploy(D, escrowDeployData(built.bytecode, FEE))).toLowerCase();
    const c = await checkEvmEscrow(evm.url, E2, { expectChainId: 31337, feeTo: FEE });
    assert.deepEqual([c.ok, c.template], [true, 'afp-escrow-fee/3']);
    assert.match((await checkEvmEscrow(evm.url, E2, { expectChainId: 31337, feeTo: X })).reason, /different wallet/);
    assert.match((await checkEvmEscrow(evm.url, USDC, { expectChainId: 31337, anyFeeWallet: true })).reason, /not the A Few Pools escrow/);
    // AB-102: a copy of the same code paying a thief is refused, also when the page forgets the fee wallet
    const clone = (await evm.deploy(X, escrowDeployData(built.bytecode, X))).toLowerCase();
    assert.equal((await checkEvmEscrow(evm.url, clone, { expectChainId: 31337, feeTo: FEE })).ok, false);
    assert.equal((await checkEvmEscrow(evm.url, clone, {})).ok, false);
    assert.equal((await checkEvmEscrow(evm.url, clone)).ok, false);
    const nowMs = (await nowTs()) * 1000;
    const approve = (tok, who, amt) => evm.send(who, { to: tok, data: `${selector('approve(address,uint256)')}${addrWord(E2)}${word(amt)}` });
    await evm.send(D, { to: USDC, data: `${selector('mint(address,uint256)')}${addrWord(M)}${word(10n ** 9n)}` });
    await approve(USDC, M, 10n ** 9n);
    const mk = buildEvmMake(E2, { sellToken: USDC, sellAmount: 10n ** 9n, wantToken: NATIVE, wantAmount: 10n ** 17n, deadlineMs: nowMs + 86_400_000, nowMs, template: 'afp-escrow-fee/3' });
    const mkR = await evm.send(M, mk);
    const id = dealIdFromReceipt(mkR, E2);
    const roomy = (r, limit) => assert.ok(BigInt(r.gasUsed) * 10n <= BigInt(limit) * 7n, `gas used ${BigInt(r.gasUsed)} is under 70% of ${BigInt(limit)}`);
    roomy(mkR, ESCROW_GAS.make);
    const deal = await readEvmDeal(evm.url, E2, id);
    assert.deepEqual([deal.state, deal.taker, deal.sellAmount, deal.wantAmount], ['open', null, 10n ** 9n, 10n ** 17n]);
    const fees = { payFee: maxEscrowFee(deal.wantAmount), getFee: maxEscrowFee(deal.sellAmount) };
    const tk = buildEvmTake(E2, deal, { ...fees, nowMs, template: c.template });
    assert.equal(tk.gas, ESCROW_GAS.take);
    const feeEth = await bal(NATIVE, FEE);
    const feeUsdc = await bal(USDC, FEE);
    roomy(await evm.send(K, tk), ESCROW_GAS.take);
    assert.equal((await readEvmDeal(evm.url, E2, id)).state, 'taken');
    assert.equal(await bal(NATIVE, FEE) - feeEth, fees.payFee);
    assert.equal(await bal(USDC, FEE) - feeUsdc, fees.getFee);
    // make with a coin and cancel, with the library's gas limits
    const mk2 = buildEvmMake(E2, { sellToken: NATIVE, sellAmount: 10n ** 15n, wantToken: USDC, wantAmount: 5n, taker: K, deadlineMs: nowMs + 86_400_000, nowMs, template: 'afp-escrow-fee/3' });
    const id2 = dealIdFromReceipt(await evm.send(M, mk2), E2);
    assert.equal((await readEvmDeal(evm.url, E2, id2)).taker.toLowerCase(), K);
    roomy(await evm.send(M, buildEvmCancel(E2, id2)), ESCROW_GAS.cancel);
    assert.equal((await readEvmDeal(evm.url, E2, id2)).state, 'cancelled');
    assert.equal(await bal(NATIVE, E2), 0n);
    assert.equal(await bal(USDC, E2), 0n);
  });

  await t.test('AB-101: deal numbers the escrow never handed out are refused, even 2^200', async () => {
    const count = await dealCount();
    for (const id of [count + 1n, 2n ** 200n]) {
      assert.match(await reverted(evm.send(M, { ...buildEvmCancel(E, id) })), /no deal with that number/);
      assert.match(await reverted(evm.send(M, { ...buildEvmCancelTo(E, id, X) })), /no deal with that number/);
      assert.match(await reverted(evm.send(X, { to: E, data: `${RETURN}${word(id)}`, gas: hex(300_000) })), /no deal with that number/);
      assert.match(await reverted(evm.send(K, { to: E, data: takeData(id, { sellToken: NATIVE, sellAmount: 0n, wantToken: NATIVE, wantAmount: 0n }), gas: hex(600_000) })), /no deal with that number/);
    }
  });

  await t.test('AB-101: a deal planted by other creation code can\'t be paid out, and the creation check refuses such a copy', async () => {
    const ETH = 10n ** 18n;
    const deadline = (await nowTs()) + 30 * 86400;
    // a hidden deal far above dealCount: version 2 never touches it
    const hidden = (await evm.send(X, { data: planter({ runtime: built.runtime, feeTo: FEE, maker: X, amount: 5n * ETH, deadline, id: 2n ** 200n }), gas: hex(5_000_000) }));
    const EV = hidden.contractAddress.toLowerCase();
    assert.equal((await checkEvmEscrow(evm.url, EV, { expectChainId: 31337, feeTo: FEE })).ok, true, 'the runtime code check alone passes it');
    await evm.send(M, { to: EV, data: `${MAKE}${addrWord(NATIVE)}${word(5n * ETH)}${addrWord(USDC)}${word(1n)}${addrWord(NATIVE)}${word(deadline)}`, value: hex(5n * ETH), gas: hex(500_000) });
    const xBefore = await bal(NATIVE, X);
    assert.match(await reverted(evm.send(X, { ...buildEvmCancel(EV, 2n ** 200n) })), /no deal with that number/);
    assert.match(await reverted(evm.send(X, { ...buildEvmCancelTo(EV, 2n ** 200n, X) })), /no deal with that number/);
    assert.ok(await bal(NATIVE, X) <= xBefore, 'the planter got nothing');
    assert.equal(await bal(NATIVE, EV), 5n * ETH, 'the deposit is all there');
    assert.equal(await reverted(evm.send(M, { ...buildEvmCancel(EV, 1n) })), 'ok', 'the honest maker gets out');
    // the creation check: catches both the hidden deal and a planted deal 1 with dealCount set to 1 (which the bound
    // alone can't tell from a real deal), and passes an honest deploy
    const visible = await evm.send(X, { data: planter({ runtime: built.runtime, feeTo: FEE, maker: X, amount: ETH, deadline, id: 1n, count: 1n }), gas: hex(5_000_000) });
    const honest = await evm.send(D, { data: escrowDeployData(built.bytecode, FEE), gas: hex(5_000_000) });
    const check = (r) => checkEvmEscrowCreation(evm.url, r.contractAddress, r.transactionHash, { bytecode: built.bytecode, feeTo: FEE });
    assert.deepEqual(await check(honest), { ok: true });
    for (const bad of [hidden, visible]) assert.match((await check(bad)).reason, /not made with the published code/);
    assert.match((await checkEvmEscrowCreation(evm.url, EV, honest.transactionHash, { bytecode: built.bytecode, feeTo: FEE })).reason, /did not create this address/);
    assert.match((await checkEvmEscrowCreation(evm.url, honest.contractAddress, honest.transactionHash, { bytecode: built.bytecode, feeTo: X })).reason, /not made with the published code/);
  });

  await t.test('AB-105: a token that taxes payouts can\'t short the taker (the take fails), and the maker can still get out', async () => {
    const TAX = await deploy(compileTest('OutTaxToken', OUT_TAX));
    await fund(TAX, M, 1000n);
    const at = await nowTs();
    await evm.send(M, { to: E, data: `${MAKE}${addrWord(TAX)}${word(1000n)}${addrWord(NATIVE)}${word(10n ** 15n)}${addrWord(NATIVE)}${word(at + 3600)}`, gas: hex(500_000) });
    const id = await dealCount();
    const kBefore = await bal(TAX, K);
    assert.match(await reverted(evm.send(K, { to: E, data: takeData(id, await readDeal(id)), value: hex(10n ** 15n), gas: hex(600_000) })), /would not get the full amount/);
    assert.equal(await bal(TAX, K), kBefore);
    assert.equal((await readDeal(id)).state, 1, 'still open');
    assert.equal(await reverted(evm.send(M, { ...buildEvmCancel(E, id) })), 'ok', 'giving the maker their own tokens back is lenient');
    assert.equal(await bal(TAX, E), 0n);
  });

  await t.test('AB-106: a maker frozen by the token can cancel to another wallet of theirs; nobody else can', async () => {
    const id = await make({ sell: USDC, sellAmount: 500n, want: WETH, wantAmount: 1n });
    await evm.send(D, { to: USDC, data: `${selector('freeze(address,bool)')}${addrWord(M)}${word(1)}` });
    assert.notEqual(await reverted(evm.send(M, { ...buildEvmCancel(E, id) })), 'ok', 'a plain cancel to the frozen maker fails');
    assert.match(await reverted(evm.send(X, { ...buildEvmCancelTo(E, id, X) })), /only the maker can cancel/);
    assert.match(await reverted(evm.send(M, { to: E, data: `${selector('cancelTo(uint256,address)')}${word(id)}${word(0)}`, gas: hex(300_000) })), /bad receiver/);
    assert.match(await reverted(evm.send(M, { to: E, data: `${selector('cancelTo(uint256,address)')}${word(id)}${addrWord(E)}`, gas: hex(300_000) })), /bad receiver/);
    assert.throws(() => buildEvmCancelTo(E, id, E), /not the escrow/);
    assert.throws(() => buildEvmCancelTo(E, id, NATIVE), /zero address/);
    const before = await bal(USDC, X);
    const r = await evm.send(M, { ...buildEvmCancelTo(E, id, X) });
    // AB-154: the Cancelled event names where the tokens went
    const ev = r.logs.find((l) => l.topics[0] === topic('Cancelled(uint256,address)'));
    assert.ok(ev && BigInt(ev.topics[1]) === BigInt(id) && `0x${ev.topics[2].slice(26)}`.toLowerCase() === X.toLowerCase(), 'Cancelled(id, to)');
    assert.equal(await bal(USDC, X), before + 500n);
    assert.equal((await readDeal(id)).state, 3);
    await evm.send(D, { to: USDC, data: `${selector('freeze(address,bool)')}${addrWord(M)}${word(0)}` });
  });

  await t.test('AB-107: amounts above 2^200 are refused at make; the largest allowed deal takes with the full fee', async () => {
    const at = await nowTs();
    const huge = 2n ** 255n;
    await fund(WETH, M, 10n);
    assert.match(await reverted(evm.send(M, { to: E, data: `${MAKE}${addrWord(WETH)}${word(10n)}${addrWord(USDC)}${word(huge)}${addrWord(NATIVE)}${word(at + 3600)}`, gas: hex(500_000) })), /amount too large/);
    const max = 2n ** 200n;
    const id = await make({ sell: WETH, sellAmount: 10n, want: USDC, wantAmount: max });
    assert.equal(await reverted(take(id, { payFee: fee(max) })), 'ok', 'the fee math does not overflow');
    assert.equal(fee(max), maxEscrowFee(max));
  });

  await t.test('a maker contract that refuses coins blocks only its own deal: the taker loses gas, not funds, and the deposit still comes back', async () => {
    const RM = await deploy(compileTest('RefusingMaker', `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
interface IE { function make(address,uint256,address,uint256,address,uint64) external payable returns (uint256); }
interface IT { function approve(address,uint256) external returns (bool); }
contract RefusingMaker {
  function go(address e, address tok, uint256 amt, uint256 wantWei, uint64 deadline) external returns (uint256) {
    IT(tok).approve(e, amt);
    return IE(e).make(tok, amt, address(0), wantWei, address(0), deadline);
  }
  receive() external payable { revert("no coins"); }
}`));
    await evm.send(D, { to: WETH, data: `${selector('mint(address,uint256)')}${addrWord(RM)}${word(777n)}` });
    const held = await bal(WETH, E);
    await evm.send(X, { to: RM, data: `${selector('go(address,address,uint256,uint256,uint64)')}${addrWord(E)}${addrWord(WETH)}${word(777n)}${word(10n ** 18n)}${word((await nowTs()) + 7 * 86400)}`, gas: hex(600_000) });
    const id = await dealCount();
    const deal = await readDeal(id);
    assert.equal(deal.maker, RM);
    assert.equal(deal.wantToken, NATIVE);
    const ethBefore = await bal(NATIVE, K);
    assert.notEqual(await reverted(take(id)), 'ok', 'the maker refuses the coins, so the take fails as a whole');
    assert.ok(ethBefore - await bal(NATIVE, K) < 10n ** 16n, 'the taker lost gas only, never the 1 ETH');
    assert.equal((await readDeal(id)).state, 1, 'still open');
    // a failed take never leaves the contract busy
    const other = await make();
    assert.equal(await reverted(take(other)), 'ok');
    assert.equal((await readDeal(other)).state, 2);
    await evm.later(8 * 86400);
    assert.equal(await reverted(evm.send(X, { to: E, data: `${selector('returnExpired(uint256)')}${word(id)}`, gas: hex(300_000) })), 'ok', 'the deposit is not locked forever');
    assert.equal(await bal(WETH, RM), 777n);
    assert.equal(await bal(WETH, E), held, 'the escrow holds what it held before');
  });

  await t.test('random run: the escrow always holds exactly what open deals put in', async () => {
    const seed = Number(process.env.FUZZ_SEED ?? 7);
    const steps = Number(process.env.FUZZ_STEPS ?? 300);
    const r = rng(seed);
    t.diagnostic(`seed ${seed}, ${steps} steps`);
    const tokens = [NATIVE, USDC, WETH, USDT];
    const people = [M, K, X];
    const open = new Map(); // id -> deal
    const seen = { make: 0, take: 0, cancel: 0, return: 0, refused: 0 };
    // deals made earlier in this test are not in `open`: count what they still hold
    const held = {};
    for (const tk of tokens) held[tk] = await bal(tk, E);
    for (let i = 0; i < steps; i += 1) {
      const kind = r(10);
      if (kind < 4 || open.size === 0) {
        const from = people[r(3)];
        const s = tokens[r(4)];
        let w = tokens[r(4)];
        if (w === s) w = tokens[(tokens.indexOf(s) + 1) % 4];
        const sa = BigInt(1 + r(10 ** 6)) * (s === NATIVE ? 10n ** 9n : 1n);
        const wa = BigInt(1 + r(10 ** 6));
        const tk = r(3) === 0 ? people.find((p) => p !== from) : NATIVE;
        const id = await make({ from, sell: s, sellAmount: sa, want: w, wantAmount: wa, taker: tk, days: 1 + r(5) });
        open.set(id, await readDeal(id));
        held[s] += sa;
        seen.make += 1;
      } else {
        const ids = [...open.keys()];
        const id = ids[r(ids.length)];
        const d = open.get(id);
        const who = people[r(3)];
        if (kind < 7) {
          const pf = BigInt(r(Number(fee(d.wantAmount) + 1n)));
          const gf = BigInt(r(Number(fee(d.sellAmount) + 1n)));
          const ok = (await reverted(take(id, { from: who, payFee: pf, getFee: gf }))) === 'ok';
          const allowed = who !== d.maker && (d.taker === NATIVE || d.taker === who) && BigInt(await nowTs()) < d.deadline;
          assert.equal(ok, allowed, `take ${id} by ${who}`);
          if (ok) { open.delete(id); held[d.sellToken] -= d.sellAmount; seen.take += 1; } else seen.refused += 1;
        } else if (kind < 9) {
          const ok = (await reverted(evm.send(who, { to: E, data: `${CANCEL}${word(id)}` }))) === 'ok';
          assert.equal(ok, who === d.maker);
          if (ok) { open.delete(id); held[d.sellToken] -= d.sellAmount; seen.cancel += 1; } else seen.refused += 1;
        } else {
          if (r(2)) await evm.later(86400);
          const ok = (await reverted(evm.send(who, { to: E, data: `${RETURN}${word(id)}` }))) === 'ok';
          assert.equal(ok, BigInt(await nowTs()) >= d.deadline);
          if (ok) { open.delete(id); held[d.sellToken] -= d.sellAmount; seen.return += 1; } else seen.refused += 1;
        }
      }
      for (const tk of tokens) assert.equal(await bal(tk, E), held[tk], `step ${i}: escrow holds exactly the open deals' ${tk}`);
    }
    t.diagnostic(JSON.stringify(seen));
    for (const k of Object.keys(seen)) assert.ok(seen[k] > 0, `the run covered ${k}`);
  });
});

// Audit AB-124 (2026-12-11): no lying node needed. A dropped block (here evm_snapshot / evm_revert, like an unsafe L2
// head that is replaced) gives deal number 1 to ANOTHER deal of the maker's. The take the taker already signed for the
// deal they reviewed must then fail, because version 3's take names both tokens and amounts.
test('AB-124: a take signed for one deal never buys a different deal that later gets the same number', { timeout: 5 * 60_000 }, async (t) => {
  const evm = await startEvmChain({ port: 18951 });
  t.after(() => evm.stop());
  const word = (v) => BigInt(v).toString(16).padStart(64, '0');
  const aw = (a) => a.slice(2).toLowerCase().padStart(64, '0');
  const enc = (s, d) => `${'40'.padStart(64, '0')}${word(d)}${word(s.length)}${Buffer.from(s).toString('hex').padEnd(64, '0')}`;
  const MAKE = selector('make(address,uint256,address,uint256,address,uint64)');
  const [D, FEE, M, K] = evm.accounts.map((a) => a.toLowerCase());
  const E = (await evm.deploy(D, compile('EscrowFee', ESCROW_SOL).bytecode + aw(FEE))).toLowerCase();
  const T = buildEvmTestContracts();
  const WETH = (await evm.deploy(D, `${T.TestToken}${enc('WETH', 18)}`)).toLowerCase();
  const JUNK = (await evm.deploy(D, `${T.TestToken}${enc('WETH', 18)}`)).toLowerCase();
  for (const tk of [WETH, JUNK]) {
    await evm.send(D, { to: tk, data: selector('mint(address,uint256)') + aw(M) + word(10n ** 24n) });
    await evm.send(M, { to: tk, data: selector('approve(address,uint256)') + aw(E) + word(10n ** 24n) });
  }
  const now = Number(BigInt((await evm.raw('eth_getBlockByNumber', ['latest', false])).timestamp));
  const snap = await evm.raw('evm_snapshot');
  // what the taker reviews: deal 1 sells 1 WETH for 1 coin
  assert.equal(await reverted(evm.send(M, { to: E, data: MAKE + aw(WETH) + word(10n ** 18n) + aw(NATIVE) + word(10n ** 18n) + aw(NATIVE) + word(now + 86400) })), 'ok');
  const reviewed = await readEvmDeal(evm.url, E, 1n);
  const tx = buildEvmTake(E, reviewed, { payFee: maxEscrowFee(reviewed.wantAmount), getFee: maxEscrowFee(reviewed.sellAmount), template: 'afp-escrow-fee/3', nowMs: now * 1000 });
  // that block is dropped; the maker's other deal (10^24 units of a same-named token) lands first and gets number 1
  await evm.raw('evm_revert', [snap]);
  assert.equal(await reverted(evm.send(M, { to: E, data: MAKE + aw(JUNK) + word(10n ** 24n) + aw(NATIVE) + word(10n ** 18n) + aw(NATIVE) + word(now + 86400) })), 'ok');
  const r = await reverted(evm.send(K, { to: tx.to, data: tx.data, value: tx.value, gas: tx.gas }));
  assert.notEqual(r, 'ok', 'the taker paid for a deal they never reviewed');
  assert.equal(await readEvmBalance(evm.url, JUNK, K), 0n);
  assert.equal((await readEvmDeal(evm.url, E, 1n)).state, 'open', 'the other deal is untouched');
  // legitimate use: a take built for the deal that is really there goes through
  const real = await readEvmDeal(evm.url, E, 1n);
  const ok = buildEvmTake(E, real, { payFee: maxEscrowFee(real.wantAmount), getFee: maxEscrowFee(real.sellAmount), template: 'afp-escrow-fee/3', nowMs: now * 1000 });
  assert.equal(await reverted(evm.send(K, { to: ok.to, data: ok.data, value: ok.value, gas: ok.gas })), 'ok');
  assert.equal(await readEvmBalance(evm.url, JUNK, K), 10n ** 24n - maxEscrowFee(10n ** 24n), "the deal, less the 0.15% fee");
});
