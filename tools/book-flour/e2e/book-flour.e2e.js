// FLOUR, the picture book's taxed reward token, on a real local chain in Docker, next to a real BUN (the reward
// token) and A Few Pools' published pool contract (downloaded at a pinned commit, see below): set up through the same
// code the set-up page uses, claims, the owner's tax-free first liquidity, 2% taxes on buys and sells, runs that add
// the tax to the FLOUR/BUN pool with the shares locked in the token, every owner rule, attacks on the token's coins
// and its pool shares, and a random stress run that checks the books after every step. Never touches mainnet.
// Not part of "npm test". Run it with:   npm run test:book-flour   (needs Docker)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Serializer, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { makeRng, stressSeed } from '../../local-chain/src/fuzz.js';
import { buildClaim, readRewardToken, setupRewardToken } from '../../book-rewards/src/rewards.js';
import { buildSponsoredClaim, setupSponsor } from '../../book-sponsor/src/sponsor.js';
import {
  BOOK_FLOUR, FLOUR_TOKEN_ABI, TEMPLATE, TEMPLATE_SHA256, buildFlourSetupOperations, buildOwnerCall, buildRun, checkFlourSettings, readFlour, setupFlour, taxOf,
} from '../src/flour.js';

const PROJECT = 'koinos-tools-book-flour-test';
const RPC_PORT = 8600;
const WASM = new URL('../contract/build/flour-token.wasm', import.meta.url);
const BUN_WASM = new URL('../../book-rewards/contract/build/reward-token.wasm', import.meta.url);
const SPONSOR_WASM = new URL('../../book-sponsor/contract/build/book-sponsor.wasm', import.meta.url);
const PROXY = new URL('../../book-rewards/contract/build/test-contracts/proxy.wasm', import.meta.url);
const E8 = 10n ** 8n;

// A Few Pools' pool contract, used with its owner's permission (2026-12-05) as a test fixture only, the same way
// tools/token-launch/e2e does: DOWNLOADED while the test runs, at a pinned commit, checked against a SHA-256
// fingerprint, kept in a git-ignored cache, never copied into this repo (it stays all rights reserved).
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

