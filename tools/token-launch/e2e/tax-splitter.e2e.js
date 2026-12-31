// The tax splitter on a real local chain in Docker: a launch token whose 2% tax goes to a splitter, which shares it
// out into a Koinos Tools staking pool, a wallet and a burn; set up through the same code the page uses (paid by
// another wallet, so no KOIN sits on the splitter), run by a stranger, the hourly limit, a payout that is running,
// and every way to take the tokens another way refused. Never touches mainnet. Not part of "npm test":
//   npm run test:tax-splitter   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { launchToken } from '../src/launch.js';
import { SPLITTER_SHA256, TAX_SPLITTER_ABI, buildSplitArgs, buildSplitterSetupOperations, readSplitter, runSplitter, setupSplitter, splitterTodo } from '../src/splitter.js';
import { TOKEN_LOCK_ABI } from '../../token-lock/src/abi.js';
import { readPool, setupTokenLock } from '../../token-lock/src/lock.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fileURLToPath } from 'node:url';

const PROJECT = 'koinos-tools-tax-splitter-test';
const RPC_PORT = 8780;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../splitter-contract/build/tax-splitter.wasm', import.meta.url);
const TOKEN_WASM = new URL('../contract/build/launch-token.wasm', import.meta.url);
const LOCK_WASM = new URL('../../token-lock/contract/build/token-lock.wasm', import.meta.url);
const RELAY = new URL('../contract/build/test-contracts/relay.wasm', import.meta.url);
const E8 = 10n ** 8n;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const HOUR_N = 3_600_000n;

