// A full launch rehearsal on a real local chain in Docker, in the order it would happen on mainnet, for a token with
// the Ember plan (100M supply, 2% buy and sell tax, a quarter of the tax burned by the token, the rest split by a tax
// splitter: 55% into a staking pool, 45% to a wallet). Every step goes through the same library code the pages use,
// and the disk, network and compute each step uses is written to test-results/ember-rehearsal.json, so the Mana
// each signature needs on mainnet can be worked out at the day's prices. Never touches mainnet. Not part of
// "npm test":
//   npm run test:ember-rehearsal   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LAUNCH_TOKEN_ABI } from '../src/abi.js';
import { launchToken, sendOwnerAction } from '../src/launch.js';
import { TEMPLATE_SHA256 } from '../src/settings.js';
import { readSplitter, runSplitter, setupSplitter, splitterTodo } from '../src/splitter.js';
import { TEMPLATE, buildAction, depositStyle, readPool, readToken, sendAction, setupTokenLock, tokenHasApprove } from '../../token-lock/src/lock.js';
import { auditToken } from '../../airdrop/src/audit.js';
import { parseRecipients, toBatches } from '../../airdrop/src/plan.js';
import { measureBatch, sendAirdrop } from '../../airdrop/src/send.js';

const PROJECT = 'koinos-tools-ember-rehearsal-test';
const RPC_PORT = 8790;
const SPLIT_WASM = new URL('../splitter-contract/build/tax-splitter.wasm', import.meta.url);
const TOKEN_WASM = new URL('../contract/build/launch-token.wasm', import.meta.url);
const LOCK_WASM = new URL('../../token-lock/contract/build/token-lock.wasm', import.meta.url);
const SITE_FILE = (p) => JSON.parse(readFileSync(new URL(`../../../site/${p}`, import.meta.url), 'utf8'));
const REPORT = fileURLToPath(new URL('../../../test-results/ember-rehearsal.json', import.meta.url));
const E8 = 10n ** 8n;
const M = 1_000_000n * E8; // one million tokens, in base units
const DAY = 86_400_000;
const HOUR = 3_600_000;