test('FLOUR taxed reward token on a local chain', { timeout: 40 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:book-flour-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the published template', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    assert.equal(createHash('sha256').update(bytecode).digest('hex'), want);
    assert.equal(want, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'book-flour-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;

  const fresh = async (koin = '200') => {
    const s = await chain.newAccount({ koin, token: '0' });
    s.provider = provider;
    return s;
  };
  // With more than one signer: the last one pays (the local chain kit signs with each).
  const raw = async (signer, ops, signers = [signer]) => {
    if (signers.length > 1) return chain.send(ops, signers);
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000', payer: signer.getAddress() } });
    for (const o of ops) await tx.pushOperation(o);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
    return receipt;
  };
  const upload = (address, code, flags = true) => ({
    upload_contract: {
      contract_id: address, bytecode: utils.encodeBase64url(code), abi: '',
      authorizes_call_contract: flags, authorizes_transaction_application: flags, authorizes_upload_contract: flags,
    },
  });

  // Accounts.
  const bunKey = await fresh('500');
  const BUN = bunKey.getAddress();
  const flourKey = await fresh('500');
  const FLOUR = flourKey.getAddress();
  const owner = await fresh('1000');
  const OWNER = owner.getAddress();
  const poolOwner = await fresh('100');
  const buyers = await Promise.all([fresh(), fresh(), fresh()]);
  const [ALICE, BOB, CAROL] = buyers.map((s) => s.getAddress());
  const attacker = await fresh();
  const ATTACKER = attacker.getAddress();

  const fns = (address, abi, signer) => new Contract({ id: address, abi, provider, signer }).functions;
  const flour = (signer) => fns(FLOUR, FLOUR_TOKEN_ABI, signer);
  const tokenAbi = utils.tokenAbi;
  const bal = async (token, who) => BigInt((await fns(token, tokenAbi).balanceOf({ owner: who })).result?.value ?? '0');
  const supply = async (token) => BigInt((await new Contract({ id: token, abi: FLOUR_TOKEN_ABI, provider }).functions.total_supply({})).result?.value ?? '0');
  const op = async (contract, abi, name, args) => (await fns(contract, abi)[name](args, { onlyOperation: true })).operation;
  const tax = async () => (await readFlour({ provider, nodeUrl }, FLOUR)).tax;
  const holdersExtra = [];

  // BUN: the reward token, with big airdrops so the test has coins to trade.
  const TEST_BUN = { name: 'Bun Coin', symbol: 'BUN', decimals: 8, drops: [{ id: 'welcome', amount: 1000n * E8, needs_balance: 0n, max_claims: 0n }] };
  await t.test('BUN is set up (the reward token)', async () => {
    const r = await setupRewardToken({ provider, nodeUrl, signer: bunKey, bytecode: readFileSync(BUN_WASM), settings: TEST_BUN, network: 'test' });
    assert.equal(r.read.proven, true);
  });

  // A real A Few Pools pool contract.
  const afpWasm = await pinnedDownload(AFP_FILES.wasm);
  const afpAbi = JSON.parse((await pinnedDownload(AFP_FILES.abi)).toString('utf8'));
  const poolKey = new Signer({ privateKey: randomBytes(32), provider });
  const POOL = poolKey.getAddress();
  {
    const afp = new Contract({ id: POOL, abi: afpAbi, provider, signer: poolKey, bytecode: afpWasm });
    const { operation: up } = await afp.deploy({ abi: JSON.stringify(afpAbi), onlyOperation: true });
    await chain.send([up], [poolKey, chain.genesis]);
    const { operation: init } = await afp.functions.initialize({ owner: poolOwner.getAddress() }, { onlyOperation: true });
    await chain.send([init], [poolKey, chain.genesis]);
  }
  const pool = (signer) => fns(POOL, afpAbi, signer);
  const poolOp = async (name, args) => op(POOL, afpAbi, name, args);
  const poolState = async () => (await pool().get_pool({ token_a: FLOUR, token_b: BUN })).result;
  const flourSide = (p) => (p.token_a === FLOUR ? ['reserve_a', 'owner_fees_a'] : ['reserve_b', 'owner_fees_b']);
  const bunSide = (p) => (p.token_a === FLOUR ? ['reserve_b', 'owner_fees_b'] : ['reserve_a', 'owner_fees_a']);
  const sharesOf = async (who) => BigInt((await pool().get_shares({ token_a: FLOUR, token_b: BUN, account: who })).result?.value ?? '0');

  // FLOUR for the test: the book's rules (2%/2%), with big airdrops.
  const TEST_FLOUR = {
    ...BOOK_FLOUR,
    drops: [
      { id: 'welcome', amount: 1000n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'holders', amount: 50n * E8, needs_balance: 1n * E8, max_claims: 2n },
    ],
    owner: OWNER, pool: POOL, pair: BUN,
  };

  await t.test('settings are checked before anything is sent', async () => {
    assert.throws(() => checkFlourSettings({ ...TEST_FLOUR, buyTaxBps: 1001 }), /0 to 1000/);
    assert.throws(() => checkFlourSettings({ ...TEST_FLOUR, owner: 'x' }), /Owner/);
    assert.throws(() => checkFlourSettings({ ...TEST_FLOUR, pair: POOL }), /different/);
    assert.throws(() => checkFlourSettings({ ...TEST_FLOUR, owner: FLOUR }, { wallet: FLOUR }), /not be the new token account/);
    await assert.rejects(setupFlour({ provider, nodeUrl, signer: flourKey, bytecode, settings: TEST_FLOUR, network: 'mainnet' }), /not Koinos mainnet/);
    await assert.rejects(setupFlour({ provider, nodeUrl, signer: flourKey, bytecode, settings: { ...TEST_FLOUR, pair: ALICE }, network: 'test' }), /checked Koinos Tools reward token/);
    await assert.rejects(setupFlour({ provider, nodeUrl, signer: flourKey, bytecode, settings: TEST_FLOUR, network: 'mainnet' }), /not Koinos mainnet|pairs only with BUN/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(setupFlour({ provider, nodeUrl, signer: flourKey, bytecode: changed, settings: TEST_FLOUR, network: 'test' }), /not a build published/);
  });

  await t.test('the contract itself refuses bad set-ups', async () => {
    const [up, init] = await buildFlourSetupOperations({ wallet: FLOUR, bytecode, settings: TEST_FLOUR });
    const initWith = async (over) => op(FLOUR, FLOUR_TOKEN_ABI, 'initialize', {
      name: 'Flour', symbol: 'FLOUR', decimals: 8, drops: [{ id: 'welcome', amount: '100', needs_balance: '0', max_claims: '0', claims: '0' }],
      owner: OWNER, pool: POOL, pair: BUN, buy_tax_bps: 200, sell_tax_bps: 200, ...over,
    });
    await assert.rejects(raw(flourKey, [upload(FLOUR, bytecode, false), init]), /all three 'authorizes' options/);
    await assert.rejects(raw(flourKey, [up, await initWith({ buy_tax_bps: 1001 })]), /at most 10%/);
    await assert.rejects(raw(flourKey, [up, await initWith({ pool: ALICE })]), /pool: no contract/);
    await assert.rejects(raw(flourKey, [up, await initWith({ pair: ALICE })]), /pair: no contract/);
    await assert.rejects(raw(flourKey, [up, await initWith({ pair: POOL })]), /pair: BUN's address/);
    await assert.rejects(raw(flourKey, [up, await initWith({ owner: FLOUR })]), /owner: another wallet/);
    assert.equal((await readFlour({ provider, nodeUrl }, FLOUR)).exists, false, 'nothing was left behind');
  });

  await t.test('set up: one transaction uploads, seals and sets airdrops, owner, pool, pair and taxes', async () => {
    const steps = [];
    const r = await setupFlour({ provider, nodeUrl, signer: flourKey, bytecode, settings: TEST_FLOUR, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(r.read.proven, true);
    assert.equal(r.read.knownTemplate, TEMPLATE);
    assert.deepEqual([r.read.tax.buyTaxBps, r.read.tax.sellTaxBps, r.read.tax.maxTaxBps, r.read.tax.maxRunBps], [200, 200, 1000, 50]);
    assert.deepEqual(r.read.tax.marked, [POOL]);
    assert.equal(r.read.tax.owner, OWNER);
    t.diagnostic(`FLOUR set up used ${r.rcUsed} rc`);
    // The book and its Mana sponsor read FLOUR with the reward token's reader.
    const asReward = await readRewardToken({ provider, nodeUrl }, FLOUR);
    assert.equal(asReward.proven, true);
    assert.equal(asReward.sealed, true);
    assert.equal(asReward.knownTemplate, TEMPLATE);
    assert.equal(await supply(FLOUR), 0n);
    const again = await op(FLOUR, FLOUR_TOKEN_ABI, 'initialize', {
      name: 'Flour', symbol: 'FLOUR', decimals: 8, drops: [{ id: 'x', amount: '1', needs_balance: '0', max_claims: '0', claims: '0' }],
      owner: ATTACKER, pool: POOL, pair: BUN, buy_tax_bps: 0, sell_tax_bps: 0,
    });
    await assert.rejects(raw(flourKey, [again]), /already set up|not authorized|authority/i);
  });

  await t.test('claims: once per wallet, holders-only, capped; nobody can mint', async () => {
    for (const s of [owner, ...buyers]) {
      await raw(s, [await buildClaim({ token: FLOUR, account: s.getAddress(), drop: 'welcome' })]);
      await raw(s, [await buildClaim({ token: BUN, account: s.getAddress(), drop: 'welcome' })]);
    }
    assert.equal(await bal(FLOUR, ALICE), 1000n * E8);
    await assert.rejects(raw(buyers[0], [await buildClaim({ token: FLOUR, account: ALICE, drop: 'welcome' })]), /already claimed/);
    await assert.rejects(raw(attacker, [await buildClaim({ token: FLOUR, account: ATTACKER, drop: 'holders' })]), /only for wallets that already hold/);
    await raw(buyers[0], [await buildClaim({ token: FLOUR, account: ALICE, drop: 'holders' })]);
    await raw(buyers[1], [await buildClaim({ token: FLOUR, account: BOB, drop: 'holders' })]);
    await assert.rejects(raw(buyers[2], [await buildClaim({ token: FLOUR, account: CAROL, drop: 'holders' })]), /fully claimed/);
    await assert.rejects(raw(attacker, [await op(FLOUR, FLOUR_TOKEN_ABI, 'mint', { to: ATTACKER, value: '1' })]), /nobody can mint/);
    await assert.rejects(raw(attacker, [await buildClaim({ token: FLOUR, account: ALICE, drop: 'welcome' })]), /authorization failed|authority|authorized/i);
    assert.equal(await supply(FLOUR), 4000n * E8 + 100n * E8);
  });

  await t.test('the book\'s Mana sponsor pays a FLOUR claim for a new wallet with no KOIN', async () => {
    const sKey = await fresh('500');
    const SPONSOR = sKey.getAddress();
    const MIN_RC = 20_000_000n;
    const r = await setupSponsor({
      provider, nodeUrl, signer: sKey, bytecode: readFileSync(SPONSOR_WASM), network: 'test',
      settings: { koin: chain.koin.getId(), owner: OWNER, tokens: [BUN, FLOUR], min_rc: MIN_RC, max_rc: 3n * MIN_RC },
    });
    assert.equal(r.read.proven, true);
    const reader = new Signer({ privateKey: randomBytes(32), provider });
    const tx = await buildSponsoredClaim({ provider, sponsor: SPONSOR, token: FLOUR, account: reader.getAddress(), drop: 'welcome', rcLimit: MIN_RC, signer: reader });
    const receipt = await tx.send();
    assert.ok(!receipt?.reverted);
    await tx.wait('byBlock', 60_000);
    assert.equal(await bal(FLOUR, reader.getAddress()), 1000n * E8);
    t.diagnostic(`sponsored FLOUR claim used ${receipt.rc_used} rc`);
    holdersExtra.push(reader.getAddress());
  });

  await t.test('no pool yet: a run is refused in plain words', async () => {
    await assert.rejects(raw(attacker, [await buildRun({ token: FLOUR })]), /no tax is waiting/);
  });

  await t.test('the owner adds the first liquidity tax-free', async () => {
    await raw(poolOwner, [await poolOp('create_pool', { token_a: FLOUR, token_b: BUN, fee_bps: 30 })]);
    await raw(owner, [
      await op(FLOUR, FLOUR_TOKEN_ABI, 'approve', { owner: OWNER, spender: POOL, value: (800n * E8).toString() }),
      await op(BUN, tokenAbi, 'approve', { owner: OWNER, spender: POOL, value: (400n * E8).toString() }),
      await poolOp('add_liquidity', { from: OWNER, token_a: FLOUR, token_b: BUN, amount_a: (800n * E8).toString(), amount_b: (400n * E8).toString(), min_shares: '1' }),
    ]);
    assert.equal(await bal(FLOUR, POOL), 800n * E8);
    assert.equal(await bal(FLOUR, OWNER), 200n * E8, 'no tax for the owner');
    assert.equal((await tax()).waiting, 0n);
  });

  // The books that must hold after every step.
  const holders = [OWNER, ALICE, BOB, CAROL, ATTACKER, POOL, FLOUR, ...holdersExtra];
  const checkBooks = async (label) => {
    const t2 = await tax();
    assert.equal(await bal(FLOUR, FLOUR), t2.waiting, `${label}: the token's own FLOUR is exactly the waiting tax`);
    // Exact on this closed test chain; on mainnet anyone could send BUN to the token (harmless, stuck), so use >= there.
    assert.equal(await bal(BUN, FLOUR), t2.pairLeft, `${label}: the token's BUN is exactly what waits for the next run`);
    assert.equal(await sharesOf(FLOUR), t2.lpShares, `${label}: the pool shares the token holds`);
    const p = await poolState();
    const [fr, ff] = flourSide(p);
    const [br, bf] = bunSide(p);
    assert.equal(BigInt(p[fr]) + BigInt(p[ff] ?? '0'), await bal(FLOUR, POOL), `${label}: the pool's FLOUR books match its balance`);
    assert.equal(BigInt(p[br]) + BigInt(p[bf] ?? '0'), await bal(BUN, POOL), `${label}: the pool's BUN books match its balance`);
    let sum = 0n;
    for (const h of holders) sum += await bal(FLOUR, h);
    assert.equal(sum, await supply(FLOUR), `${label}: every FLOUR is accounted for`);
  };
  await checkBooks('after the first liquidity');

  const buy = async (s, bunIn) => raw(s, [
    await op(BUN, tokenAbi, 'approve', { owner: s.getAddress(), spender: POOL, value: bunIn.toString() }),
    await poolOp('swap', { from: s.getAddress(), token_in: BUN, token_out: FLOUR, amount_in: bunIn.toString(), min_out: '1', receiver: s.getAddress() }),
  ]);
  const sell = async (s, flourIn) => raw(s, [
    await op(FLOUR, FLOUR_TOKEN_ABI, 'approve', { owner: s.getAddress(), spender: POOL, value: flourIn.toString() }),
    await poolOp('swap', { from: s.getAddress(), token_in: FLOUR, token_out: BUN, amount_in: flourIn.toString(), min_out: '1', receiver: s.getAddress() }),
  ]);

  await t.test('a buy: the buyer gets 2% less, the 2% waits in the token', async () => {
    const before = await bal(FLOUR, ALICE);
    const poolBefore = await bal(FLOUR, POOL);
    await buy(buyers[0], 10n * E8);
    const out = poolBefore - await bal(FLOUR, POOL);
    const fee = taxOf(out, 200);
    assert.equal(await bal(FLOUR, ALICE) - before, out - fee);
    assert.equal((await tax()).waiting, fee);
    assert.equal((await tax()).flourTaxed, fee);
    await checkBooks('after a buy');
  });

  await t.test('a sell: the pool gets exactly the amount sold, the seller pays 2% on top', async () => {
    const before = await bal(FLOUR, BOB);
    const waiting = (await tax()).waiting;
    const poolBefore = await bal(FLOUR, POOL);
    await sell(buyers[1], 20n * E8);
    assert.equal(await bal(FLOUR, POOL) - poolBefore, 20n * E8);
    assert.equal(before - await bal(FLOUR, BOB), 20n * E8 + taxOf(20n * E8, 200));
    assert.equal((await tax()).waiting - waiting, taxOf(20n * E8, 200));
    await checkBooks('after a sell');
  });

  await t.test('selling everything fails in plain words; wallet to wallet is never taxed', async () => {
    const all = await bal(FLOUR, CAROL);
    await assert.rejects(sell(buyers[2], all), /keep \d+ more/);
    await raw(buyers[2], [await op(FLOUR, FLOUR_TOKEN_ABI, 'transfer', { from: CAROL, to: ATTACKER, value: (5n * E8).toString(), memo: '' })]);
    assert.equal(await bal(FLOUR, ATTACKER), 5n * E8);
    assert.equal(await bal(FLOUR, CAROL), all - 5n * E8);
    await assert.rejects(raw(buyers[2], [await op(FLOUR, FLOUR_TOKEN_ABI, 'transfer', { from: CAROL, to: FLOUR, value: '1', memo: '' })]), /could never move again/);
    await checkBooks('after wallet sends');
  });

  await t.test('a run (anyone): half the tax is swapped for BUN, both halves go into the pool, shares stay in the token', async () => {
    const before = await tax();
    const p0 = await poolState();
    await raw(attacker, [await buildRun({ token: FLOUR })]);
    const after = await tax();
    assert.equal(after.runs, 1n);
    assert.ok(after.lpShares > 0n, 'the token got pool shares');
    assert.ok(after.waiting < before.waiting / 10n, 'nearly all the waiting tax went in');
    assert.equal(after.flourSwapped, before.waiting / 2n);
    assert.ok(after.flourToLp > 0n && after.pairToLp > 0n);
    const p1 = await poolState();
    assert.ok(BigInt(p1.total_shares) > BigInt(p0.total_shares), 'the pool grew');
    t.diagnostic(`run: swapped ${after.flourSwapped}, BUN ${after.pairBought}, into the pool ${after.flourToLp} FLOUR + ${after.pairToLp} BUN, ${after.lpShares} shares; left ${after.waiting} FLOUR, ${after.pairLeft} BUN`);
    await checkBooks('after a run');
    // AB-026: the run's own BUN allowance for the pool is set back to 0, and FLOUR still reads as proven.
    const read = await readFlour({ provider, nodeUrl }, FLOUR);
    assert.equal(read.proven, true, read.reason);
    assert.deepEqual(read.allowances, { rows: [], complete: true });
  });

  await t.test('a run takes at most 0.5% of the pool\'s FLOUR at a time', async () => {
    // Lots of trades build up more tax than one run may use.
    for (let i = 0; i < 4; i++) {
      await sell(buyers[i % 2], 100n * E8);
      await buy(buyers[i % 2], 60n * E8);
    }
    const before = await tax();
    const p = await poolState();
    const cap = (BigInt(p[flourSide(p)[0]]) * 50n) / 10000n;
    assert.ok(before.waiting > cap, `waiting ${before.waiting} > cap ${cap}`);
    await raw(attacker, [await buildRun({ token: FLOUR })]);
    const after = await tax();
    assert.equal(after.flourSwapped - before.flourSwapped, cap / 2n);
    assert.ok(before.waiting - after.waiting <= cap);
    assert.ok(after.waiting >= before.waiting - cap);
    await checkBooks('after a capped run');
  });

  await t.test('one run per block: a sell, many runs and a buy back in one transaction is refused', async () => {
    await sell(buyers[0], 50n * E8);
    const runOp = await buildRun({ token: FLOUR });
    await assert.rejects(raw(attacker, [runOp, runOp]), /one run per block/);
    const before = await tax();
    await assert.rejects(raw(buyers[1], [
      await op(FLOUR, FLOUR_TOKEN_ABI, 'approve', { owner: BOB, spender: POOL, value: (100n * E8).toString() }),
      await poolOp('swap', { from: BOB, token_in: FLOUR, token_out: BUN, amount_in: (100n * E8).toString(), min_out: '1', receiver: BOB }),
      runOp, runOp, runOp,
    ]), /one run per block/);
    assert.equal((await tax()).runs, before.runs, 'nothing happened');
    await raw(attacker, [runOp]);
    assert.equal((await tax()).runs, before.runs + 1n);
    await checkBooks('after one run per block');
  });

  await t.test('nobody can take the token\'s FLOUR, BUN or pool shares', async () => {
    // Moving the token's own coins: by anyone, and by the token's own (sealed) key.
    // The token's own key can not even pay for a transaction (sealed): every try is refused before it runs.
    for (const [name, args] of [['transfer', { from: FLOUR, to: ATTACKER, value: '1', memo: '' }], ['approve', { owner: FLOUR, spender: ATTACKER, value: '1' }]]) {
      await assert.rejects(raw(flourKey, [await op(FLOUR, FLOUR_TOKEN_ABI, name, args)]), /has not authorized transaction/, name);
    }
    await assert.rejects(raw(flourKey, [await poolOp('remove_liquidity', { from: FLOUR, token_a: FLOUR, token_b: BUN, shares: '1', min_a: '0', min_b: '0' })]), /has not authorized transaction/);
    // Its key's signature added to someone else's transaction counts for nothing either.
    await assert.rejects(raw(attacker, [await poolOp('remove_liquidity', { from: FLOUR, token_a: FLOUR, token_b: BUN, shares: '1', min_a: '0', min_b: '0' })], [flourKey, attacker]), /not authorized/);
    await assert.rejects(raw(attacker, [await op(BUN, tokenAbi, 'transfer', { from: FLOUR, to: ATTACKER, value: '1' })], [flourKey, attacker]), /not authorized|authority/i);
    for (const s of [attacker]) {
      await assert.rejects(raw(s, [await op(FLOUR, FLOUR_TOKEN_ABI, 'transfer', { from: FLOUR, to: s.getAddress(), value: '1', memo: '' })]), /not authorized|insufficient|authority/i);
      await assert.rejects(raw(s, [await op(FLOUR, FLOUR_TOKEN_ABI, 'approve', { owner: FLOUR, spender: s.getAddress(), value: '1' })]), /can not be approved/);
      await assert.rejects(raw(s, [await op(FLOUR, FLOUR_TOKEN_ABI, 'burn', { from: FLOUR, value: '1' })]), /can not be burned/);
      await assert.rejects(raw(s, [await op(BUN, tokenAbi, 'approve', { owner: FLOUR, spender: s.getAddress(), value: '1' })]), /not authorized|authority/i);
      await assert.rejects(raw(s, [await op(BUN, tokenAbi, 'transfer', { from: FLOUR, to: s.getAddress(), value: '1' })]), /not authorized|authority|insufficient/i);
      // The pool shares: remove, exit, swap in the token's name.
      await assert.rejects(raw(s, [await poolOp('remove_liquidity', { from: FLOUR, token_a: FLOUR, token_b: BUN, shares: '1', min_a: '0', min_b: '0' })]), /not authorized/);
      await assert.rejects(raw(s, [await poolOp('swap', { from: FLOUR, token_in: FLOUR, token_out: BUN, amount_in: '1', min_out: '0', receiver: s.getAddress() })]), /not authorized/);
      await assert.rejects(raw(s, [await poolOp('add_liquidity', { from: FLOUR, token_a: FLOUR, token_b: BUN, amount_a: '1000', amount_b: '1000', min_shares: '0', shares_to: s.getAddress() })]), /not authorized/);
    }
    // Sending a pool trade's output to the token is refused (it could never move again).
    await assert.rejects(raw(buyers[0], [
      await op(BUN, tokenAbi, 'approve', { owner: ALICE, spender: POOL, value: E8.toString() }),
      await poolOp('swap', { from: ALICE, token_in: BUN, token_out: FLOUR, amount_in: E8.toString(), min_out: '1', receiver: FLOUR }),
    ]), /could never move again/);
    await checkBooks('after the attacks');
  });

  await t.test('owner rules: only the owner, from its own wallet; taxes only down; contracts only; hand over and give up', async () => {
    const send = async (s, action, args) => raw(s, [await buildOwnerCall({ token: FLOUR, action, args })]);
    await assert.rejects(send(attacker, 'set_taxes', { buyTaxBps: 0, sellTaxBps: 0 }), /only the owner/);
    await assert.rejects(send(attacker, 'mark_pool', { pool: POOL, marked: false }), /only the owner/);
    await assert.rejects(send(attacker, 'set_owner', { owner: ATTACKER }), /only the owner/);
    await assert.rejects(send(owner, 'set_taxes', { buyTaxBps: 300, sellTaxBps: 200 }), /only go down/);
    await assert.rejects(send(owner, 'mark_pool', { pool: ALICE, marked: true }), /only a contract/);
    await assert.rejects(send(owner, 'mark_pool', { pool: POOL, marked: true }), /already marked/);
    // Through another contract in a transaction the owner signed: refused.
    const proxyKey = await fresh('100');
    const PROXY_ID = proxyKey.getAddress();
    await raw(proxyKey, [upload(PROXY_ID, readFileSync(PROXY), false)]);
    const ser = new Serializer(FLOUR_TOKEN_ABI.koilib_types);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(FLOUR_TOKEN_ABI.methods.set_owner.entry_point);
    const body = Buffer.from(await ser.serialize({ owner: ATTACKER }, 'token.owner_args'));
    const viaProxy = { call_contract: { contract_id: PROXY_ID, entry_point: 1, args: utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(FLOUR)), head, body])) } };
    await assert.rejects(raw(owner, [viaProxy]), /owner's own wallet/);
    // AB-025: the owner's own signature does not let another contract move the owner's FLOUR either.
    const tHead = Buffer.alloc(4);
    tHead.writeUInt32BE(FLOUR_TOKEN_ABI.methods.transfer.entry_point);
    const tBody = Buffer.from(await ser.serialize({ from: owner.getAddress(), to: ATTACKER, value: '1' }, 'token.transfer_args'));
    const stealViaProxy = { call_contract: { contract_id: PROXY_ID, entry_point: 1, args: utils.encodeBase64url(Buffer.concat([Buffer.from(utils.decodeBase58(FLOUR)), tHead, tBody])) } };
    const ownerFlour = await bal(FLOUR, owner.getAddress());
    assert.ok(ownerFlour > 0n, 'the owner holds FLOUR for this check');
    await assert.rejects(raw(owner, [stealViaProxy]), /not authorized/);
    assert.equal(await bal(FLOUR, owner.getAddress()), ownerFlour);
    // Lowering works and taxes follow it.
    await send(owner, 'set_taxes', { buyTaxBps: 100, sellTaxBps: 150 });
    let tx = await tax();
    assert.deepEqual([tx.buyTaxBps, tx.sellTaxBps], [100, 150]);
    // Unmarked: trades with the pool are not taxed.
    await send(owner, 'mark_pool', { pool: POOL, marked: false });
    const w = (await tax()).waiting;
    await sell(buyers[0], E8);
    assert.equal((await tax()).waiting, w, 'no tax while unmarked');
    await send(owner, 'mark_pool', { pool: POOL, marked: true });
    // Hand over: the old owner pays tax now; the new one can lower; giving up ends every owner action.
    await send(owner, 'set_owner', { owner: CAROL });
    const w2 = (await tax()).waiting;
    await sell(owner, E8);
    assert.equal((await tax()).waiting - w2, taxOf(E8, 150), 'the old owner pays tax now');
    await assert.rejects(send(owner, 'set_taxes', { buyTaxBps: 0, sellTaxBps: 0 }), /only the owner/);
    await send(buyers[2], 'set_owner', { owner: '' });
    tx = await tax();
    assert.equal(tx.owner, '');
    await assert.rejects(send(buyers[2], 'set_taxes', { buyTaxBps: 0, sellTaxBps: 0 }), /nobody owns/);
    await checkBooks('after owner actions');
  });

  await t.test(`random stress run (stress seed ${stressSeed()})`, async () => {
    const rng = makeRng(stressSeed());
    const steps = Number(process.env.STRESS_STEPS ?? 40);
    const traders = [buyers[0], buyers[1], buyers[2], owner];
    for (let i = 0; i < steps; i++) {
      const s = rng.pick(traders);
      const who = s.getAddress();
      const pick = rng.int(0, 4);
      try {
        if (pick === 0) {
          const b = await bal(BUN, who);
          if (b > 0n) await buy(s, 1n + rng.big(0n, b / 4n));
        } else if (pick === 1) {
          const f = await bal(FLOUR, who);
          if (f > 10n) await sell(s, 1n + rng.big(0n, f / 4n));
        } else if (pick === 2) {
          await raw(attacker, [await buildRun({ token: FLOUR })]);
        } else if (pick === 3) {
          const f = await bal(FLOUR, who);
          if (f > 0n) await raw(s, [await op(FLOUR, FLOUR_TOKEN_ABI, 'transfer', { from: who, to: ATTACKER, value: (1n + rng.big(0n, f / 10n)).toString(), memo: '' })]);
        } else {
          const f = await bal(FLOUR, who);
          if (f > 0n) await raw(s, [await op(FLOUR, FLOUR_TOKEN_ABI, 'burn', { from: who, value: (1n + rng.big(0n, f / 50n)).toString() })]);
        }
      } catch (e) {
        // Allowed refusals only: a run with nothing (or too little) waiting, a sell that can't pay its tax.
        assert.match(e.message, /no tax is waiting|too little tax|keep \d+ more|too small for a run|one run per block/, `step ${i} (${pick}): ${e.message}`);
      }
      if (i % 5 === 4) await checkBooks(`stress step ${i}`);
    }
    await checkBooks('after the stress run');
    const end = await tax();
    t.diagnostic(`stress: ${end.runs} runs, ${end.flourTaxed} FLOUR taxed, ${end.flourToLp} FLOUR + ${end.pairToLp} BUN into the pool, ${end.lpShares} locked shares`);
  });
});
