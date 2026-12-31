// The token lock on a real local chain in Docker: set up through the same code the web page uses, then
// real locks (all at once and vesting), a liquidity-style lock, staking pools with rewards in two tokens,
// every rule the contract promises, and the page in a real browser. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:token-lock   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Serializer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { ENTRY, TOKEN_LOCK_ABI } from '../src/abi.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  SCALE, TEMPLATE, TEMPLATE_SHA256, buildAction, checkLockerAllowances, listLocks, listPools, readLock, readPool, readStake, readToken, readTokenLock, sendAction, setupTokenLock, depositStyle, tokenHasApprove,
} from '../src/lock.js';
import { buildSite } from '../../../scripts/build-site.js';
import { U64_MAX } from '../../local-chain/src/fuzz.js';
import { launchToken } from '../../token-launch/src/launch.js';
import { holderKinds } from '../../token-report-card/src/report.js';
import { createSiteServer } from '../../../scripts/serve.js';

const PROJECT = 'koinos-tools-token-lock-test';
const RPC_PORT = 8470;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/token-lock.wasm', import.meta.url);
const PRELOAD = new URL('../contract/build/test-contracts/preload.wasm', import.meta.url);
const RELAY = new URL('../contract/build/test-contracts/relay.wasm', import.meta.url);
const LAUNCH_WASM = new URL('../../token-launch/contract/build/launch-token.wasm', import.meta.url);
const E8 = 10n ** 8n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('token lock on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:token-lock-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the template the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'token-lock-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const TKN = info.testToken.address;
  const KOIN = info.koin.address;

  const lockKey = await chain.newAccount({ koin: '500', token: '0' });
  const LOCKER = lockKey.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '10000' });
  const bob = await chain.newAccount({ koin: '1000', token: '10000' });
  const ALICE = alice.getAddress();
  const BOB = bob.getAddress();
  for (const s of [lockKey, alice, bob]) s.provider = provider;

  const balance = async (who, token = TKN) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const held = async (token = TKN) => BigInt((await new Contract({ id: LOCKER, abi: TOKEN_LOCK_ABI, provider }).functions.held({ address: token })).result?.value ?? '0');
  const headMs = async () => BigInt((await provider.getHeadInfo()).head_block_time);
  const tknInfo = await readToken(provider, TKN);
  const koinInfo = await readToken(provider, KOIN);
  const act = async (signer, kind, params, ctx = {}) => {
    const token = params.token ?? ctx.pool?.[{ stake: 'stakeToken', fund_pool: 'rewardToken', fund_bonus: 'bonusToken' }[kind]];
    const style = token ? await depositStyle(TEMPLATE, token, (x) => tokenHasApprove(provider, x)) : undefined;
    const built = await buildAction(kind, params, { locker: LOCKER, wallet: signer.getAddress(), nowMs: Number(await headMs()), token: tknInfo, depositStyle: style, ...ctx });
    return sendAction({ provider, nodeUrl, signer, locker: LOCKER, built, network: 'test' });
  };
  // A raw transaction, to try what the page would never build.
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '200000000' } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const lockFns = (signer) => new Contract({ id: LOCKER, abi: TOKEN_LOCK_ABI, provider, signer }).functions;
  const op = async (signer, name, args) => (await lockFns(signer)[name](args, { onlyOperation: true })).operation;
  // Template /3 takes deposits itself: the wallet adds only an approve, for tokens that have one (AB-030).
  const depositOps = async (signer, token, from, value, locker = LOCKER) => ((await tokenHasApprove(provider, token))
    ? [(await new Contract({ id: token, abi: TOKEN_APPROVE_ABI, provider, signer }).functions.approve({ owner: from, spender: locker, value: String(value) }, { onlyOperation: true })).operation]
    : []);
  const transferOp = async (signer, token, from, to, value) => (await new Contract({ id: token, abi: utils.tokenAbi, provider, signer }).functions.transfer({ from, to, value: String(value) }, { onlyOperation: true })).operation;
  const date = (ms) => new Date(Number(ms)).toISOString();
  // A test "dApp" contract: a call to it with [address][entry][args] makes that call.
  let relay;
  const relayAddress = async () => {
    if (!relay) {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      relay = key.getAddress();
      await raw(key, [{ upload_contract: { contract_id: relay, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }]);
    }
    return relay;
  };
  const viaRelay = async (target, entry, callOp) => {
    const e = Buffer.alloc(4);
    e.writeUInt32BE(entry);
    const a = Buffer.concat([Buffer.from(utils.decodeBase58(target)), e, Buffer.from(utils.decodeBase64url(callOp.call_contract.args))]);
    return { call_contract: { contract_id: await relayAddress(), entry_point: 1, args: utils.encodeBase64url(a) } };
  };

  let setupDone;
  await t.test('set up: one transaction uploads the code, seals the address and names it', async () => {
    const steps = [];
    await assert.rejects(setupTokenLock({ provider, nodeUrl, signer: lockKey, bytecode, name: 'Test locks', network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupTokenLock({ provider, nodeUrl, signer: lockKey, bytecode: changed, name: 'Test locks', network: 'test' }), /not the current build published/);
    const done = await setupTokenLock({ provider, nodeUrl, signer: lockKey, bytecode, name: 'Test locks', network: 'test', onStep: (s) => steps.push(s) });
    setupDone = done;
    assert.equal(done.read.proven, true, 'its set-up transaction is found and checked on the chain');
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(done.read.knownTemplate, 'koinos-tools-token-lock/3');
    assert.equal(done.read.sealed, true);
    assert.equal(done.read.info.name, 'Test locks');
    t.diagnostic(`set up used ${done.rcUsed} rc, usage ${JSON.stringify(done.usage, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
    await assert.rejects(setupTokenLock({ provider, nodeUrl, signer: lockKey, bytecode, name: 'Again', network: 'test' }), /already has a contract/);
  });

  await t.test('set up paid by another wallet: the new account needs no KOIN and none is stranded (real-wallet test, finding 1)', async () => {
    const key3 = await chain.newAccount({ koin: '0', token: '0' });
    key3.provider = provider;
    const before = await balance(ALICE, KOIN);
    const done = await setupTokenLock({ provider, nodeUrl, signer: key3, payerSigner: alice, bytecode, name: 'Paid by Alice', network: 'test' });
    assert.equal(done.read.proven, true);
    assert.equal(done.read.sealed, true);
    assert.equal(done.read.info.name, 'Paid by Alice');
    assert.equal(await balance(done.locker, KOIN), 0n, 'no KOIN on the new token lock');
    assert.equal(await balance(ALICE, KOIN), before, 'Mana is not KOIN: the paying wallet keeps every KOIN');
    // A wallet that is not the payer cannot be swapped in by the second signature.
    const key4 = await chain.newAccount({ koin: '0', token: '0' });
    key4.provider = provider;
    const sneaky = { getAddress: () => ALICE, signTransaction: async (tx) => bob.signTransaction({ ...tx, header: { ...tx.header, payer: BOB } }) };
    await assert.rejects(setupTokenLock({ provider, nodeUrl, signer: key4, payerSigner: sneaky, bytecode, name: 'Sneaky', network: 'test' }), /changed the transaction|pays for it/);
  });

  await t.test('attack (AB-030): tokens already in a token lock (the upload\'s spare KOIN, a mistaken send) can never be booked as a deposit', async () => {
    // A second token lock, set up the page's way: the upload leaves spare KOIN on its address.
    const key2 = await chain.newAccount({ koin: '500', token: '0' });
    key2.provider = provider;
    const L2 = (await setupTokenLock({ provider, nodeUrl, signer: key2, bytecode, name: 'Spare', network: 'test' })).locker;
    const now = await headMs();
    const koinBal = async (a) => balance(a, KOIN);
    const held2 = async (token) => BigInt((await new Contract({ id: L2, abi: TOKEN_LOCK_ABI, provider }).functions.held({ address: token })).result?.value ?? '0');
    const spare = await koinBal(L2);
    assert.ok(spare > 0n, 'the set-up leaves spare KOIN on the token lock');
    // Someone sends TKN there by mistake.
    await raw(alice, [await transferOp(alice, TKN, ALICE, L2, 5n * E8)]);
    const lockFor = async (token, amount) => ({ call_contract: { ...(await op(alice, 'create_lock', {
      token, beneficiary: ALICE, amount: String(amount), start_ms: '0', cliff_ms: '0', end_ms: String(now + 60_000n), title: '', creator: ALICE,
    })).call_contract, contract_id: L2 } });
    // Booking the stray TKN without an approve: the contract tries to take the tokens from Alice, and the token says no.
    await assert.rejects(raw(alice, [await lockFor(TKN, 5n * E8)]), /refused to move the tokens here|authoriz/i);
    // KOIN: Alice signs, so KOIN lets the contract take her own KOIN; the spare KOIN is never booked.
    const aliceKoin = await koinBal(ALICE);
    await raw(alice, [await lockFor(KOIN, spare)]);
    assert.equal(await koinBal(L2), spare * 2n, 'the lock holds Alice\'s KOIN on top of the spare');
    assert.ok(await koinBal(ALICE) <= aliceKoin - spare, 'the KOIN came from Alice');
    assert.equal(await held2(KOIN), spare, 'only Alice\'s deposit is owed');
    // Control: the TKN lock with the approve works and takes exactly the amount from Alice.
    const aliceTkn = await balance(ALICE);
    await raw(alice, [...await depositOps(alice, TKN, ALICE, 1n, L2), await lockFor(TKN, 1n)]);
    assert.equal(await balance(ALICE), aliceTkn - 1n);
    assert.equal(await balance(L2), 5n * E8 + 1n);
    assert.equal(await held2(TKN), 1n, 'the stray TKN is owed to nobody');
  });

  await t.test('a lock with bad settings is refused', async () => {
    const now = await headMs();
    await assert.rejects(raw(alice, [await op(alice, 'create_lock', {
      token: BOB, beneficiary: BOB, amount: '1', start_ms: '0', cliff_ms: '0', end_ms: String(now + 60_000n), title: '', creator: ALICE,
    })]), /must be a token contract/);
    await assert.rejects(raw(alice, [await op(alice, 'create_lock', {
      token: TKN, beneficiary: BOB, amount: '1', start_ms: '0', cliff_ms: '0', end_ms: String(now + 60_000n), title: '', creator: BOB,
    })]), /authoriz/i);
    // A vesting start far in the past (a fake "already mostly unlocked" lock) and the token lock as the
    // receiving wallet are refused, even with the tokens sent.
    await assert.rejects(raw(alice, [...await depositOps(alice, TKN, ALICE, 1n), await op(alice, 'create_lock', {
      token: TKN, beneficiary: BOB, amount: '1', start_ms: '1', cliff_ms: '0', end_ms: String(now + 60_000n), title: '', creator: ALICE,
    })]), /start date can not be in the past/);
    await assert.rejects(raw(alice, [...await depositOps(alice, TKN, ALICE, 1n), await op(alice, 'create_lock', {
      token: TKN, beneficiary: LOCKER, amount: '1', start_ms: '0', cliff_ms: '0', end_ms: String(now + 60_000n), title: '', creator: ALICE,
    })]), /can not be the token lock/);
    assert.equal(await balance(LOCKER), 0n);
  });

  let lockA;
  let lockV;
  await t.test('create an all-at-once lock and a vesting lock through the page code', async () => {
    const now = await headMs();
    const bobBefore = await balance(BOB);
    await act(alice, 'create_lock', { token: TKN, beneficiary: BOB, amount: '100', end: date(now + 25_000n), mode: 'once', title: 'Team tokens' });
    await act(alice, 'create_lock', { token: TKN, beneficiary: BOB, amount: '1000', start: date(now), end: date(now + 30_000n), mode: 'vesting', title: 'Vesting' });
    const locks = await listLocks(provider, LOCKER);
    assert.equal(locks.length, 2);
    [lockA, lockV] = locks;
    assert.equal(lockA.amount, 100n * E8);
    assert.equal(lockA.cliffMs, lockA.endMs);
    assert.equal(lockA.beneficiary, BOB);
    assert.equal(lockA.creator, ALICE);
    assert.equal(lockA.title, 'Team tokens');
    assert.equal(lockV.amount, 1000n * E8);
    assert.equal(await held(), 1100n * E8);
    assert.equal(await balance(LOCKER), 1100n * E8);
    assert.equal(await balance(BOB), bobBefore);
    assert.deepEqual((await listLocks(provider, LOCKER, { by: 'token', address: TKN })).map((l) => l.id), [1n, 2n]);
    assert.deepEqual((await listLocks(provider, LOCKER, { by: 'beneficiary', address: BOB })).map((l) => l.id), [1n, 2n]);
    assert.deepEqual(await listLocks(provider, LOCKER, { by: 'beneficiary', address: ALICE }), []);
  });

  await t.test('nothing comes out early, and nobody can take the tokens', async () => {
    await assert.rejects(raw(alice, [await op(alice, 'claim_lock', { id: String(lockA.id) })]), /nothing has unlocked yet/);
    // The token lock address's own key: can not move tokens, can not upload new code.
    await assert.rejects(raw(lockKey, [await transferOp(lockKey, TKN, LOCKER, ALICE, 1n)]), /authori|reverted|refused/i);
    const upload = { upload_contract: { contract_id: LOCKER, bytecode: utils.encodeBase64url(bytecode), abi: '' } };
    await assert.rejects(raw(alice, [upload]), /authori|reverted|refused|transaction/i);
    // Only the lock's wallet can hand it over or extend it.
    await assert.rejects(raw(alice, [await op(alice, 'set_beneficiary', { id: String(lockA.id), beneficiary: ALICE })]), /authoriz/i);
    await assert.rejects(raw(bob, [await op(bob, 'extend_lock', { id: String(lockV.id), end_ms: String(lockV.endMs + 1000n) })]), /only a lock that opens all at once/);
    await assert.rejects(raw(bob, [await op(bob, 'extend_lock', { id: String(lockA.id), end_ms: String(lockA.endMs - 1n) })]), /later than the current one/);
    assert.equal(await balance(LOCKER), 1100n * E8);
  });

  await t.test('vesting unlocks bit by bit; anyone can ask, the tokens only go to the lock\'s wallet', async () => {
    await sleep(12_000);
    await chain.advanceBlocks(1);
    const mid = await readLock(provider, LOCKER, lockV.id);
    assert.ok(mid.claimable > 0n && mid.claimable < mid.amount, `part should be claimable, got ${mid.claimable}`);
    const bobBefore = await balance(BOB);
    await act(alice, 'claim_lock', {}, { lock: mid });
    const got = (await balance(BOB)) - bobBefore;
    assert.ok(got >= mid.claimable && got < mid.amount, `claimed ${got}`);
    const after = await readLock(provider, LOCKER, lockV.id);
    assert.equal(after.claimed, got);
  });

  await t.test('extend and hand over an all-at-once lock', async () => {
    const newEnd = lockA.endMs + 5_000n;
    await act(bob, 'extend_lock', { end: date(newEnd) }, { lock: lockA });
    let l = await readLock(provider, LOCKER, lockA.id);
    assert.equal(l.endMs, newEnd);
    assert.equal(l.cliffMs, newEnd);
    await act(bob, 'set_beneficiary', { beneficiary: ALICE }, { lock: l });
    l = await readLock(provider, LOCKER, lockA.id);
    assert.equal(l.beneficiary, ALICE);
    assert.deepEqual((await listLocks(provider, LOCKER, { by: 'beneficiary', address: ALICE })).map((x) => x.id), [lockA.id]);
    assert.deepEqual((await listLocks(provider, LOCKER, { by: 'beneficiary', address: BOB })).map((x) => x.id), [lockV.id]);
    lockA = l;
  });

  await t.test('after the end date everything can be claimed, exactly once', async () => {
    const wait = Number(lockA.endMs > lockV.endMs ? lockA.endMs : lockV.endMs) - Date.now() + 2_000;
    if (wait > 0) await sleep(wait);
    await chain.advanceBlocks(1);
    const aliceBefore = await balance(ALICE);
    await act(bob, 'claim_lock', {}, { lock: await readLock(provider, LOCKER, lockA.id) });
    assert.equal((await balance(ALICE)) - aliceBefore, 100n * E8);
    const v = await readLock(provider, LOCKER, lockV.id);
    await act(bob, 'claim_lock', {}, { lock: v });
    assert.equal((await readLock(provider, LOCKER, lockV.id)).claimed, 1000n * E8);
    await assert.rejects(raw(bob, [await op(bob, 'claim_lock', { id: String(lockV.id) })]), /all claimed/);
    assert.equal(await held(), 0n);
    assert.equal(await balance(LOCKER), 0n);
  });

  let pool;
  await t.test('the report card counts only tokens locked for 30 days or more; the rest is that contract\'s share', async () => {
    const DAY = 86_400_000n;
    // A token lock of its own, so the other steps' locks and pools stay out of it.
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const CARD = key.getAddress();
    await setupTokenLock({ provider, nodeUrl, signer: key, bytecode, name: 'Card locks', network: 'test' });
    const on = async (kind, params, ctx = {}) => {
      const style = kind === 'create_lock' || kind === 'stake' ? await depositStyle(TEMPLATE, TKN, (x) => tokenHasApprove(provider, x)) : undefined;
      const built = await buildAction(kind, params, { locker: CARD, wallet: ALICE, nowMs: Number(await headMs()), token: tknInfo, depositStyle: style, ...ctx });
      return sendAction({ provider, nodeUrl, signer: alice, locker: CARD, built, network: 'test' });
    };
    const read = async () => {
      const locks = {};
      const kinds = await holderKinds(nodeUrl, TKN, [{ address: CARD, balance: String(await balance(CARD)) }], { locks });
      const { ok, locked, soon, loose } = locks[CARD];
      return [ok, kinds[CARD], locked, soon, loose];
    };
    const lockUntil = async (amount, days) => on('create_lock', { token: TKN, beneficiary: ALICE, amount, end: date(await headMs() + days * DAY), mode: 'once', title: 'Card' });
    // Staked tokens can leave, so they are that contract's share.
    await on('create_pool', { stakeToken: TKN, rewardToken: TKN, title: 'Card pool' });
    const [cardPool] = await listPools(provider, CARD);
    await on('stake', { amount: '50' }, { pool: cardPool });
    assert.deepEqual(await read(), [true, 'staking', 0n, 0n, 50n * E8]);
    await lockUntil('10', 1n);
    assert.deepEqual(await read(), [true, 'lock', 0n, 10n * E8, 60n * E8]);
    await lockUntil('40', 60n);
    assert.deepEqual(await read(), [true, 'lock', 40n * E8, 10n * E8, 60n * E8]);
  });

  await t.test('staking pool: rewards are shared by what each wallet stakes, over time', async () => {
    await act(alice, 'create_pool', { stakeToken: TKN, rewardToken: TKN, title: 'TKN staking' });
    [pool] = await listPools(provider, LOCKER);
    assert.equal(pool.admin, ALICE);
    // Only the admin can add rewards.
    await assert.rejects(buildAction('fund_pool', { amount: '600', days: '1' }, { locker: LOCKER, wallet: BOB, token: tknInfo, pool }), /Only the pool's admin/);
    await assert.rejects(raw(bob, [...await depositOps(bob, TKN, BOB, 600n * E8), await op(bob, 'fund_pool', { id: '1', amount: String(600n * E8), duration_ms: '60000' })]), /authoriz/i);
    // Rewards with nobody staking wait: the payout clock does not run.
    await act(alice, 'fund_pool', { amount: '600', days: String(60 / 86400) }, { pool });
    // The admin can not slow down a running payout by adding a crumb over a long time.
    await assert.rejects(raw(alice, [...await depositOps(alice, TKN, ALICE, 1n), await op(alice, 'fund_pool', { id: '1', amount: '1', duration_ms: String(1000n * 86_400_000n) })]), /would slow down the payout/);
    await sleep(5_000);
    await act(bob, 'stake', { amount: '300' }, { pool: await readPool(provider, LOCKER, pool.id) });
    await act(alice, 'stake', { amount: '100' }, { pool: await readPool(provider, LOCKER, pool.id) });
    pool = await readPool(provider, LOCKER, pool.id);
    assert.equal(pool.totalStaked, 400n * E8);
    assert.equal(pool.stakers, 2n);
    assert.equal(pool.rewardsFunded, 600n * E8);
    assert.ok(pool.periodEndMs - pool.createdMs > 60_000n, 'the payout end moved later while nobody staked');
    assert.equal(await held(), 1000n * E8);
    // Wait for the payout to end, then collect.
    await sleep(Number(pool.periodEndMs) - Date.now() + 2_000);
    await chain.advanceBlocks(1);
    const bobStake = await readStake(provider, LOCKER, pool.id, BOB);
    const aliceStake = await readStake(provider, LOCKER, pool.id, ALICE);
    t.diagnostic(`earned: bob ${bobStake.earned}, alice ${aliceStake.earned}`);
    const total = bobStake.earned + aliceStake.earned;
    assert.ok(total <= 600n * E8, 'never more than funded');
    assert.ok(total > 590n * E8, `nearly all rewards paid out (bob staked a block before alice): ${total}`);
    // Bob staked 3x alice for nearly all the time.
    assert.ok(bobStake.earned > 2n * aliceStake.earned, 'shared by stake');
    const bobBefore = await balance(BOB);
    await act(bob, 'claim_rewards', {}, { pool, stake: bobStake });
    assert.equal((await balance(BOB)) - bobBefore, bobStake.earned);
    // Taking a stake back never touches the rewards; they are collected on their own.
    const aliceBefore = await balance(ALICE);
    const un = await buildAction('unstake', { amount: '100' }, { locker: LOCKER, wallet: ALICE, token: tknInfo, pool, stake: aliceStake });
    assert.equal(un.operations.length, 1);
    await act(alice, 'unstake', { amount: '100' }, { pool, stake: aliceStake });
    assert.equal((await balance(ALICE)) - aliceBefore, 100n * E8);
    await act(alice, 'claim_rewards', {}, { pool, stake: await readStake(provider, LOCKER, pool.id, ALICE) });
    assert.equal((await balance(ALICE)) - aliceBefore, 100n * E8 + aliceStake.earned);
    await assert.rejects(raw(alice, [await op(alice, 'unstake', { id: String(pool.id), staker: ALICE, amount: '1' })]), /more than this wallet has staked/);
    await assert.rejects(raw(alice, [await op(alice, 'unstake', { id: String(pool.id), staker: BOB, amount: '1' })]), /authoriz/i);
    await act(bob, 'unstake', { amount: '300' }, { pool, stake: await readStake(provider, LOCKER, pool.id, BOB) });
    pool = await readPool(provider, LOCKER, pool.id);
    assert.equal(pool.totalStaked, 0n);
    assert.equal(pool.rewardsPaid, total);
    assert.equal(pool.rewardReserve, 600n * E8 - total);
    assert.equal(await held(), pool.rewardReserve);
    assert.equal(await balance(LOCKER), pool.rewardReserve);
  });

  await t.test('a pool that pays rewards in KOIN (a token without allowances) works the same way', async () => {
    await act(bob, 'create_pool', { stakeToken: TKN, rewardToken: KOIN, title: 'TKN for KOIN' });
    const pools = await listPools(provider, LOCKER);
    let p = pools[1];
    assert.equal(p.rewardToken, KOIN);
    await act(bob, 'fund_pool', { amount: '2', days: String(60 / 86400) }, { pool: p, token: koinInfo });
    await act(alice, 'stake', { amount: '50' }, { pool: p });
    await sleep(10_000);
    await chain.advanceBlocks(1);
    const s = await readStake(provider, LOCKER, p.id, ALICE);
    assert.ok(s.earned > 0n && s.earned < 2n * E8, `some KOIN earned: ${s.earned}`);
    const before = await balance(ALICE, KOIN);
    const sent = await act(alice, 'claim_rewards', {}, { pool: p, stake: s, token: koinInfo });
    // Mana is paid in KOIN too, so the balance can only be checked loosely.
    assert.ok(sent.transactionId);
    p = await readPool(provider, LOCKER, p.id);
    assert.ok(p.rewardsPaid >= s.earned);
    assert.ok((await balance(ALICE, KOIN)) > before - 1n * E8);
    assert.equal(await held(KOIN), p.rewardReserve);
    assert.ok(p.rate > 0n && p.rate <= (2n * E8 * SCALE) / 60_000n);
  });

  await t.test('stress: u64-max rewards and stakes, a dust staker every block, never more paid than funded', async (tt) => {
    // Two max-supply tokens made with the launch template (0% tax), so amounts can reach the u64 limit.
    const launchMax = async (symbol) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      await launchToken({ provider, nodeUrl, signer: key, bytecode: readFileSync(LAUNCH_WASM), network: 'test',
        form: { name: `Max ${symbol}`, symbol, decimals: '0', supply: U64_MAX.toString(), owner: ALICE, buyTax: '0', sellTax: '0', taxTo: '', burnTax: true, lockCode: true } });
      return key.getAddress();
    };
    const BIG = await launchMax('BIG');
    const RWD = await launchMax('RWD');
    const carol = await chain.newAccount({ koin: '1000', token: '0' });
    carol.provider = provider;
    const CAROL = carol.getAddress();
    const HALF = 2n ** 63n;
    await raw(alice, [await transferOp(alice, BIG, ALICE, BOB, HALF), await transferOp(alice, BIG, ALICE, CAROL, 100n)]);

    // Refused lock dates: start at the u64 limit, an end past 100 years, a cliff before the start.
    const now = await headMs();
    const badLock = async (start, cliff, end) => raw(alice, [...await depositOps(alice, BIG, ALICE, 1n),
      await op(alice, 'create_lock', { token: BIG, beneficiary: ALICE, amount: '1', start_ms: String(start), cliff_ms: String(cliff), end_ms: String(end), title: '', creator: ALICE })]);
    await assert.rejects(badLock(U64_MAX, U64_MAX, U64_MAX));
    await assert.rejects(badLock(now, now, now + 101n * 365n * 86_400_000n), /100 years/);
    await assert.rejects(badLock(now + 60_000n, now, now + 120_000n), /in order/);
    assert.equal(await held(BIG), 0n);

    await raw(alice, [await op(alice, 'create_pool', { admin: ALICE, stake_token: BIG, reward_token: RWD, title: 'max' })]);
    const pools = await listPools(provider, LOCKER);
    const P = pools.find((p) => p.stakeToken === BIG).id;
    const stake = async (s, who, amount) => raw(s, [...await depositOps(s, BIG, who, amount), await op(s, 'stake', { id: String(P), staker: who, amount: String(amount) })]);
    await stake(carol, CAROL, 1n);
    await stake(bob, BOB, HALF);
    // The whole u64 range of rewards over the shortest time.
    await raw(alice, [...await depositOps(alice, RWD, ALICE, U64_MAX), await op(alice, 'fund_pool', { id: String(P), amount: U64_MAX.toString(), duration_ms: '60000' })]);
    // Not even one more unit fits.
    await assert.rejects(raw(alice, [...await depositOps(alice, RWD, ALICE, 0n), await op(alice, 'fund_pool', { id: String(P), amount: '1', duration_ms: '60000' })]));
    // A dust staker pokes the pool again and again during the payout (each one rounds a little down).
    for (let k = 0; k < 10; k++) await stake(carol, CAROL, 1n);
    let pool = await readPool(provider, LOCKER, P);
    await sleep(Math.max(0, Number(pool.periodEndMs) - Date.now()) + 2_000);
    await chain.advanceBlocks(1);
    const sb = await readStake(provider, LOCKER, P, BOB);
    const sc = await readStake(provider, LOCKER, P, CAROL);
    const sum = sb.earned + sc.earned;
    tt.diagnostic(`funded ${U64_MAX}, earned bob ${sb.earned} + carol ${sc.earned}, left as rounding dust ${U64_MAX - sum}`);
    assert.ok(sum <= U64_MAX, 'never more than funded');
    assert.ok(U64_MAX - sum <= 1000n, 'rounding dust stays tiny');
    // At most 11 units staked next to 2^63: each unit's fair share is under 2 reward units for the whole payout.
    assert.ok(sc.earned <= 2n * 11n, `a few units of stake earn a few units: ${sc.earned}`);
    assert.ok(sb.earned <= (U64_MAX * HALF) / (HALF + 1n) + 1n, 'the big staker never gets more than its share');
    const rb = await balance(BOB, RWD);
    const rc = await balance(CAROL, RWD);
    await raw(bob, [await op(bob, 'claim_rewards', { id: String(P), staker: BOB })]);
    await raw(carol, [await op(carol, 'claim_rewards', { id: String(P), staker: CAROL })]);
    assert.equal(await balance(BOB, RWD) - rb, sb.earned);
    assert.equal(await balance(CAROL, RWD) - rc, sc.earned);
    // A second claim pays nothing more.
    const again = await balance(BOB, RWD);
    await raw(bob, [await op(bob, 'claim_rewards', { id: String(P), staker: BOB })]).catch(() => {});
    assert.equal(await balance(BOB, RWD), again);
    // Everything staked comes back exactly; the books match the balances.
    await raw(bob, [await op(bob, 'unstake', { id: String(P), staker: BOB, amount: HALF.toString() })]);
    await raw(carol, [await op(carol, 'unstake', { id: String(P), staker: CAROL, amount: '11' })]);
    assert.equal(await balance(BOB, BIG), HALF);
    assert.equal(await balance(CAROL, BIG), 100n);
    assert.equal(await held(BIG), 0n);
    pool = await readPool(provider, LOCKER, P);
    assert.equal(pool.totalStaked, 0n);
    assert.equal(await held(RWD), pool.rewardReserve);
    assert.equal(await balance(LOCKER, RWD), pool.rewardReserve);
    assert.equal(pool.rewardsPaid + pool.rewardReserve, U64_MAX);

    // Template /2 at the limit: a decaying payout of 2^64-1 (8 halvings in one minute) and a bonus stream
    // of 2^64-1 in a third token, a 2^63 stake beside dust. Never more paid than funded, dust stays tiny.
    // Alice's first RWD all went into the first pool, so the decaying pool pays a fresh max-supply token.
    const RW2 = await launchMax('RW2');
    const BON = await launchMax('BON');
    const RW3 = await launchMax('RW3');
    await raw(alice, [await op(alice, 'create_pool', { admin: ALICE, stake_token: BIG, reward_token: RW2, title: 'max decay', schedule: 1, decay_steps: 8, bonus_token: BON })]);
    const D = (await listPools(provider, LOCKER)).find((p) => p.title === 'max decay').id;
    const stakeD = async (s, who, amount) => raw(s, [...await depositOps(s, BIG, who, amount), await op(s, 'stake', { id: String(D), staker: who, amount: String(amount) })]);
    await stakeD(carol, CAROL, 1n);
    await stakeD(bob, BOB, HALF);
    await raw(alice, [...await depositOps(alice, RW2, ALICE, U64_MAX), await op(alice, 'fund_pool', { id: String(D), amount: U64_MAX.toString(), duration_ms: '60000' })]);
    await raw(alice, [...await depositOps(alice, BON, ALICE, U64_MAX), await op(alice, 'fund_bonus', { id: String(D), amount: U64_MAX.toString(), duration_ms: '60000' })]);
    for (let k = 0; k < 10; k++) await stakeD(carol, CAROL, 1n);
    let dp = await readPool(provider, LOCKER, D);
    await sleep(Math.max(0, Number(dp.periodEndMs > dp.bonusPeriodEndMs ? dp.periodEndMs : dp.bonusPeriodEndMs) - Date.now()) + 2_000);
    await chain.advanceBlocks(1);
    const db = await readStake(provider, LOCKER, D, BOB);
    const dc = await readStake(provider, LOCKER, D, CAROL);
    tt.diagnostic(`decaying: earned ${db.earned} + ${dc.earned}, dust ${U64_MAX - db.earned - dc.earned}; bonus: ${db.bonusEarned} + ${dc.bonusEarned}, dust ${U64_MAX - db.bonusEarned - dc.bonusEarned}`);
    assert.ok(db.earned + dc.earned <= U64_MAX && U64_MAX - db.earned - dc.earned <= 10_000n, 'decaying payout: all of it, never more');
    assert.ok(db.bonusEarned + dc.bonusEarned <= U64_MAX && U64_MAX - db.bonusEarned - dc.bonusEarned <= 10_000n, 'bonus: all of it, never more');
    assert.ok(dc.earned <= 2n * 11n && dc.bonusEarned <= 2n * 11n, 'dust earns dust');
    await raw(bob, [await op(bob, 'claim_rewards', { id: String(D), staker: BOB })]);
    await raw(bob, [await op(bob, 'claim_bonus', { id: String(D), staker: BOB })]);
    await raw(bob, [await op(bob, 'unstake', { id: String(D), staker: BOB, amount: HALF.toString() })]);
    await raw(carol, [await op(carol, 'unstake', { id: String(D), staker: CAROL, amount: '11' })]);
    assert.equal(await balance(BOB, RW2), db.earned);
    assert.equal(await balance(BOB, BON), db.bonusEarned);
    dp = await readPool(provider, LOCKER, D);
    assert.equal(dp.totalStaked, 0n);
    assert.equal(dp.bonusPaid + dp.bonusReserve, U64_MAX);
    assert.equal(await balance(LOCKER, BON), dp.bonusReserve);
    assert.equal(await held(BIG), 0n);

    // Exactly 2^63 staked in all (perStaked in the contract): main and bonus rewards are shared fairly there too.
    await raw(alice, [await op(alice, 'create_pool', { admin: ALICE, stake_token: BIG, reward_token: TKN, title: 'two to the 63', bonus_token: RW3 })]);
    const E = (await listPools(provider, LOCKER)).find((p) => p.title === 'two to the 63').id;
    const stakeE = async (s, who, amount) => raw(s, [...await depositOps(s, BIG, who, amount), await op(s, 'stake', { id: String(E), staker: who, amount: String(amount) })]);
    await stakeE(bob, BOB, HALF - 10n);
    await stakeE(carol, CAROL, 10n);
    assert.equal((await readPool(provider, LOCKER, E)).totalStaked, HALF);
    const FUND = 1000n * E8;
    await raw(alice, [...await depositOps(alice, TKN, ALICE, FUND), await op(alice, 'fund_pool', { id: String(E), amount: String(FUND), duration_ms: '60000' })]);
    await raw(alice, [...await depositOps(alice, RW3, ALICE, FUND), await op(alice, 'fund_bonus', { id: String(E), amount: String(FUND), duration_ms: '60000' })]);
    const ep = await readPool(provider, LOCKER, E);
    await sleep(Math.max(0, Number(ep.bonusPeriodEndMs) - Date.now()) + 2_000);
    await chain.advanceBlocks(1);
    const eb = await readStake(provider, LOCKER, E, BOB);
    const ec = await readStake(provider, LOCKER, E, CAROL);
    assert.deepEqual([ec.earned, ec.bonusEarned], [0n, 0n], 'ten units beside 2^63 earn nothing');
    for (const earned of [eb.earned, eb.bonusEarned]) assert.ok(earned <= FUND && FUND - earned <= 20n, `all of it, never more: ${earned}`);
    await raw(bob, [await op(bob, 'claim_rewards', { id: String(E), staker: BOB })]);
    await raw(bob, [await op(bob, 'claim_bonus', { id: String(E), staker: BOB })]);
    await raw(bob, [await op(bob, 'unstake', { id: String(E), staker: BOB, amount: String(HALF - 10n) })]);
    await raw(carol, [await op(carol, 'unstake', { id: String(E), staker: CAROL, amount: '10' })]);
    assert.equal(await balance(BOB, BIG), HALF);
    assert.equal(await held(BIG), 0n);
  });

  // ---------- Pool options (template /2): each works, each is fixed or only loosens ----------
  await t.test('pool options: start date, decaying payout, limits that only loosen, a bonus token', async () => {
    const launch0 = async (symbol) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      await launchToken({ provider, nodeUrl, signer: key, bytecode: readFileSync(LAUNCH_WASM), network: 'test',
        form: { name: `Opt ${symbol}`, symbol, decimals: '0', supply: '1000000000', owner: ALICE, buyTax: '0', sellTax: '0', taxTo: '', burnTax: true, lockCode: true } });
      return key.getAddress();
    };
    const RW = await launch0('RW');
    const BN = await launch0('BN');
    const now = await headMs();
    const create = async (signer, args) => raw(signer, [await op(signer, 'create_pool', {
      admin: signer.getAddress(), stake_token: TKN, reward_token: RW, title: '', start_ms: '0', schedule: 0, decay_steps: 0, lock_ms: '0', early_exit: false,
      min_stake: '0', max_per_wallet: '0', max_total: '0', bonus_token: '', ...args,
    })]);
    // The contract refuses options outside its limits.
    const year = 365n * 86_400_000n;
    for (const [args, why] of [
      [{ schedule: 1, decay_steps: 9 }, /halves 2 to 8 times/], [{ schedule: 1, decay_steps: 1 }, /halves 2 to 8 times/], [{ schedule: 0, decay_steps: 3 }, /no halvings/],
      [{ schedule: 2 }, /0 = even, 1 = decaying/], [{ lock_ms: String(year + 1n) }, /at most 1 year/], [{ start_ms: String(now + year + 60_000n) }, /at most 1 year ahead/],
      [{ early_exit: true }, /needs a lock time/], [{ bonus_token: RW }, /differ from the reward token/], [{ bonus_token: ALICE }, /bonus token must be a token contract/],
      [{ min_stake: '10', max_per_wallet: '5' }, /at least the minimum stake/], [{ max_per_wallet: '10', max_total: '5' }, /at least the most per wallet/],
    ]) await assert.rejects(create(alice, args), why, JSON.stringify(args));

    // A decaying pool that starts in 20 seconds, with limits and a bonus token.
    const start = (await headMs()) + 20_000n;
    await create(alice, { title: 'opt decay', start_ms: String(start), schedule: 1, decay_steps: 2, min_stake: String(1n * E8), max_per_wallet: String(100n * E8), max_total: String(150n * E8), bonus_token: BN });
    let p = (await listPools(provider, LOCKER)).find((x) => x.title === 'opt decay');
    assert.equal(p.startMs, start);
    assert.equal(p.decaying, true);
    assert.equal(p.bonusToken, BN);
    const stakeRaw = async (signer, amount) => raw(signer, [...await depositOps(signer, TKN, signer.getAddress(), amount), await op(signer, 'stake', { id: String(p.id), staker: signer.getAddress(), amount: String(amount) })]);
    // Limits.
    await assert.rejects(stakeRaw(bob, E8 / 2n), /below this pool's minimum stake/);
    await assert.rejects(stakeRaw(bob, 101n * E8), /over this pool's most per wallet/);
    await stakeRaw(alice, 100n * E8);
    await assert.rejects(stakeRaw(bob, 60n * E8), /over this pool's most in all/);
    await act(bob, 'stake', { amount: '50' }, { pool: await readPool(provider, LOCKER, p.id) });
    const limits = (signer, min, most, all) => op(signer, 'loosen_pool_limits', { id: String(p.id), min_stake: String(min), max_per_wallet: String(most), max_total: String(all) });
    await assert.rejects(raw(alice, [await limits(alice, 2n * E8, 100n * E8, 150n * E8)]), /minimum stake can only go down/);
    await assert.rejects(raw(alice, [await limits(alice, E8, 99n * E8, 150n * E8)]), /most per wallet can only go up/);
    await assert.rejects(raw(alice, [await limits(alice, E8, 100n * E8, 149n * E8)]), /most in all can only go up/);
    await assert.rejects(raw(bob, [await limits(bob, E8, 100n * E8, 0n)]), /authoriz/i);
    await act(alice, 'loosen_pool_limits', { maxTotal: '0' }, { pool: await readPool(provider, LOCKER, p.id) });
    p = await readPool(provider, LOCKER, p.id);
    assert.equal(p.maxTotal, 0n, 'removed');
    await assert.rejects(raw(alice, [await limits(alice, E8, 100n * E8, 200n * E8)]), /most in all can only go up or be removed/, 'no limit can not become a limit again');
    // Rewards before the start: decaying over 60 s in 2 steps, and an even bonus.
    const rwInfo = await readToken(provider, RW);
    const bnInfo = await readToken(provider, BN);
    await act(alice, 'fund_pool', { amount: '1200', days: String(60 / 86400) }, { pool: p, token: rwInfo });
    await act(alice, 'fund_bonus', { amount: '300', days: String(60 / 86400) }, { pool: await readPool(provider, LOCKER, p.id), token: bnInfo });
    p = await readPool(provider, LOCKER, p.id);
    assert.equal(p.periodEndMs, start + 60_000n, 'the payout starts at the start date, not now');
    assert.equal(p.bonusPeriodEndMs, start + 60_000n);
    const r0 = p.rate;
    assert.ok(r0 * 30_000n * 3n / 2n <= 1200n * SCALE, 'the halving schedule never promises more than funded');
    await assert.rejects(raw(alice, [...await depositOps(alice, RW, ALICE, 1n), await op(alice, 'fund_pool', { id: String(p.id), amount: '1', duration_ms: '60000' })]), /only after its payout has ended/);
    // Before the start nothing is earned.
    assert.equal((await readStake(provider, LOCKER, p.id, ALICE)).earned, 0n);
    // After the first step the rate is half.
    await sleep(Number(start + 32_000n - (await headMs())));
    await chain.advanceBlocks(1);
    const mid = await readPool(provider, LOCKER, p.id);
    assert.equal(mid.rate, r0 >> 1n, 'the rate halved after the first step');
    const midEarned = (await readStake(provider, LOCKER, p.id, ALICE)).earned + (await readStake(provider, LOCKER, p.id, BOB)).earned;
    assert.ok(midEarned > 750n && midEarned < 900n, `about 2/3 of 1200 paid in the first half: ${midEarned}`);
    // After the end: about all paid, never more; bonus the same; each claim pays exactly what was earned.
    await sleep(Number(start + 62_000n - (await headMs())));
    await chain.advanceBlocks(1);
    const sa = await readStake(provider, LOCKER, p.id, ALICE);
    const sb = await readStake(provider, LOCKER, p.id, BOB);
    assert.ok(sa.earned + sb.earned <= 1200n && sa.earned + sb.earned >= 1195n, `main: ${sa.earned + sb.earned}`);
    assert.ok(sa.bonusEarned + sb.bonusEarned <= 300n && sa.bonusEarned + sb.bonusEarned >= 298n, `bonus: ${sa.bonusEarned + sb.bonusEarned}`);
    assert.ok(sa.earned > sb.earned * 19n / 10n, 'shared by stake (100 vs 50)');
    const before = { rw: await balance(BOB, RW), bn: await balance(BOB, BN) };
    await act(bob, 'claim_bonus', {}, { pool: p, stake: sb, token: bnInfo });
    assert.equal(await balance(BOB, BN) - before.bn, sb.bonusEarned);
    assert.equal(await balance(BOB, RW), before.rw, 'the bonus claim pays only the bonus token');
    await act(bob, 'claim_rewards', {}, { pool: p, stake: sb, token: rwInfo });
    assert.equal(await balance(BOB, RW) - before.rw, sb.earned);
    p = await readPool(provider, LOCKER, p.id);
    assert.equal(p.rewardsPaid + p.rewardReserve, 1200n);
    assert.equal(p.bonusPaid + p.bonusReserve, 300n);
    assert.equal(await held(RW), p.rewardReserve);
    assert.equal(await held(BN), p.bonusReserve);
    // Funding again after the end works (a fresh decaying payout).
    await raw(alice, [...await depositOps(alice, RW, ALICE, 10n), await op(alice, 'fund_pool', { id: String(p.id), amount: '10', duration_ms: '60000' })]);
    await act(alice, 'unstake', { amount: '100' }, { pool: p, stake: sa });
    await act(bob, 'unstake', { amount: '50' }, { pool: p, stake: await readStake(provider, LOCKER, p.id, BOB) });
  });

  await t.test('pool options: a hard lock keeps stakes in; early exit gives unclaimed rewards to the others', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    await launchToken({ provider, nodeUrl, signer: key, bytecode: readFileSync(LAUNCH_WASM), network: 'test',
      form: { name: 'Opt LK', symbol: 'LK', decimals: '0', supply: '1000000000', owner: ALICE, buyTax: '0', sellTax: '0', taxTo: '', burnTax: true, lockCode: true } });
    const LK = key.getAddress();
    const lkInfo = await readToken(provider, LK);
    const newPool = async (title, lockMs, earlyExit) => {
      await raw(alice, [await op(alice, 'create_pool', {
        admin: ALICE, stake_token: TKN, reward_token: LK, title, start_ms: '0', schedule: 0, decay_steps: 0, lock_ms: String(lockMs), early_exit: earlyExit,
        min_stake: '0', max_per_wallet: '0', max_total: '0', bonus_token: '',
      })]);
      return (await listPools(provider, LOCKER)).find((x) => x.title === title);
    };
    // Hard lock: 20 seconds, no way out sooner; rewards can be claimed meanwhile.
    let hard = await newPool('opt hard', 20_000n, false);
    await act(alice, 'fund_pool', { amount: '600', days: String(60 / 86400) }, { pool: hard, token: lkInfo });
    await act(bob, 'stake', { amount: '10' }, { pool: await readPool(provider, LOCKER, hard.id) });
    let s = await readStake(provider, LOCKER, hard.id, BOB);
    assert.ok(s.unlockMs > (await headMs()), 'locked after staking');
    // A stake restarts the lock, so nobody else may stake in bob's name (it could keep him locked forever).
    await assert.rejects(raw(alice, [...await depositOps(alice, TKN, ALICE, 1n), await op(alice, 'stake', { id: String(hard.id), staker: BOB, amount: '1' })]), /authoriz/i);
    assert.equal((await readStake(provider, LOCKER, hard.id, BOB)).unlockMs, s.unlockMs, 'the unlock date did not move');
    await assert.rejects(raw(bob, [await op(bob, 'unstake', { id: String(hard.id), staker: BOB, amount: '1' })]), /locked until/);
    await assert.rejects(buildAction('unstake', { amount: '1' }, { locker: LOCKER, wallet: BOB, token: tknInfo, nowMs: Number(await headMs()), pool: hard, stake: s }), /locked until/);
    await sleep(4_000);
    await chain.advanceBlocks(1);
    await act(bob, 'claim_rewards', {}, { pool: hard, stake: await readStake(provider, LOCKER, hard.id, BOB), token: lkInfo });
    await sleep(Number(s.unlockMs - (await headMs())) + 2_000);
    await chain.advanceBlocks(1);
    await act(bob, 'unstake', { amount: '10' }, { pool: hard, stake: await readStake(provider, LOCKER, hard.id, BOB) });

    // Early exit: alice and carol stake the same; alice leaves early and gives up her unclaimed rewards.
    const carol = await chain.newAccount({ koin: '1000', token: '100' });
    carol.provider = provider;
    const CAROL = carol.getAddress();
    let early = await newPool('opt early', 40_000n, true);
    await act(alice, 'fund_pool', { amount: '600', days: String(60 / 86400) }, { pool: early, token: lkInfo });
    await act(alice, 'stake', { amount: '10' }, { pool: await readPool(provider, LOCKER, early.id) });
    await act(carol, 'stake', { amount: '10' }, { pool: await readPool(provider, LOCKER, early.id) });
    await sleep(8_000);
    await chain.advanceBlocks(1);
    const sa = await readStake(provider, LOCKER, early.id, ALICE);
    assert.ok(sa.earned > 0n);
    await assert.rejects(raw(alice, [await op(alice, 'claim_rewards', { id: String(early.id), staker: ALICE })]), /once the stake's lock time is over/);
    early = await readPool(provider, LOCKER, early.id);
    const rateBefore = early.rate;
    const tknBefore = await balance(ALICE);
    const lkBefore = await balance(ALICE, LK);
    // Leaving early must be confirmed in the call itself: without accept_forfeit the contract refuses.
    await assert.rejects(raw(alice, [await op(alice, 'unstake', { id: String(early.id), staker: ALICE, amount: '10', accept_forfeit: false })]), /confirm you accept/);
    const leave = await buildAction('unstake', { amount: '10' }, { locker: LOCKER, wallet: ALICE, token: tknInfo, nowMs: Number(await headMs()), pool: early, stake: sa });
    assert.equal(leave.oneWay, true);
    await sendAction({ provider, nodeUrl, signer: alice, locker: LOCKER, built: leave, network: 'test' });
    assert.equal(await balance(ALICE) - tknBefore, 10n * E8, 'the stake comes back in full');
    assert.equal(await balance(ALICE, LK), lkBefore, 'no rewards');
    early = await readPool(provider, LOCKER, early.id);
    assert.ok(early.recycled >= sa.earned, `the rewards went back into the payout: ${early.recycled}`);
    assert.ok(early.rate > rateBefore, 'the payout rate rose for those who stayed');
    assert.equal((await readStake(provider, LOCKER, early.id, ALICE)).earned, 0n);
    // Carol stays to the end and gets (nearly) everything; never more than funded.
    await sleep(Math.max(Number(early.periodEndMs - (await headMs())), Number((await readStake(provider, LOCKER, early.id, CAROL)).unlockMs - (await headMs()))) + 2_000);
    await chain.advanceBlocks(1);
    const sc = await readStake(provider, LOCKER, early.id, CAROL);
    assert.ok(sc.earned <= 600n && sc.earned >= 590n, `carol gets the rewards alice gave up: ${sc.earned}`);
    await act(carol, 'claim_rewards', {}, { pool: early, stake: sc, token: lkInfo });
    await act(carol, 'unstake', { amount: '10' }, { pool: early, stake: await readStake(provider, LOCKER, early.id, CAROL) });
    early = await readPool(provider, LOCKER, early.id);
    assert.equal(early.rewardsPaid + early.rewardReserve, 600n);
    assert.equal(await held(LK), (await readPool(provider, LOCKER, hard.id)).rewardReserve + early.rewardReserve);
    assert.equal(early.totalStaked, 0n);
  });

  await t.test('a copy whose address held fake records first is refused by initialize and not trusted by the page', async () => {
    const attacker = await chain.newAccount({ koin: '500', token: '0' });
    attacker.provider = provider;
    const FAKE = attacker.getAddress();
    const preload = readFileSync(PRELOAD);
    // Fake info that points at the REAL token lock's set-up transaction, plus a fake 10^12 stake.
    const idBytes = Buffer.from(setupDone.transactionId.replace(/^0x/, ''), 'hex');
    const fakeInfo = { template: TEMPLATE, name: 'Fake locks', lock_count: '0', pool_count: '1', setup_transaction: utils.encodeBase64url(idBytes), setup_height: String(setupDone.blockNumber - 1) };
    const args = await new Serializer(TOKEN_LOCK_ABI.koilib_types).serialize(fakeInfo, 'token_lock.lock_info');
    await raw(attacker, [
      { upload_contract: { contract_id: FAKE, bytecode: utils.encodeBase64url(preload), abi: '', authorizes_upload_contract: true } },
      { call_contract: { contract_id: FAKE, entry_point: 1, args: utils.encodeBase64url(args) } },
    ]);
    await raw(attacker, [{ upload_contract: { contract_id: FAKE, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } }]);
    const read = await readTokenLock({ provider, nodeUrl }, FAKE);
    assert.equal(read.knownTemplate, TEMPLATE, 'it runs the real code');
    assert.equal(read.sealed, true);
    assert.equal(read.proven, false);
    assert.match(read.reason, /another address|not found|Do not use it/);
    // The page code refuses to send anything to it.
    const built = await buildAction('stake', { amount: '1' }, { locker: FAKE, wallet: ALICE, token: tknInfo, depositStyle: 'approve', pool: { id: 1n, stakeToken: TKN, rewardToken: TKN } });
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, locker: FAKE, built, network: 'test' }), /Nothing was sent/);
    // And a second attacker, who tries to initialize on top of the fake records, is refused by the contract.
    const attacker2 = await chain.newAccount({ koin: '500', token: '0' });
    attacker2.provider = provider;
    const FAKE2 = attacker2.getAddress();
    await raw(attacker2, [
      { upload_contract: { contract_id: FAKE2, bytecode: utils.encodeBase64url(preload), abi: '', authorizes_upload_contract: true } },
      { call_contract: { contract_id: FAKE2, entry_point: 1, args: utils.encodeBase64url(await new Serializer(TOKEN_LOCK_ABI.koilib_types).serialize({ name: '' }, 'token_lock.lock_info')) } },
    ]);
    const init = (await new Contract({ id: FAKE2, abi: TOKEN_LOCK_ABI, provider }).functions.initialize({ name: 'Mine' }, { onlyOperation: true })).operation;
    await assert.rejects(raw(attacker2, [
      { upload_contract: { contract_id: FAKE2, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
      init,
    ]), /already holds data from other code/);
  });

  await t.test('a dApp contract the wallet signs for can not act in its name (hand over, extend, pools, lock, unstake)', async () => {
    const l = (await listLocks(provider, LOCKER, { by: 'beneficiary', address: ALICE }))[0];
    assert.ok(l, 'Alice has a lock');
    assert.equal(pool.admin, ALICE);
    // Alice signs a transaction for "some app" (the relay); the app tries to act in her name.
    const tries = [
      ['set_beneficiary', { id: String(l.id), beneficiary: BOB }],
      ['extend_lock', { id: String(l.id), end_ms: String(l.endMs + 1_000_000n) }],
      ['set_pool_admin', { id: String(pool.id), admin: BOB }],
      ['fund_pool', { id: String(pool.id), amount: '1', duration_ms: '60000' }],
      ['create_pool', { admin: ALICE, stake_token: TKN, reward_token: TKN, title: 'x' }],
      ['create_lock', { token: TKN, beneficiary: BOB, amount: '1', start_ms: '0', cliff_ms: '0', end_ms: String((await headMs()) + 600_000n), title: '', creator: ALICE }],
      ['unstake', { id: String(pool.id), staker: ALICE, amount: '1' }],
    ];
    for (const [name, args] of tries) {
      await assert.rejects(raw(alice, [await viaRelay(LOCKER, ENTRY[name], await op(alice, name, args))]), /directly from your own wallet/, name);
    }
    assert.equal((await readLock(provider, LOCKER, l.id)).beneficiary, ALICE);
    assert.equal((await readPool(provider, LOCKER, pool.id)).admin, ALICE);
    // Directly from her own wallet it still works.
    await act(alice, 'set_pool_admin', { admin: BOB }, { pool });
    assert.equal((await readPool(provider, LOCKER, pool.id)).admin, BOB);
    await act(bob, 'set_pool_admin', { admin: ALICE }, { pool: await readPool(provider, LOCKER, pool.id) });
    pool = await readPool(provider, LOCKER, pool.id);
  });

  await t.test('an account that gave a token allowance is refused; a copy set up anyway is flagged and gets no deposits', async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const TRAP = key.getAddress();
    const RE = await relayAddress();
    const tokenOp = async (signer, name, args) => (await new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer }).functions[name](args, { onlyOperation: true })).operation;
    await raw(key, [await tokenOp(key, 'approve', { owner: TRAP, spender: RE, value: String(2n ** 64n - 1n) })]);
    await assert.rejects(setupTokenLock({ provider, nodeUrl, signer: key, bytecode, name: 'Trap', network: 'test' }), /already sent transactions/);
    // Set up anyway, bypassing the page code: the contract accepts it, the allowance survives.
    await raw(key, [
      { upload_contract: { contract_id: TRAP, bytecode: utils.encodeBase64url(bytecode), abi: '', authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
      (await new Contract({ id: TRAP, abi: TOKEN_LOCK_ABI, provider }).functions.initialize({ name: 'Trap' }, { onlyOperation: true })).operation,
    ]);
    const read = await readTokenLock({ provider, nodeUrl }, TRAP);
    assert.equal(read.proven, true);
    assert.equal(read.oldBuild, false);
    const found = await checkLockerAllowances(provider, TRAP, { network: 'test', extraTokens: [TKN], info: read.info });
    assert.equal(found.complete, true);
    assert.deepEqual(found.rows.map((r) => [r.token.address, r.spender]), [[TKN, RE]]);
    // The page code refuses to put tokens in it.
    const now = await headMs();
    const built = await buildAction('create_lock', { token: TKN, amount: '5', beneficiary: ALICE, mode: 'once', end: date(now + 3_600_000n) }, { locker: TRAP, wallet: ALICE, nowMs: Number(now), token: tknInfo, depositStyle: 'approve' });
    await assert.rejects(sendAction({ provider, nodeUrl, signer: alice, locker: TRAP, built, network: 'test' }), /permission to move its tokens.*Nothing was sent/);
    assert.equal(await balance(TRAP), 0n);
    // This is the danger: tokens put in it anyway (bypassing the page) can be taken by the spender.
    await raw(alice, [...await depositOps(alice, TKN, ALICE, 5n * E8, TRAP), await op(alice, 'create_lock', {
      token: TKN, beneficiary: ALICE, amount: String(5n * E8), start_ms: '0', cliff_ms: '0', end_ms: String(now + 3_600_000n), title: '', creator: ALICE,
    }).then((o) => ({ call_contract: { ...o.call_contract, contract_id: TRAP } }))]);
    assert.equal(await balance(TRAP), 5n * E8);
    const before = await balance(BOB);
    await raw(bob, [await viaRelay(TKN, 0x27f576ca, await tokenOp(bob, 'transfer', { from: TRAP, to: BOB, value: String(5n * E8) }))]);
    assert.equal(await balance(BOB), before + 5n * E8);
    assert.equal(await balance(TRAP), 0n);
  });

  await t.test('the page in a real browser: read, set up, lock, claim and stake, signed by a stand-in Kondor', async () => {
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    // The page's new token lock account holds no KOIN: the main wallet pays its Mana (real-wallet test, finding 1).
    const pageKey = await chain.newAccount({ koin: '0', token: '0' });
    const PAGE_LOCKER = pageKey.getAddress();
    pageKey.provider = provider;
    const keys = { [PAGE_LOCKER]: pageKey, [ALICE]: alice };
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A stand-in for the Kondor extension: signs in Node.js with the test keys (memory only).
    await page.exposeFunction('__testSign', async (address, txJson) => {
      const signer = keys[address];
      if (!signer) throw new Error(`no test key for ${address}`);
      return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'Main', address: '${ALICE}' }, { name: 'New', address: '${PAGE_LOCKER}' }],
        getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }),
      };`,
    }));
    const statusIs = (id, re, timeout = 120_000) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout });

    // A link that names a stranger's node: nothing is asked of that node until the reader presses Open.
    const asked = [];
    await page.route('https://stranger.example/**', (r) => { asked.push(r.request().url()); return r.abort(); });
    await page.goto(`${base}token-lock/?steps=all&rpc=https%3A%2F%2Fstranger.example&lock=${LOCKER}`);
    await statusIs('lock-status', /This link names its own node/, 30_000);
    assert.deepEqual(asked, []);

    // Read the token lock the test set up.
    // Step by step, as people see it: a Review that can't go on says why in the step they are on.
    await page.goto(`${base}token-lock/?step=2&network=local&rpc=${encodeURIComponent(nodeUrl)}`);
    await page.click('#lk-review');
    assert.match(await page.locator('.step-card:visible [data-said-at]').innerText(), /paste a Koinos token address/);
    await page.goto(`${base}token-lock/?steps=all&network=local&rpc=${encodeURIComponent(nodeUrl)}&lock=${LOCKER}`);
    assert.equal(await page.locator('.tool-side h2').first().textContent(), 'What it is');
    await statusIs('lock-status', /Test locks/, 30_000);
    assert.equal(await page.locator('#lock-sample').count(), 0, 'the example leaves once a real lock is open');
    await page.waitForSelector('#locks-list li', { timeout: 30_000 });
    assert.match(await page.textContent('#locks-list'), /Team tokens/);
    await page.fill('#find-token', TKN);
    await page.click('#find-token-go');
    await statusIs('find-token-result', /2 lock/, 30_000);
    await page.waitForSelector('#pools-list li', { timeout: 30_000 });
    assert.match(await page.textContent('#pools-list'), /TKN staking/);

    // Set up a new token lock from the page.
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#setup-account option').length >= 3);
    await page.selectOption('#wallet', ALICE);
    await page.selectOption('#setup-account', PAGE_LOCKER);
    assert.equal(await page.inputValue('#setup-payer'), ALICE, 'the main wallet is picked to pay the Mana');
    await page.waitForFunction(() => /Needs about [\d.]+ Mana\. This wallet has [\d.,]+: enough/.test(document.getElementById('setup-cost').textContent), null, { timeout: 30_000 });
    await page.fill('#setup-name', 'Page locks');
    await page.click('#setup');
    await statusIs('setup-status', /Done: your token lock is at/);
    assert.equal(await chain.balanceOf(chain.koin, PAGE_LOCKER), 0n, 'no KOIN was stranded in the new token lock');
    await statusIs('lock-status', /Page locks/);
    assert.equal(await page.inputValue('#locker'), PAGE_LOCKER);

    // Lock tokens: review first, then send.
    await page.fill('#lk-token', TKN);
    await page.fill('#lk-amount', '7');
    const end = new Date(Date.now() + 15_000);
    const local = new Date(end.getTime() - end.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
    // datetime-local takes seconds when set directly (typing it only offers minutes).
    await page.$eval('#lk-end', (e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, local);
    // Chromium drops ":00" seconds from the value (it failed once when the end fell on a whole minute).
    assert.equal(await page.inputValue('#lk-end'), local.endsWith(':00') ? local.slice(0, 16) : local);
    await page.fill('#lk-title', 'Page lock');
    await page.click('#lk-review');
    await statusIs('status', /Read what will happen/, 30_000);
    assert.match(await page.textContent('#review'), /Send 7 TKN from your wallet/);
    await page.click('#send');
    await statusIs('status', /Done/);
    const [made] = await listLocks(provider, PAGE_LOCKER);
    assert.equal(made.amount, 7n * E8);
    assert.equal(made.beneficiary, ALICE);
    assert.equal(made.title, 'Page lock');

    // After the unlock date: Claim from the list.
    await sleep(Number(made.endMs) - Date.now() + 2_000);
    await chain.advanceBlocks(1);
    await page.click('#find-all');
    await page.locator('#locks-list button', { hasText: 'Claim' }).first().click();
    await statusIs('status', /Read what will happen/, 30_000);
    const before = await balance(ALICE);
    await page.click('#send');
    await statusIs('status', /Done/);
    assert.equal((await balance(ALICE)) - before, 7n * E8);

    // A staking pool from the page, then stake in it.
    await page.locator('summary', { hasText: 'Start a staking pool' }).click();
    await page.fill('#pl-stake', TKN);
    await page.fill('#pl-reward', TKN);
    await page.fill('#pl-title', 'Page pool');
    await page.click('#pl-review');
    await statusIs('status', /Read what will happen/, 30_000);
    await page.click('#send');
    await statusIs('status', /Done/);
    await page.waitForSelector('#pools-list li:has-text("Page pool")', { timeout: 30_000 });
    await page.locator('#pools-list li', { hasText: 'Page pool' }).locator('button', { hasText: 'Stake' }).click();
    await page.fill('#act-amount', '3');
    await page.click('#act-review');
    await statusIs('status', /Read what will happen/, 30_000);
    await page.click('#send');
    await statusIs('status', /Done/);
    assert.equal((await readStake(provider, PAGE_LOCKER, 1n, ALICE)).staked, 3n * E8);
    // A mistake is caught before Kondor opens.
    await page.locator('#pools-list li', { hasText: 'Page pool' }).locator('button', { hasText: 'Take stake back' }).click();
    await page.fill('#act-amount', '4');
    await page.click('#act-review');
    await statusIs('status', /more than your wallet has staked/, 30_000);
    assert.deepEqual(errors, []);
  });
});
