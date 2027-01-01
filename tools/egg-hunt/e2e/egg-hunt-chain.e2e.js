// The egg hunt on a real local chain in Docker: a basket made and used through the same code the page uses (set up,
// eggs, refills, send-ins, finds, rule changes, withdraws, owner hand-over), every refusal the contract promises,
// end times, magic words, attacks (a relay, a fee token, a sender-tax token, a token that tries to grab another
// token), the seal, and a random stress run that checks the books after every step.
// Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:egg-hunt   (needs Docker and Playwright's Chromium; builds the contract first, then also runs the page test)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { createReader } from '../../kit/src/chain-read.js';
import { RELAY_ABI } from '../../escrow/e2e/contracts/relay/abi.js';
import { FEE_TOKEN_ABI } from '../../escrow/e2e/contracts/fee-token/abi.js';
import { SENDER_TAX_TOKEN_ABI } from '../../escrow/e2e/contracts/sender-tax-token/abi.js';
import { GRAB_TOKEN_ABI } from '../../escrow/e2e/contracts/grab-token/abi.js';
import { EGG_HUNT_ABI } from '../src/abi.js';
import { buildAttackContract } from './build-test-contracts.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fileURLToPath } from 'node:url';
import {
  TEMPLATE_SHA256, nextReward, previewRewards, readBasket, readEgg, readEggs, readFind, readTokenInfo, wordHash,
} from '../src/egg-hunt.js';
import {
  buildAddEggOperations, buildDeployOperations, buildFindOperations, buildFundOperations, buildRefillOperations,
  basketUploadKoin, buildSetEggOperations, buildUnfundOperations, buildWithdrawOperations, deployBasket, sendEggAction,
} from '../src/send.js';

const PROJECT = 'koinos-tools-egg-hunt-test';
const RPC_PORT = 8640;
const WASM = new URL('../contract/build/egg-hunt.wasm', import.meta.url);
const E8 = 100_000_000n;
const DAY = 86_400_000;

