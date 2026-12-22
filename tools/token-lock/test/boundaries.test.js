// Audit AB-147 (mutation testing, 2026-12-10): each test below fails if one safety or value check in the token lock's
// page library is removed or its boundary moves by one. The mutant it kills is named in the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Contract, Signer, Transaction } from 'koilib';
import { LIMITS, POOL_TOTAL_MAX, buildAction, checkWalletRc, describeError, needsPoolTotal, signAndSend } from '../src/lock.js';
import { TOKEN_LOCK_ABI } from '../src/abi.js';

const addr = () => new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
const LOCKER = addr();
const WALLET = addr();
const TOKEN = addr();
const REWARD = addr();
const NOW = Date.parse('2026-12-11T12:00:00Z');
const DAY = 86_400_000;
const ctx = (extra = {}) => ({ locker: LOCKER, wallet: WALLET, nowMs: NOW, token: { symbol: 'TKN', decimals: 0 }, depositStyle: 'approve', ...extra });
const iso = (ms) => new Date(ms).toISOString();

test('extend_lock: exactly 100 years ahead is allowed, one millisecond more is not (M0020)', async () => {
  const lock = { id: 1n, beneficiary: WALLET, cliffMs: BigInt(NOW + DAY), endMs: BigInt(NOW + DAY) };
  const at = (ms) => buildAction('extend_lock', { end: iso(ms) }, ctx({ lock }));
  await assert.doesNotReject(at(NOW + LIMITS.maxLockMs));
  await assert.rejects(at(NOW + LIMITS.maxLockMs + 1), /at most 100 years ahead/);
});

test('create_pool: "most in all" may equal the minimum stake (M0027)', async () => {
  const pool = (p) => buildAction('create_pool', { stakeToken: TOKEN, rewardToken: REWARD, title: 'P', startDays: '0', lockDays: '0', ...p }, ctx());
  await assert.doesNotReject(pool({ minStake: '5', maxTotal: '5' }));
  await assert.rejects(pool({ minStake: '5', maxTotal: '4' }), /Most in all/);
  await assert.doesNotReject(pool({ minStake: '1', maxPerWallet: '5', maxTotal: '5' }));
  await assert.rejects(pool({ minStake: '1', maxPerWallet: '5', maxTotal: '4' }), /Most in all/);
});

test('fund_pool: days must be a number above 0, and 5 years exactly is allowed (M0018, M0022, M0025)', async () => {
  const pool = { id: 3n, admin: WALLET, rewardToken: REWARD, startMs: 0n, periodEndMs: 0n, decaying: false, unallocated: 0n };
  const fund = (days) => buildAction('fund_pool', { amount: '10', days }, ctx({ pool }));
  for (const bad of ['0', '', 'abc', '-1']) await assert.rejects(fund(bad), /Days: how many days to pay the rewards over/, bad);
  await assert.doesNotReject(fund('1825'));
  await assert.rejects(fund('1825.001'), /Days: from 1 minute/);
});

test('fund_bonus: 5 years exactly is allowed, a little more is not', async () => {
  const pool = { id: 3n, admin: WALLET, rewardToken: REWARD, bonusToken: TOKEN, startMs: 0n, bonusPeriodEndMs: 0n, decaying: false };
  const fund = (days) => buildAction('fund_bonus', { amount: '10', days }, ctx({ pool }));
  await assert.doesNotReject(fund('1825'));
  await assert.rejects(fund('1825.001'), /Days: from 1 minute/);
});

test('checkWalletRc: a Mana limit equal to all the payer has is fine; one more, 0 or text is refused (M0028)', () => {
  assert.equal(checkWalletRc('100', 100n), 100n);
  assert.throws(() => checkWalletRc('101', 100n), /Mana limit/);
  assert.throws(() => checkWalletRc('0', 100n), /Mana limit/);
  assert.throws(() => checkWalletRc('1e3', 10_000n), /Mana limit/);
});