// The stand-in pool: A Few Pools' pool contract, used with its owner's permission (2026-12-05) as a test fixture only,
// downloaded at a pinned commit and checked against its fingerprint, the same way token-launch.e2e.js does. On
// mainnet the first liquidity goes into a KoinDX pair; the token treats both the same (a marked pool).
const AFP_COMMIT = '2b9d1c6e88803aaf8133d4fa6c0a4e91c883412e';
const AFP_FILES = {
  wasm: { path: 'contracts/pool/build/release/pool.wasm', sha256: '5ed4148ee5969bc1c0ecf4b1d7c2a99c09329a248e8798182e94ee815f7a0460' },
  abi: { path: 'contracts/pool/build/pool-abi.json', sha256: '2c0a24c1ad6c26ba278900611ede842c675e614c38c4952e04cebbd113e726f7' },
};
const CACHE = fileURLToPath(new URL('../e2e-cache/', import.meta.url));
async function pinnedDownload({ path, sha256 }) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${sha256}-${path.split('/').pop()}`);
  if (!existsSync(file)) {
    const res = await fetch(`https://raw.githubusercontent.com/bawcejawn/A-Few-Pools/${AFP_COMMIT}/${path}`);
    if (!res.ok) throw new Error(`could not download ${path}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) {
    rmSync(file, { force: true });
    throw new Error(`${path} does not match its pinned fingerprint (got ${got})`);
  }
  return bytes;
}

test('Ember launch rehearsal on a local chain', { timeout: 45 * 60_000 }, async (t) => {
  for (const f of [SPLIT_WASM, TOKEN_WASM, LOCK_WASM]) assert.ok(existsSync(f), `build first: npm run test:ember-rehearsal builds ${f.pathname}`);
  const runDir = mkdtempSync(join(tmpdir(), 'ember-rehearsal-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -200 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  // The pair's other side: the local chain's test token stands in for KOIN (the local KOIN contract has no approve).
  const BASE = info.testToken.address;

  // Every transaction any step sends into a block is counted against that step (all of them go through this provider).
  const steps = [];
  let current = null;
  const send = provider.sendTransaction.bind(provider);
  provider.sendTransaction = async (...args) => {
    const r = await send(...args);
    const rec = r?.receipt;
    // Dry runs (broadcast false, how the pages estimate Mana) are not counted: only what goes into a block.
    if (current && rec && args[1] !== false) {
      current.transactions += 1;
      current.payers.add(rec.payer);
      current.rc += BigInt(rec.rc_used ?? 0);
      current.disk += BigInt(rec.disk_storage_used ?? 0);
      current.network += BigInt(rec.network_bandwidth_used ?? 0);
      current.compute += BigInt(rec.compute_bandwidth_used ?? 0);
    }
    return r;
  };
  const step = async (name, who, fn) => t.test(name, async () => {
    current = { name, who, transactions: 0, payers: new Set(), rc: 0n, disk: 0n, network: 0n, compute: 0n };
    try {
      await fn();
    } finally {
      const mana = {};
      for (const [k, a] of [['main', MAIN], ['token', TOKEN]]) mana[k] = { koin: String(await balance(a, KOIN)), mana: String(await provider.getAccountRc(a)) };
      steps.push({ ...current, payers: [...current.payers], after: mana });
      current = null;
    }
  });

  // The accounts. "main" stands in for the wallet that owns Ember and holds the 500 KOIN; "tokenAcct", "lockAcct"
  // and "splitAcct" are the three NEW Kondor accounts the contracts live on (only the token's account holds KOIN,
  // and only for its own Mana: it pays the lock's and the splitter's set-ups too, then sends its KOIN back).
  const main = await chain.newAccount({ koin: '500', token: '300' });
  const tokenAcct = await chain.newAccount({ koin: '0', token: '0' });
  const lockAcct = await chain.newAccount({ koin: '0', token: '0' });
  const splitAcct = await chain.newAccount({ koin: '0', token: '0' });
  const poolKey = await chain.newAccount({ koin: '0', token: '0' });
  const buyer = await chain.newAccount({ koin: '100', token: '100' });
  const staker = await chain.newAccount({ koin: '10', token: '0' });
  const stranger = await chain.newAccount({ koin: '10', token: '0' });
  for (const s of [main, tokenAcct, lockAcct, splitAcct, poolKey, buyer, staker, stranger]) s.provider = provider;
  const MAIN = main.getAddress();
  const TOKEN = tokenAcct.getAddress();
  const LOCKER = lockAcct.getAddress();
  const SPLITTER = splitAcct.getAddress();
  const POOL = poolKey.getAddress();

  const fns = (id, abi, signer) => new Contract({ id, abi, provider, signer }).functions;
  const balance = async (who, token = TOKEN) => BigInt((await fns(token, utils.tokenAbi).balanceOf({ owner: who })).result?.value ?? '0');
  const supply = async () => BigInt((await fns(TOKEN, LAUNCH_TOKEN_ABI).total_supply()).result?.value ?? '0');
  const headMs = async () => Number((await provider.getHeadInfo()).head_block_time);
  const raw = async (signer, calls) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const [id, abi, name, args] of calls) await tx.pushOperation((await fns(id, abi, signer)[name](args, { onlyOperation: true })).operation);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const owner = (action, params) => sendOwnerAction({ provider, nodeUrl, signer: main, token: TOKEN, action, params, network: 'test' });
  let embr;
  const lockAct = async (signer, kind, params, ctx = {}) => {
    const token = params.token ?? ctx.pool?.[{ stake: 'stakeToken', fund_pool: 'rewardToken', fund_bonus: 'bonusToken' }[kind]];
    const style = token ? await depositStyle(TEMPLATE, token, (x) => tokenHasApprove(provider, x)) : undefined;
    const tokenInfo = token === KOIN ? await readToken(provider, KOIN) : embr;
    const built = await buildAction(kind, params, { locker: LOCKER, wallet: signer.getAddress(), nowMs: await headMs(), token: tokenInfo, depositStyle: style, ...ctx });
    return sendAction({ provider, nodeUrl, signer, locker: LOCKER, built, network: 'test' });
  };

  await step('1. the main wallet sends KOIN to the token\'s new account, for its Mana', 'main wallet (Pocket Signer)', async () => {
    await raw(main, [[KOIN, utils.tokenAbi, 'transfer', { from: MAIN, to: TOKEN, value: String(250n * E8) }]]);
    assert.equal(await balance(TOKEN, KOIN), 250n * E8);
  });

  await step('2. launch EMBR: 100M, 2% buy and sell tax, a quarter of the tax burned, code locked', 'token account (Kondor)', async () => {
    await launchToken({
      provider, nodeUrl, signer: tokenAcct, bytecode: readFileSync(TOKEN_WASM), network: 'test',
      form: {
        name: 'Ember', symbol: 'EMBR', decimals: '8', supply: '100000000', owner: MAIN, buyTax: '2', sellTax: '2', taxTo: MAIN, taxBurnPercent: '25', burnTax: false, lockCode: true,
        website: 'https://koinos-tools.pages.dev/', description: 'A test token made by Claude to try every Koinos Tools tool live.',
      },
    });
    embr = await readToken(provider, TOKEN);
    assert.equal(embr.symbol, 'EMBR');
    assert.equal(await balance(MAIN), 100n * M);
  });

  await step('3. set up the token lock, paid by the token\'s account (no KOIN on the lock)', 'lock account + token account (Kondor, 2 pop-ups)', async () => {
    const lock = await setupTokenLock({ provider, nodeUrl, signer: lockAcct, payerSigner: tokenAcct, bytecode: readFileSync(LOCK_WASM), name: 'Ember locks', network: 'test' });
    assert.equal(lock.read.proven, true);
    assert.equal(await balance(LOCKER, KOIN), 0n);
  });

  let pool;
  await step('4. start the staking pool: stake EMBR, earn EMBR, plus a KOIN bonus', 'main wallet (Pocket Signer)', async () => {
    await lockAct(main, 'create_pool', { stakeToken: TOKEN, rewardToken: TOKEN, title: 'Ember staking', bonusToken: KOIN });
    pool = await readPool(provider, LOCKER, 1n);
    assert.equal(pool.admin, MAIN);
    assert.equal(pool.bonusToken, KOIN);
  });

  await step('5. fund the pool: 20M EMBR paid out over 180 days', 'main wallet (Pocket Signer)', async () => {
    await lockAct(main, 'fund_pool', { amount: '20000000', days: '180' }, { pool });
    pool = await readPool(provider, LOCKER, 1n);
    assert.equal(pool.rewardsFunded, 20n * M);
  });

  await step('6. fund the KOIN bonus: 50 KOIN paid out over 60 days', 'main wallet (Pocket Signer)', async () => {
    await lockAct(main, 'fund_bonus', { amount: '50', days: '60' }, { pool });
    pool = await readPool(provider, LOCKER, 1n);
  });

  await step('7. lock the 10M reserve for 12 months', 'main wallet (Pocket Signer)', async () => {
    const end = new Date((await headMs()) + 366 * DAY).toISOString();
    await lockAct(main, 'create_lock', { token: TOKEN, amount: '10000000', beneficiary: MAIN, mode: 'once', end, title: 'Ember reserve' });
    assert.equal(await balance(LOCKER), 30n * M);
  });

  let setup;
  await step('8. set up the tax splitter (55% to the staking pool over 30 days, 45% to the main wallet), paid by the token\'s account', 'splitter account + token account (Kondor, 2 pop-ups)', async () => {
    setup = await setupSplitter({
      provider, nodeUrl, signer: splitAcct, payerSigner: tokenAcct, bytecode: readFileSync(SPLIT_WASM), network: 'test',
      form: { name: 'Ember tax', token: TOKEN, parts: [{ kind: 'stake', to: LOCKER, poolId: '1', days: '30', percent: '55' }, { kind: 'send', to: MAIN, percent: '45' }] },
    });
    assert.equal(setup.read.proven, true);
    assert.equal(await balance(SPLITTER, KOIN), 0n);
  });

  await step('9. the token\'s account sends back the KOIN its Mana frees now (the rest as its Mana refills)', 'token account (Kondor)', async () => {
    const left = await balance(TOKEN, KOIN);
    assert.equal(left, 250n * E8, 'Mana is used, KOIN is not');
    // Koinos lets an account move only as much KOIN as it has Mana right now: what the set-ups used comes back over 5 days.
    await assert.rejects(raw(tokenAcct, [[KOIN, utils.tokenAbi, 'transfer', { from: TOKEN, to: MAIN, value: String(left) }]]), /insufficient mana/);
    const free = BigInt(await provider.getAccountRc(TOKEN)) - E8; // 1 KOIN of Mana kept for this transfer itself
    await raw(tokenAcct, [[KOIN, utils.tokenAbi, 'transfer', { from: TOKEN, to: MAIN, value: String(free) }]]);
    current.note = `${Number(free) / 1e8} of 250 KOIN back now; the rest after the Mana refills`;
  });

  await step('10. point the tax at the splitter', 'main wallet (Pocket Signer)', async () => {
    await owner('set_tax_to', { address: SPLITTER });
  });

  await step('11. hand the staking pool to the splitter (after the rewards and the bonus are in)', 'main wallet (Pocket Signer)', async () => {
    await lockAct(main, 'set_pool_admin', { admin: SPLITTER }, { pool });
    const { todo, tips } = await splitterTodo({ provider, nodeUrl }, SPLITTER, setup.read.info, await headMs());
    assert.deepEqual(todo, []);
    t.diagnostic(`tips: ${tips.join(' | ')}`);
  });

  // The pool contract is a stand-in for KoinDX's pair; uploading it is not one of Ember's signatures.
  const afpWasm = await pinnedDownload(AFP_FILES.wasm);
  const afpAbi = JSON.parse((await pinnedDownload(AFP_FILES.abi)).toString('utf8'));
  const afp = new Contract({ id: POOL, abi: afpAbi, provider, signer: poolKey, bytecode: afpWasm });
  await chain.send([(await afp.deploy({ abi: JSON.stringify(afpAbi), onlyOperation: true })).operation], [poolKey, chain.genesis]);
  await chain.send([(await afp.functions.initialize({ owner: MAIN }, { onlyOperation: true })).operation], [poolKey, chain.genesis]);
  await raw(main, [[POOL, afpAbi, 'create_pool', { token_a: TOKEN, token_b: BASE, fee_bps: 30 }]]);

  await step('12. add the first liquidity: 40M EMBR and 300 KOIN, tax-free (the owner is exempt)', 'main wallet (on the pool\'s own site)', async () => {
    await raw(main, [
      [TOKEN, LAUNCH_TOKEN_ABI, 'approve', { owner: MAIN, spender: POOL, value: String(40n * M) }],
      [BASE, utils.tokenAbi, 'approve', { owner: MAIN, spender: POOL, value: String(300n * E8) }],
      [POOL, afpAbi, 'add_liquidity', { from: MAIN, token_a: TOKEN, token_b: BASE, amount_a: String(40n * M), amount_b: String(300n * E8), min_shares: '1' }],
    ]);
    assert.equal(await balance(POOL), 40n * M);
  });

  await step('13. mark the pool, so buys and sells pay the tax', 'main wallet (Pocket Signer)', async () => {
    const r = await owner('set_pool', { address: POOL, enabled: true });
    assert.deepEqual(r.info.pools, [POOL]);
  });

  await step('14. airdrop: 100 wallets, 10,000 EMBR each, through the airdrop tool (its safety check passes for EMBR)', 'main wallet (Pocket Signer)', async () => {
    const files = { tokenList: SITE_FILE('token-list/mainnet.json'), sourceIndex: SITE_FILE('source-verification/records/index.json') };
    const audit = await auditToken({ url: nodeUrl, token: TOKEN, files, network: 'test' });
    t.diagnostic(`airdrop safety check: pass=${audit.pass} by=${audit.checkedBy} ${audit.checks.filter((c) => c.status !== 'pass').map((c) => `${c.id}: ${c.title}`).join(' | ')}`);
    assert.equal(audit.pass, true, 'a Koinos Tools launch token passes the airdrop safety check');
    const list = Array.from({ length: 100 }, () => new Signer({ privateKey: randomBytes(32) }).getAddress()).join('\n');
    const { rows } = await parseRecipients(list, { decimals: 8, sameAmount: '10000' });
    const m = await measureBatch({ provider, signer: main, network: 'test', token: TOKEN, sender: MAIN, batch: rows.slice(0, 20) });
    const batches = toBatches(rows, 40);
    const progress = await sendAirdrop({ provider, signer: main, network: 'test', token: TOKEN, sender: MAIN, batches, codeSha256: audit.codeSha256, readUrl: nodeUrl, rcPerTransfer: m.rcPerTransfer });
    assert.ok(progress.every((p) => p?.status === 'confirmed'), JSON.stringify(progress));
    assert.equal(await balance(rows[99].address), 10_000n * E8);
    current.note = `${batches.length} transactions of up to 40 transfers`;
  });

  await step('15. (anyone) a buy through the pool pays 2%; a quarter of it is burned, the rest waits in the splitter', 'a buyer', async () => {
    const supplyBefore = await supply();
    const B = buyer.getAddress();
    await raw(buyer, [
      [BASE, utils.tokenAbi, 'approve', { owner: B, spender: POOL, value: String(10n * E8) }],
      [POOL, afpAbi, 'swap', { from: B, token_in: BASE, token_out: TOKEN, amount_in: String(10n * E8), min_out: '1', receiver: B }],
    ]);
    const tax = await balance(SPLITTER);
    assert.ok(tax > 0n);
    assert.equal((supplyBefore - await supply()) * 3n, tax, 'burned = a third of what the splitter got (25% vs 75%)');
  });

  await step('16. (anyone) someone stakes, an hour later anyone runs the splitter: 55% into the pool, 45% to the main wallet', 'anyone (a stranger)', async () => {
    const S = staker.getAddress();
    await raw(buyer, [[TOKEN, LAUNCH_TOKEN_ABI, 'transfer', { from: buyer.getAddress(), to: S, value: String(1000n * E8) }]]);
    pool = await readPool(provider, LOCKER, 1n);
    await lockAct(staker, 'stake', { amount: '1000' }, { pool });
    await chain.skipTime(HOUR + 60_000);
    const tax = await balance(SPLITTER);
    const mainBefore = await balance(MAIN);
    const fundedBefore = (await readPool(provider, LOCKER, 1n)).rewardsFunded;
    await runSplitter({ provider, nodeUrl, signer: stranger, splitter: SPLITTER, network: 'test', nowMs: await headMs() });
    assert.equal(await balance(SPLITTER), 0n);
    const toPool = (await readPool(provider, LOCKER, 1n)).rewardsFunded - fundedBefore;
    assert.equal(toPool + (await balance(MAIN) - mainBefore), tax);
    assert.equal(toPool, (tax * 5500n) / 10000n);
    const after = await readPool(provider, LOCKER, 1n);
    assert.ok(after.periodEndMs >= pool.periodEndMs, 'the 180-day payout is never shortened by a run');
    const read = await readSplitter({ provider, nodeUrl }, SPLITTER);
    assert.equal(read.info.runs, 1n);
  });

  await t.test('the report: what each step used', () => {
    const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);
    mkdirSync(fileURLToPath(new URL('../../../test-results/', import.meta.url)), { recursive: true });
    writeFileSync(REPORT, `${JSON.stringify({ template: TEMPLATE_SHA256, steps }, big, 2)}\n`);
    for (const s of steps) t.diagnostic(`${s.name} | tx ${s.transactions} | disk ${s.disk} net ${s.network} compute ${s.compute}`);
    assert.equal(steps.length, 16);
  });
});