// A seeded random number generator, so a failing stress run can be replayed (EGG_SEED=...).
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('egg hunt on a local chain', { timeout: 40 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:egg-hunt-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the tool accepts', () => {
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim());
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'egg-hunt-test-'));
  // started 3 days in the past, so the end-time test can move the clock forward
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, timeOffsetMs: -3 * DAY, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const reader = createReader({ network: 'local', nodes: [chain.rpcUrl] });
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;

  const basketKey = await chain.newAccount({ koin: '500', token: '0' });
  const K = basketKey.getAddress();
  const owner = await chain.newAccount({ koin: '1000', token: '100000' });
  const O = owner.getAddress();
  const finders = [];
  for (let i = 0; i < 12; i += 1) finders.push(await chain.newAccount({ koin: '100', token: '0' }));
  const [alice, bob, carol, dave] = finders;
  const A = alice.getAddress();
  const B = bob.getAddress();
  for (const s of [basketKey, owner, ...finders]) s.provider = provider;

  const basketC = new Contract({ id: K, abi: EGG_HUNT_ABI, provider });
  const op = async (fn, args = {}, at = K) => (await new Contract({ id: at, abi: EGG_HUNT_ABI }).functions[fn](args, { onlyOperation: true })).operation;
  const tokenC = (id, abi = utils.tokenAbi) => new Contract({ id, abi, provider });
  const balance = async (token, who, abi) => {
    const f = tokenC(token, abi).functions;
    return BigInt((await (f.balanceOf ?? f.balance_of)({ owner: who })).result?.value ?? '0');
  };
  const transferOp = async (token, from, to, value, abi = utils.tokenAbi) => (await tokenC(token, abi).functions.transfer({ from, to, value: String(value) }, { onlyOperation: true })).operation;
  // Sends raw operations (for what the tool itself would never build). Resolves with 'ok' or the revert text.
  const raw = async (signer, ops, { payer, also = [] } = {}) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000', ...(payer ? { payer } : {}) } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      await tx.prepare();
      await signer.signTransaction(tx.transaction);
      for (const s of also) await s.signTransaction(tx.transaction);
      const r = await provider.sendTransaction(tx.transaction);
      if (r?.receipt?.reverted) return `reverted: ${(r.receipt.logs ?? []).join('; ')}`;
      await provider.wait(tx.transaction.id, 'byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const act = (signer, action, args = {}, basket = K) => sendEggAction({ provider, reader, signer, basket, network: 'test', action, args });
  const fixedForm = (over = {}) => ({ token: TKN, title: 'Bakery egg', clue: 'Where bread rises', page: '/mana-calculator/', mode: 'fixed', amount: '2', maxFinds: '', endsAt: '', ...over });
  const now = async () => Number((await provider.getHeadInfo()).head_block_time);
  // The basket's books: every egg's budget adds up to owed, and the basket holds at least that.
  const checkBooks = async (token, label = '') => {
    const eggs = (await readEggs(reader, K)).filter((e) => e.token === token);
    const ti = await readTokenInfo(reader, K, token);
    const sum = eggs.reduce((s, e) => s + e.budget, 0n);
    assert.equal(ti.owed, sum, `owed = every egg's budget ${label}`);
    assert.ok(ti.balance >= ti.owed, `the basket holds at least what its eggs are owed ${label}`);
    assert.equal(ti.balance, await balance(token, K), `balance read through the basket ${label}`);
    return ti;
  };

  await t.test('make a basket: refused for mainnet, changed code and bad forms, then done from a new account', async () => {
    const form = { name: 'Koinos Tools eggs', owner: O };
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'mainnet', form }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode: changed, network: 'test', form }), /not a build published/);
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'test', form: { ...form, owner: K } }), /not the new basket account/);
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'test', form: { ...form, name: '' } }), /Name/);
    // audit 2026-12-19: an owner with a typo (last letter changed, so its check letters fail) is refused
    const typo = form.owner.slice(0, -1) + (form.owner.endsWith('a') ? 'b' : 'a');
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'test', form: { ...form, owner: typo } }), /typo/);
    const steps = [];
    const d = await deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'test', form, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.basket, K);
    t.diagnostic(`make a basket used ${d.rcUsed} rc`);
    // the KOIN the page asks the new basket account for covers what the upload really used, without much to spare
    const need = await basketUploadKoin(chain.rpcUrl, bytecode);
    assert.ok(need >= BigInt(d.rcUsed), `asks ${need}, the upload used ${d.rcUsed}`);
    assert.ok(need <= (BigInt(d.rcUsed) * 110n) / 100n + 10_000_000n, `asks ${need}, far above ${d.rcUsed}`);
    assert.deepEqual(d.settings, { name: 'Koinos Tools eggs', owner: O, pendingOwner: '', template: 'koinos-tools-egg-hunt/2', eggs: 0n, sealed: true });
    await assert.rejects(deployBasket({ provider, reader, signer: basketKey, bytecode, network: 'test', form }), /already has a contract/);
  });

  await t.test('set up runs once, only with the basket address\'s own signature; unsealed or unset baskets are refused', async () => {
    assert.match(await raw(alice, [await op('initialize', { name: 'Mine', owner: A })]), /already set up/);
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const X = other.getAddress();
    const [upload] = await buildDeployOperations(X, bytecode, { name: 'x', owner: O });
    assert.equal(await raw(other, [upload]), 'ok');
    assert.match((await readBasket(reader, X)).reason, /never set up/);
    assert.match(await raw(alice, [await op('initialize', { name: 'Hijack', owner: A }, X)]), /own signature/);
    assert.match(await raw(other, [await op('initialize', { name: 'Late', owner: O }, X)]), /not authorized|authority/);
    // a basket put on the chain unsealed: the reader refuses it, and its owner can make no egg
    const loose = await chain.newAccount({ koin: '500', token: '0' });
    loose.provider = provider;
    const L = loose.getAddress();
    const ops = await buildDeployOperations(L, bytecode, { name: 'Unsealed', owner: O });
    ops[0].upload_contract.authorizes_upload_contract = false;
    assert.equal(await raw(loose, ops), 'ok');
    assert.match((await readBasket(reader, L)).reason, /sealed way/);
    assert.match(await raw(owner, [await op('add_egg', { token: TKN, title: 'x', mode: 0, amount: '1' }, L)]), /not sealed/);
  });

  await t.test('a basket whose address gave a token permission before its set-up: refused before any token goes in', async () => {
    const k = await chain.newAccount({ koin: '500', token: '0' });
    k.provider = provider;
    const X = k.getAddress();
    const approve = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: X, spender: B, value: String(5n * 10n ** 8n) }, { onlyOperation: true })).operation;
    assert.equal(await raw(k, [approve]), 'ok');
    await assert.rejects(deployBasket({ provider, reader, signer: k, bytecode, network: 'test', form: { name: 'Looks fine', owner: O } }), /already sent transactions/);
    assert.equal(await raw(k, await buildDeployOperations(X, bytecode, { name: 'Looks fine', owner: O })), 'ok');
    assert.equal((await readBasket(reader, X)).ok, true, 'real code, sealed: only the permission check can catch it');
    await assert.rejects(act(owner, 'add_egg', { form: fixedForm(), decimals: 8 }, X), /permission to move its tokens/);
    // an egg made by hand: refills and fills from free tokens are refused too
    assert.equal(await raw(owner, [await op('add_egg', { token: TKN, title: 'x', mode: 0, amount: '1' }, X)]), 'ok');
    await assert.rejects(act(owner, 'refill', { id: 1n, amount: 10n ** 8n }, X), /permission to move its tokens/);
    assert.equal(await raw(owner, [await transferOp(TKN, O, X, 2n)]), 'ok', 'a send-in waits as free tokens');
    await assert.rejects(act(owner, 'fund', { id: 1n, amount: 1n }, X), /permission to move its tokens/);
    // changing an egg's rules moves no token: still possible, so its owner can stop it
    assert.equal((await act(owner, 'set_egg', { id: 1n, form: fixedForm({ title: 'Stopped' }), decimals: 8 }, X)).result.title, 'Stopped');
  });

  await t.test('the seal: nobody can upload new code or move the basket\'s KOIN with its old key', async () => {
    const upload = { upload_contract: { contract_id: K, bytecode: utils.encodeBase64url(bytecode), abi: JSON.stringify(EGG_HUNT_ABI) } };
    assert.notEqual(await raw(basketKey, [upload]), 'ok');
    assert.notEqual(await raw(owner, [upload], { payer: O, also: [basketKey] }), 'ok');
    assert.notEqual(await raw(basketKey, [await transferOp(KOIN, K, O, 1n)]), 'ok');
    assert.notEqual(await raw(owner, [await transferOp(KOIN, K, O, 1n)], { also: [basketKey] }), 'ok');
    assert.ok(await balance(KOIN, K) > 0n, 'the basket still holds its leftover KOIN');
    assert.equal((await readBasket(reader, K)).ok, true);
  });

  let egg1;
  await t.test('a fixed egg: made empty, refilled in one transaction, found once per wallet', async () => {
    let r = await act(owner, 'add_egg', { form: fixedForm(), decimals: 8 });
    t.diagnostic(`make an egg used ${r.rcUsed} rc`);
    egg1 = r.result;
    assert.equal(egg1.id, 1n);
    assert.equal(egg1.token, TKN);
    assert.equal(egg1.amount, 2n * E8);
    assert.equal(egg1.budget, 0n);
    assert.equal(egg1.page, '/mana-calculator/');
    await assert.rejects(act(alice, 'find', { id: 1 }), /can't be found right now/);
    assert.match(await raw(alice, await buildFindOperations(K, { id: 1n, finder: A, word: '', minAmount: 0n })), /empty for now/);
    const ownerBefore = await balance(TKN, O);
    r = await act(owner, 'refill', { id: 1, amount: 5n * E8 });
    t.diagnostic(`refill (send + fill in one transaction) used ${r.rcUsed} rc`);
    assert.equal(r.result.budget, 5n * E8);
    assert.equal(await balance(TKN, O), ownerBefore - 5n * E8);
    await checkBooks(TKN, 'after refill');
    assert.equal((await readFind(reader, K, 1n, A)).next, 2n * E8);
    r = await act(alice, 'find', { id: 1 });
    t.diagnostic(`find an egg used ${r.rcUsed} rc`);
    assert.deepEqual([r.result.found, r.result.got, r.result.next], [true, 2n * E8, 0n]);
    assert.equal(await balance(TKN, A), 2n * E8);
    await assert.rejects(act(alice, 'find', { id: 1 }), /already found/);
    assert.match(await raw(alice, await buildFindOperations(K, { id: 1n, finder: A, word: '', minAmount: 0n })), /already found this egg/);
    await act(bob, 'find', { id: 1 });
    // 1 left, the reward is 2: refused, never paid in part
    assert.equal((await readFind(reader, K, 1n, carol.getAddress())).next, 0n);
    assert.match(await raw(carol, await buildFindOperations(K, { id: 1n, finder: carol.getAddress(), word: '', minAmount: 0n })), /empty for now/);
    const e = await readEgg(reader, K, 1n);
    assert.deepEqual([e.finds, e.budget, e.paid], [2, 1n * E8, 4n * E8]);
    await checkBooks(TKN, 'after finds');
  });

  await t.test('find rules: the wallet itself signs, pays and calls directly; bad ids and addresses refused', async () => {
    await act(owner, 'refill', { id: 1, amount: 10n * E8 });
    const C = carol.getAddress();
    const ops = await buildFindOperations(K, { id: 1n, finder: C, word: '', minAmount: 0n });
    assert.match(await raw(alice, ops), /must sign/);
    assert.match(await raw(owner, ops, { payer: O, also: [carol] }), /pay for its own find/);
    assert.match(await raw(carol, await buildFindOperations(K, { id: 9n, finder: C, word: '', minAmount: 0n })), /no egg with that number/);
    assert.match(await raw(carol, await buildFindOperations(K, { id: 1n, finder: K, word: '', minAmount: 0n })), /finder must be/);
    // min_amount: refuse when the reward is now smaller than the finder accepted
    assert.match(await raw(carol, await buildFindOperations(K, { id: 1n, finder: C, word: '', minAmount: 2n * E8 + 1n })), /reward dropped/);
    // a contract can't find for a wallet (relay)
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const R = key.getAddress();
    assert.equal(await raw(key, [{ upload_contract: { contract_id: R, bytecode: utils.encodeBase64url(buildAttackContract('relay')), abi: JSON.stringify(RELAY_ABI) } }]), 'ok');
    const relayed = async (inner) => (await new Contract({ id: R, abi: RELAY_ABI }).functions.relay({ target: K, entry: inner.call_contract.entry_point, args: inner.call_contract.args }, { onlyOperation: true })).operation;
    assert.equal(await raw(carol, [await relayed(await op('get_settings'))]), 'ok', 'the relay works for calls that need nobody\'s signature');
    assert.match(await raw(carol, [await relayed(ops[0])]), /directly from your wallet/);
    assert.match(await raw(owner, [await relayed((await buildFundOperations(K, 1n, 1n))[0])]), /must call this directly/);
    assert.match(await raw(owner, [await relayed((await buildWithdrawOperations(K, TKN, 1n))[0])]), /must call this directly/);
    assert.equal(await raw(carol, ops), 'ok');
  });

  await t.test('send-ins wait as free tokens: fill from free, take back out, withdraw only what is free', async () => {
    let ti = await checkBooks(TKN, 'before send-in');
    assert.equal(ti.free, 0n);
    // anyone (here the owner from Kondor) sends tokens straight to the basket's address
    assert.equal(await raw(owner, [await transferOp(TKN, O, K, 20n * E8)]), 'ok');
    ti = await checkBooks(TKN, 'after send-in');
    assert.equal(ti.free, 20n * E8);
    await assert.rejects(act(owner, 'fund', { id: 1, amount: 21n * E8 }), /doesn't have that many free tokens/);
    assert.match(await raw(owner, await buildFundOperations(K, 1n, 21n * E8)), /free tokens/);
    assert.match(await raw(alice, await buildFundOperations(K, 1n, 1n)), /not signed by the owner/);
    const before = (await readEgg(reader, K, 1n)).budget;
    let r = await act(owner, 'fund', { id: 1, amount: 15n * E8 });
    assert.equal(r.result.budget, before + 15n * E8);
    ti = await checkBooks(TKN, 'after fund');
    assert.equal(ti.free, 5n * E8);
    await assert.rejects(act(owner, 'withdraw', { token: TKN, amount: 6n * E8 }), /free tokens/);
    assert.match(await raw(owner, await buildWithdrawOperations(K, TKN, 6n * E8)), /more than the basket's free tokens/);
    assert.match(await raw(alice, await buildWithdrawOperations(K, TKN, 1n)), /not signed by the owner/);
    const ownerBefore = await balance(TKN, O);
    r = await act(owner, 'withdraw', { token: TKN, amount: 5n * E8 });
    assert.equal(r.result.free, 0n);
    assert.equal(await balance(TKN, O), ownerBefore + 5n * E8);
    // unfund, then withdraw
    await assert.rejects(act(owner, 'unfund', { id: 1, amount: before + 16n * E8 }), /at most what the egg holds/);
    assert.match(await raw(owner, await buildUnfundOperations(K, 1n, before + 16n * E8)), /at most what the egg holds/);
    r = await act(owner, 'unfund', { id: 1, amount: 3n * E8 });
    assert.equal((await checkBooks(TKN, 'after unfund')).free, 3n * E8);
    await act(owner, 'withdraw', { token: TKN, amount: 3n * E8 });
    assert.equal((await checkBooks(TKN, 'after withdraw')).free, 0n);
  });

  await t.test('the basket\'s leftover KOIN is free KOIN: a KOIN egg from it, and the rest can be withdrawn', async () => {
    const ti = await readTokenInfo(reader, K, KOIN);
    t.diagnostic(`KOIN left on the basket account after set-up: ${ti.balance}`);
    assert.ok(ti.free > 2n * E8);
    let r = await act(owner, 'add_egg', { form: fixedForm({ token: KOIN, title: 'KOIN egg', amount: '0.5', page: '' }) });
    const id = r.result.id;
    r = await act(owner, 'fund', { id, amount: 2n * E8 });
    const before = await balance(KOIN, dave.getAddress());
    await act(dave, 'find', { id });
    assert.equal(await balance(KOIN, dave.getAddress()), before + E8 / 2n);
    await checkBooks(KOIN, 'KOIN egg');
    const ownerKoin = await balance(KOIN, O);
    const w = await act(owner, 'withdraw', { token: KOIN, amount: E8 });
    assert.equal(await balance(KOIN, O), ownerKoin + E8, 'the owner got 1 KOIN back (the owner paid its own Mana from Mana, not KOIN)');
    assert.equal(w.result.owed, 3n * E8 / 2n);
    await checkBooks(KOIN, 'KOIN withdraw');
  });

  await t.test('shrinking and share eggs: rewards step down to a floor; previews match the chain', async () => {
    let r = await act(owner, 'add_egg', { form: fixedForm({ title: 'Shrinking', mode: 'shrinking', amount: '5', step: '1.5', floor: '1' }) });
    const S = r.result.id;
    await act(owner, 'refill', { id: S, amount: 30n * E8 });
    const want = previewRewards(await readEgg(reader, K, S), await now(), 5);
    assert.deepEqual(want, [5n * E8, 35n * E8 / 10n, 2n * E8, 1n * E8, 1n * E8]);
    for (let i = 0; i < 5; i += 1) {
      const f = finders[4 + i];
      const res = await act(f, 'find', { id: S });
      assert.equal(res.result.got, want[i], `shrinking find ${i + 1}`);
    }
    r = await act(owner, 'add_egg', { form: fixedForm({ title: 'Share', mode: 'share', sharePercent: '10', floor: '0.5' }) });
    const H = r.result.id;
    await act(owner, 'refill', { id: H, amount: 10n * E8 });
    const shares = [];
    for (let i = 0; i < 3; i += 1) {
      const e = await readEgg(reader, K, H);
      const expect = nextReward(e, await now());
      const res = await act(finders[4 + i], 'find', { id: H });
      assert.equal(res.result.got, expect);
      shares.push(expect);
    }
    assert.deepEqual(shares, [1n * E8, 9n * E8 / 10n, 81n * E8 / 100n]);
    // shrinking with no floor: once the reward has stepped down to nothing, the egg says so (a refill would not help)
    r = await act(owner, 'add_egg', { form: fixedForm({ title: 'Runs out', mode: 'shrinking', amount: '2', step: '1', floor: '' }) });
    const Z = r.result.id;
    await act(owner, 'refill', { id: Z, amount: 10n * E8 });
    await act(finders[4], 'find', { id: Z });
    await act(finders[5], 'find', { id: Z });
    assert.match(await raw(finders[6], await buildFindOperations(K, { id: Z, finder: finders[6].getAddress(), word: '', minAmount: 0n })), /rewards have run out/);
    await act(owner, 'unfund', { id: Z, amount: 7n * E8 });
    await checkBooks(TKN, 'shrinking and share');
  });

  await t.test('caps, pause, end time, rule changes and magic words', async () => {
    let r = await act(owner, 'add_egg', { form: fixedForm({ title: 'Two finds only', amount: '1', maxFinds: '2' }) });
    const M = r.result.id;
    await act(owner, 'refill', { id: M, amount: 5n * E8 });
    await act(alice, 'find', { id: M });
    await act(bob, 'find', { id: M });
    assert.match(await raw(carol, await buildFindOperations(K, { id: M, finder: carol.getAddress(), word: '', minAmount: 0n })), /every find of this egg has been made/);
    // the owner raises the cap and the reward; the token never changes; a cap under the finds made is refused
    await assert.rejects(act(owner, 'set_egg', { id: M, form: fixedForm({ title: 'x', amount: '1', maxFinds: '1' }) }), /at least the 2 already made/);
    const raised = { ...(await readEgg(reader, K, M)) };
    const setArgs = { token: '', title: 'Three finds', clue: '', page: '', mode: 0, amount: String(E8), step: '0', floor: '0', rate_ppm: 0, max_finds: 1, ends: '0', paused: false };
    assert.match(await raw(owner, await buildSetEggOperations(K, M, setArgs, '')), /lower than the finds already made/);
    assert.match(await raw(owner, await buildSetEggOperations(K, M, { ...setArgs, max_finds: 3, token: KOIN }, '')), /token can't change/);
    assert.match(await raw(alice, await buildSetEggOperations(K, M, { ...setArgs, max_finds: 3 }, '')), /not signed by the owner/);
    for (const [bad, why] of [
      [{ title: '' }, /title/], [{ clue: 'é' }, /clue/], [{ page: 'no-slash' }, /page/], [{ page: '/<script>' }, /page/],
      [{ mode: 3 }, /unknown reward kind/], [{ amount: '0' }, /more than 0/], [{ step: '1' }, /no step/],
      [{ mode: 1, step: '0' }, /step more than 0/], [{ mode: 1, step: '1', floor: String(2n * E8) }, /lowest reward/],
      [{ mode: 2, amount: '0', rate_ppm: 100001 }, /share must be/], [{ mode: 2, amount: '5', rate_ppm: 10 }, /no fixed amount/],
      [{ max_finds: 1000001 }, /1,000,000/], [{ ends: '1000' }, /end time/],
    ]) {
      assert.match(await raw(owner, await buildSetEggOperations(K, M, { ...setArgs, max_finds: 3, ...bad }, '')), why, JSON.stringify(bad));
    }
    assert.match(await raw(owner, [await op('set_egg', { ...setArgs, id: String(M), max_finds: 3, code_hash: '0x1234' })]), /32 bytes/);
    r = await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '3' } });
    assert.deepEqual([r.result.maxFinds, r.result.amount, r.result.token], [3, 15n * E8 / 10n, raised.token]);
    // pause
    await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '3', paused: true } });
    await assert.rejects(act(carol, 'find', { id: M }), /can't be found right now/);
    assert.match(await raw(carol, await buildFindOperations(K, { id: M, finder: carol.getAddress(), word: '', minAmount: 0n })), /paused/);
    // a magic word (stored as its sha256: only the word, trimmed and in lower case, opens it)
    await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '3', word: '  Golden Crumb ' } });
    const e = await readEgg(reader, K, M);
    assert.equal(e.codeHash, await wordHash('golden crumb'));
    await assert.rejects(act(carol, 'find', { id: M }), /needs its magic word/);
    assert.match(await raw(carol, await buildFindOperations(K, { id: M, finder: carol.getAddress(), word: '', minAmount: 0n })), /needs its magic word/);
    assert.match(await raw(carol, await buildFindOperations(K, { id: M, finder: carol.getAddress(), word: 'golden crust', minAmount: 0n })), /not this egg's magic word/);
    r = await act(carol, 'find', { id: M, word: 'GOLDEN crumb' });
    assert.equal(r.result.got, 15n * E8 / 10n);
    // keepWord keeps it through a later change; no word and no keepWord removes it
    r = await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '4', keepWord: true } });
    assert.equal(r.result.codeHash, e.codeHash);
    r = await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '4' } });
    assert.equal(r.result.codeHash, '');
    // an end time: finds stop once it passes; the owner can still take the tokens back out
    const end = (await now()) + 2 * 60_000;
    await act(owner, 'set_egg', { id: M, form: { title: 'Three finds', mode: 'fixed', amount: '1.5', maxFinds: '4', endsAt: end } });
    await chain.skipTime(5 * 60_000);
    assert.equal(await raw(owner, [await transferOp(KOIN, O, A, 1n)]), 'ok', 'a block at the new time');
    assert.ok(await now() >= end, 'the chain clock passed the end time');
    const late = await raw(dave, await buildFindOperations(K, { id: M, finder: dave.getAddress(), word: '', minAmount: 0n }));
    assert.match(late, /hunt has ended/);
    const left = (await readEgg(reader, K, M)).budget;
    await act(owner, 'unfund', { id: M, amount: left });
    await checkBooks(TKN, 'after end');
  });

  await t.test('attack tokens: a fee token works, a sender-tax token is refused, a grab token takes nothing', async () => {
    const deployTest = async (name, abi) => {
      const key = await chain.newAccount({ koin: '500', token: '0' });
      key.provider = provider;
      assert.equal(await raw(key, [{ upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(buildAttackContract(name)), abi: JSON.stringify(abi) } }]), 'ok');
      return key.getAddress();
    };
    const mint = async (token, abi, to, value) => assert.equal(await raw(owner, [(await tokenC(token, abi).functions.mint({ to, value: String(value) }, { onlyOperation: true })).operation]), 'ok');

    // fee token: 1% of each transfer is burned on the way, the basket sends exactly the reward and the finder gets 99%
    const FEE = await deployTest('fee-token', FEE_TOKEN_ABI);
    await mint(FEE, FEE_TOKEN_ABI, K, 100n * E8);
    let r = await act(owner, 'add_egg', { form: fixedForm({ token: FEE, title: 'Fee token', amount: '10' }) });
    const F = r.result.id;
    await act(owner, 'fund', { id: F, amount: 50n * E8 });
    await act(alice, 'find', { id: F });
    assert.equal(await balance(FEE, A, FEE_TOKEN_ABI), 99n * E8 / 10n);
    await checkBooks(FEE, 'fee token');

    // sender-tax token: takes 1% EXTRA from the basket on each transfer, which would eat another egg's tokens: refused
    const STT = await deployTest('sender-tax-token', SENDER_TAX_TOKEN_ABI);
    await mint(STT, SENDER_TAX_TOKEN_ABI, K, 100n * E8);
    r = await act(owner, 'add_egg', { form: fixedForm({ token: STT, title: 'Tax token', amount: '10' }) });
    const X = r.result.id;
    await act(owner, 'fund', { id: X, amount: 100n * E8 });
    assert.match(await raw(bob, await buildFindOperations(K, { id: X, finder: B, word: '', minAmount: 0n })), /took more or less than the reward/);
    // still refused when free tokens could cover the extra: the owner's free tokens are never eaten quietly
    await mint(STT, SENDER_TAX_TOKEN_ABI, K, 50n * E8);
    assert.equal((await readTokenInfo(reader, K, STT)).free, 50n * E8);
    assert.match(await raw(bob, await buildFindOperations(K, { id: X, finder: B, word: '', minAmount: 0n })), /took more or less than the reward/);
    assert.match(await raw(owner, await buildWithdrawOperations(K, STT, 10n * E8)), /took more or less than the amount/);
    assert.equal(await balance(STT, B, SENDER_TAX_TOKEN_ABI), 0n);
    assert.equal((await readEgg(reader, K, X)).budget, 100n * E8, 'nothing changed');
    assert.equal((await readTokenInfo(reader, K, STT)).free, 50n * E8, 'nothing changed');
    // withdraw names only token contracts
    assert.match(await raw(owner, await buildWithdrawOperations(K, B, 1n)), /token must be a token contract/);

    // grab token: its transfer also tries to move the basket's KOIN away; the basket's authorize refuses
    const G = await deployTest('grab-token', GRAB_TOKEN_ABI);
    await mint(G, GRAB_TOKEN_ABI, K, 10n * E8);
    const koinBefore = await balance(KOIN, K);
    assert.equal(await raw(owner, [(await tokenC(G, GRAB_TOKEN_ABI).functions.set_grab({ token: KOIN, from: K, to: O, value: String(koinBefore) }, { onlyOperation: true })).operation]), 'ok');
    r = await act(owner, 'add_egg', { form: fixedForm({ token: G, title: 'Grab token', amount: '1' }) });
    await act(owner, 'fund', { id: r.result.id, amount: 5n * E8 });
    await act(carol, 'find', { id: r.result.id });
    assert.equal(await balance(KOIN, K), koinBefore, 'the basket\'s KOIN did not move');
    await checkBooks(KOIN, 'after grab attempt');
  });

  await t.test('owner hand-over', async () => {
    await assert.rejects(act(alice, 'propose_owner', { value: A }), /Only the basket's owner/);
    await act(owner, 'propose_owner', { value: B });
    await assert.rejects(act(alice, 'accept_owner'), /not offered to this wallet/);
    assert.match(await raw(alice, [await op('accept_owner')]), /not signed by the offered owner/);
    const r = await act(bob, 'accept_owner');
    assert.deepEqual([r.result.owner, r.result.pendingOwner], [B, '']);
    assert.match(await raw(owner, await buildFundOperations(K, 1n, 1n)), /not signed by the owner/);
    assert.match(await raw(bob, [await op('propose_owner', { value: K })]), /not the basket itself/);
    await act(bob, 'propose_owner', { value: O });
    await act(owner, 'accept_owner');
    assert.equal((await readBasket(reader, K)).settings.owner, O);
  });

  await t.test('the web page on this chain: make an egg, refill it, find it, and a link to a hidden egg', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(fileURLToPath(new URL('../../../site/', import.meta.url)));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const site = `http://127.0.0.1:${server.address().port}`;
    const erin = await chain.newAccount({ koin: '100', token: '0' });
    erin.provider = provider;
    const E = erin.getAddress();
    const keys = { [O]: owner, [E]: erin };
    // A stand-in for the Kondor extension: the page talks to window.kondor; this one signs in Node.js with the test
    // keys (memory only, made at run time) and hands back plain JSON, like the real extension.
    const openPage = async (accounts, query) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.exposeFunction('__testSign', async (address, txJson) => {
        const signer = keys[address];
        if (!signer) throw new Error(`no test key for ${address}`);
        return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
      });
      await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = {
          getAccounts: async () => ${JSON.stringify(accounts.map((address) => ({ address })))},
          getSigner: (address) => ({
            getAddress: () => address,
            signTransaction: async (tx, abis) => {
              if (!abis || !Object.keys(abis).length) throw new Error('no ABI given to the wallet');
              return window.__testSign(address, JSON.stringify(tx));
            },
          }),
        };`,
      }));
      await page.goto(`${site}/egg-hunt/?steps=all&rpc=${encodeURIComponent(chain.rpcUrl)}&basket=${K}${query ?? ''}`);
      await page.click('#connect');
      await page.waitForSelector('#wallet-status.good');
      return { page, errors };
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });
    const sign = async (page, re) => {
      await page.waitForSelector('#review-box:not([hidden])');
      await page.click('#sign');
      await waitFor(page, 'status', re);
    };

    // the owner makes an egg with no page (found on the hunt page itself) and refills it
    const { page: op1, errors: e1 } = await openPage([O]);
    const next = (await readBasket(reader, K)).settings.eggs + 1n;
    await op1.click('summary:text("Make or change an egg")');
    await op1.fill('#egg-token', TKN);
    await op1.fill('#egg-title', 'Page egg');
    await op1.fill('#egg-clue', 'Right here');
    await op1.selectOption('#egg-mode', 'shrinking');
    await op1.fill('#egg-amount', '1');
    await op1.fill('#egg-step', '0.25');
    await op1.fill('#egg-floor', '0.5');
    await op1.fill('#egg-max', '5');
    await op1.click('#egg-save');
    await waitFor(op1, 'review-lines', /Makes a new egg/);
    const saveLines = (await op1.locator('#review-lines li').allTextContents()).join(' | ');
    assert.match(saveLines, /Makes a new egg .*first find gets 1 TKN, each next one 0\.25 TKN less, never below 0\.5 TKN/i, saveLines);
    await sign(op1, /Egg #\d+ saved/);
    assert.equal((await readEgg(reader, K, next)).title, 'Page egg');
    await op1.click('summary:text("Refill an egg, or move tokens")');
    await op1.selectOption('#move-kind', 'refill');
    await op1.fill('#move-id', String(next));
    await op1.fill('#move-amount', '3');
    await op1.click('#move');
    await waitFor(op1, 'review-lines', /Sends 3 TKN from your wallet/);
    await sign(op1, /Done/);
    assert.equal((await readEgg(reader, K, next)).budget, 3n * E8);
    assert.deepEqual(e1, []);
    await op1.close();

    // a finder finds it from the hunt page; the reward shrinks for the next one
    const { page: fp, errors: e2 } = await openPage([E]);
    await fp.click('#load');
    await waitFor(fp, 'eggs-status', /egg/);
    const card = fp.locator(`[data-egg="${next}"]`);
    assert.match(await card.textContent(), /A find now gets 1 TKN/);
    await card.locator('button').click();
    await waitFor(fp, 'review-lines', /You get: 1 TKN/);
    await sign(fp, /Found! 1 TKN sent to your wallet/);
    assert.equal(await balance(TKN, E), E8);
    await fp.waitForFunction((id) => /You found this egg and got 1 TKN/.test(document.querySelector(`[data-egg="${id}"]`)?.textContent ?? ''), String(next), { timeout: 60_000 });
    // an egg that hides on a page shows no Find button on the hunt page ...
    assert.match(await fp.locator('[data-egg="1"]').textContent(), /hides on a page of this site/);
    assert.equal(await fp.locator('[data-egg="1"] button').count(), 0);
    assert.deepEqual(e2, []);
    await fp.close();
    // ... until the finder comes from the egg itself (?egg=1)
    const { page: hp, errors: e3 } = await openPage([E], '&egg=1');
    await waitFor(hp, 'eggs-status', /egg/);
    const first = hp.locator('#eggs > div').first();
    assert.equal(await first.getAttribute('data-egg'), '1');
    assert.match(await first.locator('button').textContent(), /You found it/);
    assert.deepEqual(e3, []);
    await hp.close();
  });

  await t.test('stress: random refills, send-ins, finds, rule changes and withdraws; the books add up after every step', async () => {
    const seed = Number(process.env.EGG_SEED ?? Date.now() % 1_000_000);
    const steps = Number(process.env.EGG_STEPS ?? 60);
    t.diagnostic(`stress seed ${seed} (EGG_SEED=${seed} replays it), ${steps} steps`);
    const rand = rng(seed);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const forms = [
      { title: 'S fixed', mode: 'fixed', amount: '0.7' },
      { title: 'S shrink', mode: 'shrinking', amount: '3', step: '0.4', floor: '0.2' },
      { title: 'S share', mode: 'share', sharePercent: '7.5', floor: '0.1' },
    ];
    const ids = [];
    for (const f of forms) ids.push((await act(owner, 'add_egg', { form: fixedForm({ ...f, maxFinds: '' }) })).result.id);
    const pool = [alice, bob, carol, dave];
    for (let i = 0; i < 6; i += 1) {
      const w = await chain.newAccount({ koin: '50', token: '0' });
      w.provider = provider;
      pool.push(w);
    }
    const found = new Map();
    let finds = 0;
    for (let i = 0; i < steps; i += 1) {
      const kind = pick(['refill', 'refill', 'find', 'find', 'find', 'find', 'sendin', 'unfund', 'rules', 'withdraw']);
      const id = pick(ids);
      const egg = await readEgg(reader, K, id);
      const label = `step ${i} ${kind} egg ${id}`;
      if (kind === 'refill') {
        await act(owner, 'refill', { id, amount: BigInt(1 + Math.floor(rand() * 5)) * E8 });
      } else if (kind === 'sendin') {
        assert.equal(await raw(owner, [await transferOp(TKN, O, K, 2n * E8)]), 'ok');
        if (rand() < 0.7) await act(owner, 'fund', { id, amount: 2n * E8 });
      } else if (kind === 'unfund' && egg.budget > 0n) {
        await act(owner, 'unfund', { id, amount: 1n + BigInt(Math.floor(rand() * Number(egg.budget))) });
      } else if (kind === 'withdraw') {
        const ti = await readTokenInfo(reader, K, TKN);
        if (ti.free > 0n) await act(owner, 'withdraw', { token: TKN, amount: ti.free });
      } else if (kind === 'rules') {
        const f = forms[ids.indexOf(id)];
        await act(owner, 'set_egg', { id, form: { ...f, amount: f.amount === undefined ? undefined : String((Number(f.amount) * (0.5 + rand())).toFixed(4)), paused: rand() < 0.15 } });
      } else if (kind === 'find') {
        const w = pick(pool);
        const key = `${id}:${w.getAddress()}`;
        const expect = nextReward(egg, await now());
        const before = await balance(TKN, w.getAddress());
        const res = await raw(w, await buildFindOperations(K, { id, finder: w.getAddress(), word: '', minAmount: expect }));
        if (found.has(key)) assert.match(res, /already found/, label);
        else if (expect === 0n) assert.match(res, /paused|empty for now/, label);
        else {
          assert.equal(res, 'ok', label);
          assert.equal(await balance(TKN, w.getAddress()), before + expect, label);
          found.set(key, expect);
          finds += 1;
        }
      }
      await checkBooks(TKN, label);
    }
    t.diagnostic(`stress made ${finds} finds`);
    for (const [key, got] of found) {
      const [id, who] = key.split(':');
      const f = await readFind(reader, K, BigInt(id), who);
      assert.deepEqual([f.found, f.got], [true, got]);
    }
  });
});