test('signAndSend: a transaction the contract refused (reverted receipt) is reported as refused, never waited for (M0009)', async () => {
  const signer = new Signer({ privateKey: crypto.getRandomValues(new Uint8Array(32)) });
  const payer = signer.getAddress();
  const provider = {
    call: async (method) => {
      if (method === 'chain.get_account_rc') return { rc: '100000000000' };
      if (method === 'mempool.get_reserved_account_rc') return { rc: '0' };
      if (method === 'chain.get_account_nonce' || method === 'mempool.get_pending_nonce') return { nonce: 'KAE=' };
      if (method === 'chain.get_resource_limits') return { resource_limit_data: {} };
      throw new Error(`unexpected ${method}`);
    },
    getAccountRc: async () => '100000000000',
    getNonce: async () => 1,
    getNextNonce: async () => 'KAI=',
    getChainId: async () => 'test-chain',
    sendTransaction: async (tx, broadcast) => ({ receipt: broadcast ? { reverted: true, logs: ['nope'], rc_used: '1000' } : { rc_used: '1000' }, transaction: tx }),
    wait: async () => { throw new Error('WAITED FOR A REFUSED TRANSACTION'); },
  };
  const transaction = new Transaction({ signer, provider, options: { chainId: 'dGVzdA==', payer, rcLimit: '100000000', nonce: 'KAE=' } });
  await transaction.pushOperation({ call_contract: { contract_id: LOCKER, entry_point: 1, args: '' } });
  await transaction.prepare();
  await assert.rejects(signAndSend(transaction, () => {}, () => {}, 1000), (e) => e.revertedInBlock === true && /^It failed on chain, so nothing changed \(the Mana it used is still spent\): nope$/.test(describeError(e, 'send')));
});

test('a pool of a token with a very large supply gets a limit in all, and keeps it', async () => {
  const total = async (built) => (await new Contract({ id: LOCKER, abi: TOKEN_LOCK_ABI }).decodeOperation(built.operations[0])).args.max_total ?? '0';
  const pool = (p, poolTotal) => buildAction('create_pool', { stakeToken: TOKEN, rewardToken: REWARD, title: 'P', startDays: '0', lockDays: '0', ...p }, ctx({ poolTotal }));
  assert.equal(await total(await pool({}, false)), '0', 'an ordinary token: no limit unless asked');
  const big = await pool({}, true);
  assert.equal(await total(big), String(POOL_TOTAL_MAX));
  assert.match(big.lines.join(' '), /at most|in all/i, 'and the review says so');
  assert.equal(await total(await pool({ maxTotal: '500' }, true)), '500');
  assert.equal(await total(await pool({ maxTotal: String(POOL_TOTAL_MAX) }, true)), String(POOL_TOTAL_MAX));
  await assert.rejects(pool({ maxTotal: String(POOL_TOTAL_MAX + 1n) }, true), /Most in all: at most/);
  const mine = { id: 1n, admin: WALLET, minStake: 0n, maxPerWallet: 0n, maxTotal: 500n };
  const loosen = (maxTotal, poolTotal, p = mine) => buildAction('loosen_pool_limits', { maxTotal }, ctx({ poolTotal, pool: p }));
  await assert.doesNotReject(loosen('0', false));
  await assert.rejects(loosen('0', true), /not be removed/);
  await assert.rejects(loosen(String(POOL_TOTAL_MAX + 1n), true), /not be removed/);
  await assert.doesNotReject(loosen(String(POOL_TOTAL_MAX), true));
  await assert.doesNotReject(loosen('', true, { ...mine, maxTotal: 0n }), 'an older pool without a limit can still lower its minimum');
});

test('needsPoolTotal: only for a very large supply, or one that can not be read', async () => {
  const node = (v) => ({ readContract: async ({ entry_point }) => {
    assert.equal(entry_point, 0xb0da3934);
    if (v === null) throw new Error('no such method');
    const out = [8];
    for (let n = v; ; n >>= 7n) { if (n < 128n) { out.push(Number(n)); break; } out.push(Number(n & 127n) | 128); }
    return v === 0n ? {} : { result: Buffer.from(out).toString('base64url') };
  } });
  assert.equal(await needsPoolTotal(node(0n), TOKEN), false);
  assert.equal(await needsPoolTotal(node(10n ** 17n), TOKEN), false);
  assert.equal(await needsPoolTotal(node(2n ** 62n - 2n), TOKEN), false);
  assert.equal(await needsPoolTotal(node(2n ** 63n), TOKEN), true);
  assert.equal(await needsPoolTotal(node(2n ** 64n - 1n), TOKEN), true);
  assert.equal(await needsPoolTotal(node(null), TOKEN), true);
});