test('tax splitter on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  for (const f of [WASM, TOKEN_WASM, LOCK_WASM, RELAY]) assert.ok(existsSync(f), `build first: npm run test:tax-splitter builds ${f.pathname}`);
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../splitter-contract/wasm.sha256', import.meta.url), 'utf8').trim();
    assert.equal(createHash('sha256').update(bytecode).digest('hex'), want);
    assert.equal(want, SPLITTER_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'tax-splitter-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -10 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;

  const owner = await chain.newAccount({ koin: '2000', token: '0' });
  const tokenKey = await chain.newAccount({ koin: '500', token: '0' });
  const lockKey = await chain.newAccount({ koin: '0', token: '0' });
  const splitKey = await chain.newAccount({ koin: '0', token: '0' });
  const trader = await chain.newAccount({ koin: '100', token: '0' });
  const stranger = await chain.newAccount({ koin: '100', token: '0' });
  for (const s of [owner, tokenKey, lockKey, splitKey, trader, stranger]) s.provider = provider;
  const OWNER = owner.getAddress();
  const TOKEN = tokenKey.getAddress();
  const LOCKER = lockKey.getAddress();
  const SPLITTER = splitKey.getAddress();
  const TRADER = trader.getAddress();
  const FUN = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const placeholder = new Signer({ privateKey: randomBytes(32) }).getAddress();

  const balance = async (who, token = TOKEN) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const supply = async () => BigInt((await new Contract({ id: TOKEN, abi: LAUNCH_TOKEN_ABI, provider }).functions.total_supply()).result?.value ?? '0');
  const headMs = async () => BigInt((await provider.getHeadInfo()).head_block_time);
  const raw = async (signer, ops, signers = [signer]) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const o of ops) await tx.pushOperation(o);
    await tx.prepare();
    for (const s of signers) await s.signTransaction(tx.transaction);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const fns = (id, abi, signer) => new Contract({ id, abi, provider, signer }).functions;
  const op = async (id, abi, signer, name, args) => (await fns(id, abi, signer)[name](args, { onlyOperation: true })).operation;
  const tokenOp = (signer, name, args) => op(TOKEN, LAUNCH_TOKEN_ABI, signer, name, args);
  const lockOp = (signer, name, args) => op(LOCKER, TOKEN_LOCK_ABI, signer, name, args);
  const splitOp = (signer, name, args = {}) => op(SPLITTER, TAX_SPLITTER_ABI, signer, name, args);

  await t.test('a launch token with a 2% buy and sell tax, a quarter of it burned by the token', async () => {
    await launchToken({
      provider, nodeUrl, signer: tokenKey, bytecode: readFileSync(TOKEN_WASM), network: 'test',
      form: { name: 'Split Test', symbol: 'SPLIT', decimals: '8', supply: '1000000', owner: OWNER, buyTax: '2', sellTax: '2', taxTo: placeholder, taxBurnPercent: '25', burnTax: false, lockCode: true },
    });
    assert.equal(await balance(OWNER), 1_000_000n * E8);
  });

  let poolId;
  await t.test('a staking pool for the token, in a token lock set up with no KOIN on it', async () => {
    const lock = await setupTokenLock({ provider, nodeUrl, signer: lockKey, payerSigner: owner, bytecode: readFileSync(LOCK_WASM), name: 'Split pool', network: 'test' });
    assert.equal(lock.read.proven, true);
    await raw(owner, [await lockOp(owner, 'create_pool', { admin: OWNER, stake_token: TOKEN, reward_token: TOKEN, title: 'SPLIT staking' })]);
    poolId = 1n;
    const pool = await readPool(provider, LOCKER, poolId);
    assert.equal(pool.admin, OWNER);
    assert.equal(pool.rewardToken, TOKEN);
  });

  const form = {
    name: 'SPLIT tax', token: TOKEN,
    parts: [
      { kind: 'stake', to: LOCKER, poolId: '1', days: '1', percent: '50' },
      { kind: 'send', to: FUN, percent: '30' },
      { kind: 'burn', percent: '20' },
    ],
  };

  await t.test('set-up refusals before the wallet opens', async () => {
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode: changed, form, network: 'test' }), /not the current build/);
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, form, network: 'mainnet' }), /not Koinos mainnet/);
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, form: { ...form, parts: form.parts.slice(1) }, network: 'test' }), /add up to 50%/);
    // Wrong pools and sends to a contract would trap the tax for good: refused before the wallet opens.
    await raw(owner, [await lockOp(owner, 'create_pool', { admin: OWNER, stake_token: TOKEN, reward_token: KOIN, title: 'pays KOIN' })]);
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, network: 'test', form: { ...form, parts: [{ ...form.parts[0], poolId: '2' }, ...form.parts.slice(1)] } }), /pays its rewards in another token/);
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, network: 'test', form: { ...form, parts: [{ ...form.parts[0], poolId: '9' }, ...form.parts.slice(1)] } }), /pool was not found/);
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, network: 'test', form: { ...form, parts: [form.parts[0], { ...form.parts[1], to: LOCKER }, form.parts[2]] } }), /is a contract/);
    // An account that already sent a transaction (the owner made the pool) may have given allowances: never.
    await assert.rejects(setupSplitter({ provider, nodeUrl, signer: owner, bytecode, form, network: 'test' }), /already sent transactions/);
  });

  let setup;
  await t.test('set up: paid by the owner\'s wallet, sealed, proven, no KOIN on the splitter', async () => {
    const before = await balance(OWNER, KOIN);
    setup = await setupSplitter({ provider, nodeUrl, signer: splitKey, payerSigner: owner, bytecode, form, network: 'test' });
    assert.equal(setup.splitter, SPLITTER);
    assert.equal(setup.read.sealed, true);
    assert.equal(setup.read.proven, true);
    assert.equal(setup.read.info.parts.length, 3);
    assert.deepEqual(setup.read.info.parts.map((p) => [p.kind, p.bps]), [['stake', 5000], ['send', 3000], ['burn', 2000]]);
    assert.equal(await balance(SPLITTER, KOIN), 0n);
    assert.equal(await balance(OWNER, KOIN), before, 'Mana is not KOIN');
    t.diagnostic(`set-up used ${setup.rcUsed} rc, usage ${JSON.stringify(setup.usage, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
  });

  await t.test('the token\'s owner points the tax at the splitter; a sale pays the tax there', async () => {
    await raw(owner, [await tokenOp(owner, 'set_tax_to', { address: SPLITTER })]);
    // A test "pool": the relay contract, marked as a pool. A sale is a transfer into it.
    const relayKey = await chain.newAccount({ koin: '100', token: '0' });
    const RP = relayKey.getAddress();
    await chain.send([{ upload_contract: { contract_id: RP, bytecode: utils.encodeBase64url(readFileSync(RELAY)), abi: '' } }], [relayKey]);
    await raw(owner, [await tokenOp(owner, 'set_pool', { address: RP, enabled: true }), await tokenOp(owner, 'transfer', { from: OWNER, to: TRADER, value: String(20_000n * E8) })]);
    await raw(trader, [await tokenOp(trader, 'transfer', { from: TRADER, to: RP, value: String(10_000n * E8) })]);
    // 2% of 10,000 = 200 tax; the token burns 25% of it (50); the splitter gets 150.
    assert.equal(await balance(SPLITTER), 150n * E8);
  });

  await t.test('a run waits until the pool is handed to the splitter (the tax just waits)', async () => {
    const { todo } = await splitterTodo({ provider, nodeUrl }, SPLITTER, setup.read.info);
    assert.equal(todo.length, 1);
    assert.match(todo[0], /hands the pool to this splitter/);
    await assert.rejects(runSplitter({ provider, nodeUrl, signer: stranger, splitter: SPLITTER, network: 'test' }), /hands the pool to this splitter.*Nothing was sent/);
    await assert.rejects(raw(stranger, [await splitOp(stranger, 'run')]), /staking pool's admin first/);
    await raw(owner, [await lockOp(owner, 'set_pool_admin', { id: '1', admin: SPLITTER })]);
    const after = await splitterTodo({ provider, nodeUrl }, SPLITTER, setup.read.info);
    assert.deepEqual(after.todo, []);
    assert.match(after.tips.join(' '), /tax-free/, 'the page suggests making the splitter tax-free');
    // Someone stakes, so the payout clock runs (with nobody staking, the token lock moves the end later).
    await raw(trader, [
      await tokenOp(trader, 'approve', { owner: TRADER, spender: LOCKER, value: String(1000n * E8) }),
      await lockOp(trader, 'stake', { id: '1', staker: TRADER, amount: String(1000n * E8) }),
    ]);
  });

  let firstEnd;
  await t.test('anyone runs it: 50% to the staking pool, 30% to the fun wallet, 20% burned, nothing left, approve taken back', async () => {
    const supplyBefore = await supply();
    const sent = await runSplitter({ provider, nodeUrl, signer: stranger, splitter: SPLITTER, network: 'test' });
    t.diagnostic(`a run used ${sent.rcUsed} rc`);
    assert.equal(await balance(SPLITTER), 0n);
    assert.equal(await balance(FUN), 45n * E8);
    assert.equal(supplyBefore - await supply(), 30n * E8);
    const pool = await readPool(provider, LOCKER, poolId);
    assert.equal(pool.rewardsFunded, 75n * E8);
    assert.equal(await balance(LOCKER), 1075n * E8, 'the stake and the rewards');
    const now = await headMs();
    assert.ok(pool.periodEndMs > now + 23n * BigInt(HOUR) && pool.periodEndMs <= now + BigInt(DAY), 'paid out over one day');
    firstEnd = pool.periodEndMs;
    const allowance = await fns(TOKEN, LAUNCH_TOKEN_ABI).allowance({ owner: SPLITTER, spender: LOCKER });
    assert.equal(BigInt(allowance.result?.value ?? 0), 0n, 'no allowance left for the token lock');
    const read = await readSplitter({ provider, nodeUrl }, SPLITTER);
    assert.equal(read.info.runs, 1n);
    assert.equal(read.info.totalSplit, 150n * E8);
  });

  await t.test('at most once an hour', async () => {
    await raw(owner, [await tokenOp(owner, 'transfer', { from: OWNER, to: SPLITTER, value: String(100n * E8) })]);
    await assert.rejects(runSplitter({ provider, nodeUrl, signer: stranger, splitter: SPLITTER, network: 'test' }), /less than an hour ago/);
    await assert.rejects(raw(stranger, [await splitOp(stranger, 'run')]), /less than an hour ago/);
  });

  await t.test('a second run adds to the running payout and never slows it down', async () => {
    await chain.skipTime(2 * HOUR);
    const before = await readPool(provider, LOCKER, poolId);
    await runSplitter({ provider, nodeUrl, signer: trader, splitter: SPLITTER, network: 'test' });
    const pool = await readPool(provider, LOCKER, poolId);
    const now = await headMs();
    assert.ok(pool.periodEndMs >= firstEnd && pool.periodEndMs <= now + BigInt(DAY), 'stretched, at most one day from now');
    assert.ok(pool.rate >= before.rate, 'the payout did not slow down');
    assert.equal(pool.rewardsFunded, 125n * E8);
    assert.equal(await balance(FUN), 75n * E8);
    assert.equal(await balance(SPLITTER), 0n);
    await assert.rejects(raw(stranger, [await splitOp(stranger, 'run')]), /less than an hour ago/);
  });

  await t.test('a run minutes before a payout ends spreads the new rewards out: no burst for a last-minute staker (review)', async () => {
    const end = (await readPool(provider, LOCKER, poolId)).periodEndMs;
    await chain.skipTime(Number(end - await headMs()) - 4 * 60_000);
    await raw(owner, [await tokenOp(owner, 'transfer', { from: OWNER, to: SPLITTER, value: String(20n * E8) })]);
    const before = await readPool(provider, LOCKER, poolId);
    const left = before.periodEndMs - await headMs();
    assert.ok(left > 60_000n && left < 5n * 60_000n, `minutes left (${left} ms)`);
    await runSplitter({ provider, nodeUrl, signer: trader, splitter: SPLITTER, network: 'test' });
    const pool = await readPool(provider, LOCKER, poolId);
    assert.equal(pool.rewardsFunded, 135n * E8);
    assert.ok(pool.rate >= before.rate, 'not slower');
    assert.ok(pool.rate * 100n <= before.rate * 101n, `about the same rate, not a burst (${before.rate} -> ${pool.rate})`);
    assert.ok(pool.periodEndMs - before.periodEndMs > 2n * HOUR_N, 'the 10 new tokens go out over hours, not the last minutes');
  });

  await t.test('an empty splitter has nothing to run', async () => {
    await chain.skipTime(2 * HOUR);
    await assert.rejects(raw(stranger, [await splitOp(stranger, 'run')]), /no tax to split/);
  });

  await t.test('nobody can take the tokens another way, change the rules or the code', async () => {
    await raw(owner, [await tokenOp(owner, 'transfer', { from: OWNER, to: SPLITTER, value: String(10n * E8) })]);
    // The splitter's own key (here with a stranger paying its Mana): no transfer, no approve, no burn, no new code, no second set-up.
    await assert.rejects(raw(stranger, [await tokenOp(splitKey, 'transfer', { from: SPLITTER, to: TRADER, value: '1' })], [stranger, splitKey]), /authoriz/i);
    await assert.rejects(raw(stranger, [await tokenOp(splitKey, 'approve', { owner: SPLITTER, spender: TRADER, value: '1' })], [stranger, splitKey]), /authoriz/i);
    await assert.rejects(raw(stranger, [await tokenOp(splitKey, 'burn', { from: SPLITTER, value: '1' })], [stranger, splitKey]), /authoriz/i);
    await assert.rejects(raw(stranger, [await splitOp(splitKey, 'initialize', { name: 'again', token: TOKEN, parts: [{ kind: 1, to: TRADER, pool_id: '0', duration_ms: '0', bps: 10000 }] })], [stranger, splitKey]), /already set up/);
    const again = new Contract({ id: SPLITTER, abi: TAX_SPLITTER_ABI, provider, signer: splitKey, bytecode });
    const { operation } = await again.deploy({ onlyOperation: true, authorizesUploadContract: true });
    await assert.rejects(raw(stranger, [operation], [stranger, splitKey]), /authoriz/i);
    // The pool it now runs: only the splitter could hand it on, and it never does.
    await assert.rejects(raw(owner, [await lockOp(owner, 'set_pool_admin', { id: '1', admin: OWNER })]), /authoriz|admin/i);
    await assert.rejects(raw(owner, [await lockOp(owner, 'fund_pool', { id: '1', amount: '1', duration_ms: String(DAY) })]), /authoriz|admin/i);
    assert.equal(await balance(SPLITTER), 10n * E8, 'still there for the next run');
  });

  await t.test('a contract the splitter calls can not reuse its approve: it is always 0 after a run', async () => {
    const allowances = (await fns(TOKEN, LAUNCH_TOKEN_ABI).get_allowances({ owner: SPLITTER, limit: 10 })).result?.allowances ?? [];
    assert.ok(allowances.every((a) => BigInt(a.value ?? 0) === 0n));
  });

  await t.test('a wallet limit during the token\'s launch limits blocks runs until the splitter is made tax-free (review)', async () => {
    const key2 = await chain.newAccount({ koin: '500', token: '0' });
    key2.provider = provider;
    const T2 = key2.getAddress();
    await launchToken({
      provider, nodeUrl, signer: key2, bytecode: readFileSync(TOKEN_WASM), network: 'test',
      form: { name: 'Limit Test', symbol: 'LIM', decimals: '8', supply: '1000000', owner: OWNER, buyTax: '2', sellTax: '2', taxTo: placeholder, taxBurnPercent: '0', burnTax: false, lockCode: true, limits: true, maxWalletPercent: '1', maxTxPercent: '', limitsDays: '30' },
    });
    const sk = await chain.newAccount({ koin: '0', token: '0' });
    sk.provider = provider;
    const S2 = sk.getAddress();
    await setupSplitter({ provider, nodeUrl, signer: sk, payerSigner: owner, bytecode, network: 'test', form: { name: 'LIM tax', token: T2, parts: [{ kind: 'send', to: FUN, percent: '100' }] } });
    const t2 = (signer, name, args) => op(T2, LAUNCH_TOKEN_ABI, signer, name, args);
    await raw(owner, [await t2(owner, 'transfer', { from: OWNER, to: S2, value: String(20_000n * E8) })]);
    const info2 = (await readSplitter({ provider, nodeUrl }, S2)).info;
    const { todo } = await splitterTodo({ provider, nodeUrl }, S2, info2, Number(await headMs()));
    assert.match(todo.join(' '), /launch wallet limit.*tax-free/);
    await assert.rejects(runSplitter({ provider, nodeUrl, signer: stranger, splitter: S2, network: 'test', nowMs: Number(await headMs()) }), /launch wallet limit/);
    await assert.rejects(raw(stranger, [await op(S2, TAX_SPLITTER_ABI, stranger, 'run', {})]), /launch limit|refused to send a part/);
    await raw(owner, [await t2(owner, 'set_tax_exempt', { address: S2, enabled: true })]);
    await runSplitter({ provider, nodeUrl, signer: stranger, splitter: S2, network: 'test', nowMs: Number(await headMs()) });
    assert.equal(await balance(FUN, T2), 20_000n * E8);
  });

  await t.test('a splitter whose address gave an allowance before its set-up is never shown as proven (review)', async () => {
    const bad = await chain.newAccount({ koin: '10', token: '0' });
    bad.provider = provider;
    const BAD = bad.getAddress();
    await raw(bad, [await tokenOp(bad, 'approve', { owner: BAD, spender: TRADER, value: String(1000n * E8) })]);
    const ops = await buildSplitterSetupOperations({ splitter: BAD, bytecode, args: buildSplitArgs({ name: 'Trap', token: TOKEN, parts: [{ kind: 'send', to: FUN, percent: '100' }] }) });
    await raw(bad, ops);
    const read = await readSplitter({ provider, nodeUrl }, BAD);
    assert.equal(read.isSplitter, true);
    assert.equal(read.proven, false);
    assert.match(read.reason, /permission to move its tokens/);
    await assert.rejects(runSplitter({ provider, nodeUrl, signer: stranger, splitter: BAD, network: 'test' }), /permission to move/);
  });

  await t.test('the contract itself refuses a send part that is a contract, and a pool in another token', async () => {
    const k = await chain.newAccount({ koin: '10', token: '0' });
    k.provider = provider;
    const K = k.getAddress();
    const tryInit = async (parts) => raw(k, await buildSplitterSetupOperations({ splitter: K, bytecode, args: { name: 'x', token: TOKEN, parts } }));
    await assert.rejects(tryInit([{ kind: 1, to: LOCKER, pool_id: '0', duration_ms: '0', bps: 10000 }]), /plain wallet/);
    await assert.rejects(tryInit([{ kind: 2, to: LOCKER, pool_id: '2', duration_ms: String(DAY), bps: 10000 }]), /rewards in this token/);
  });

  await t.test('everyone leaves the pool in the last minute of a payout: runs go on, they never wait for a new staker', async () => {
    // A pool of its own: one minute of rewards, a staker for some seconds, then nobody (the payout's end keeps moving).
    await raw(owner, [await lockOp(owner, 'create_pool', { admin: OWNER, stake_token: TOKEN, reward_token: TOKEN, title: 'left alone' })]);
    const id = '3';
    const key = await chain.newAccount({ koin: '0', token: '0' });
    key.provider = provider;
    const ONLY = key.getAddress();
    await setupSplitter({
      provider, nodeUrl, signer: key, payerSigner: owner, bytecode, network: 'test',
      form: { name: 'only staking', token: TOKEN, parts: [{ kind: 'stake', to: LOCKER, poolId: id, days: '1', percent: '100' }] },
    });
    await raw(owner, [await tokenOp(owner, 'set_tax_exempt', { address: ONLY, enabled: true })]);
    const stake = String(100n * E8);
    await raw(trader, [await tokenOp(trader, 'approve', { owner: TRADER, spender: LOCKER, value: stake }), await lockOp(trader, 'stake', { id, staker: TRADER, amount: stake })]);
    await raw(owner, [await tokenOp(owner, 'approve', { owner: OWNER, spender: LOCKER, value: String(60n * E8) }), await lockOp(owner, 'fund_pool', { id, amount: String(60n * E8), duration_ms: '60000' })]);
    await chain.advanceBlocks(1);
    await raw(trader, [await lockOp(trader, 'unstake', { id, staker: TRADER, amount: stake })]);
    await raw(owner, [await lockOp(owner, 'set_pool_admin', { id, admin: ONLY })]);
    await chain.skipTime(DAY);
    const before = await readPool(provider, LOCKER, 3n);
    const left = before.periodEndMs - await headMs();
    assert.ok(before.totalStaked === 0n && left > 0n && left < 60_000n, `a day later its last minute is still left (${left} ms)`);
    const pay = async (value) => raw(owner, [await tokenOp(owner, 'transfer', { from: OWNER, to: ONLY, value: String(value) })]);
    const run = async () => raw(stranger, [await op(ONLY, TAX_SPLITTER_ABI, stranger, 'run', {})]);
    await pay(1n);
    await assert.rejects(run(), /too small to go on at its rate/);
    assert.equal(await balance(ONLY), 1n, 'too little for a minute at the pool\'s rate: it waits');
    await pay(600n * E8 - 1n);
    await run();
    const pool = await readPool(provider, LOCKER, 3n);
    assert.equal(await balance(ONLY), 0n);
    assert.equal(pool.rewardsFunded, 660n * E8);
    assert.ok(pool.rate >= before.rate && pool.rate * 100n <= before.rate * 101n, `the same rate, no burst (${before.rate} -> ${pool.rate})`);
    assert.ok(pool.periodEndMs - await headMs() > 9n * 60_000n, 'about ten minutes more');
  });

  await t.test('the page in a real browser: set up a splitter (paid by the main wallet), then open one and run it', async () => {
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/`;
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const pageKey = await chain.newAccount({ koin: '0', token: '0' });
    pageKey.provider = provider;
    const PAGE_SPLITTER = pageKey.getAddress();
    const keys = { [PAGE_SPLITTER]: pageKey, [OWNER]: owner };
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
        getAccounts: async () => [{ name: 'Main', address: '${OWNER}' }, { name: 'New', address: '${PAGE_SPLITTER}' }],
        getSigner: (address) => ({ getAddress: () => address, signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)) }),
      };`,
    }));
    const statusIs = (id, re, timeout = 120_000) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout })
      .catch(async (e) => { throw new Error(`${id} says "${await page.textContent(`#${id}`)}" (${e.message}); page errors: ${errors.join(' | ')}`); });

    await page.goto(`${base}token-launch/?steps=all&rpc=${encodeURIComponent(nodeUrl)}&token=${TOKEN}`);
    assert.equal(await page.inputValue('#split-token'), TOKEN, 'the token from the link is filled in');
    const rows = page.locator('#split-parts .split-part');
    assert.equal(await rows.count(), 2);
    await page.fill('#split-name', 'Page split');
    await rows.nth(0).locator('select').selectOption('send');
    await rows.nth(0).locator('input[aria-label="Address"]').fill(FUN);
    await rows.nth(0).locator('input[aria-label="Share in %"]').fill('60');
    await rows.nth(1).locator('select').selectOption('burn');
    await rows.nth(1).locator('input[aria-label="Share in %"]').fill('40');
    assert.match(await page.textContent('#split-total'), /Total: 100% ✓/);
    await page.click('#split-connect');
    await page.waitForFunction(() => document.querySelectorAll('#split-account option').length >= 3);
    assert.equal(await page.inputValue('#split-payer'), OWNER, 'the main wallet pays the Mana');
    await page.selectOption('#split-account', PAGE_SPLITTER);
    await page.click('#split-check');
    await statusIs('split-status', /Checked/, 10_000);
    assert.match(await page.textContent('#split-review'), /60%: sent to .*40%: burned/s);
    await page.click('#split-setup');
    await statusIs('split-status', /Set up at/);
    assert.equal(await chain.balanceOf(chain.koin, PAGE_SPLITTER), 0n, 'no KOIN on the new splitter');
    const made = await readSplitter({ provider, nodeUrl }, PAGE_SPLITTER);
    assert.equal(made.proven, true);
    assert.deepEqual(made.info.parts.map((p) => [p.kind, p.bps]), [['send', 6000], ['burn', 4000]]);

    // Open the test's splitter (10 tokens waiting) and run it from the page.
    await page.fill('#split-address', SPLITTER);
    await page.click('#split-read');
    await page.waitForFunction(() => /Waiting to be split: 10 SPLIT/.test(document.getElementById('split-report')?.textContent ?? ''), null, { timeout: 30_000 });
    assert.equal(await page.isVisible('#split-run'), true);
    const funBefore = await balance(FUN);
    await page.click('#split-run');
    await statusIs('split-run-status', /Done: the tax was shared out/);
    assert.equal(await balance(SPLITTER), 0n);
    assert.equal(await balance(FUN) - funBefore, 3n * E8);
    assert.deepEqual(errors, []);
  });
});
