// Easter egg hunt: the reward math (the same as the contract), the owner form, the checks before a wallet opens,
// the plain-words lines, the hidden-egg file and its spots on pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BASKETS, MODES, describeEggSave, describeFind, describeMove, describeRule, hiddenEggs, nextReward, normalizeWord,
  previewRewards, readEggForm, siteEggsFile, whyNot, wordHash,
} from '../src/egg-hunt.js';
import { MAINNET_READY, checkEggAction } from '../src/send.js';
import { checkEggsFile, samePage, sitePath } from '../../../site/assets/egg-spots.js';

const E8 = 100_000_000n;
const T = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // real address shapes, only as text
const K = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';
const O = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
const A = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const META = { symbol: 'UP', decimals: 8 };
const egg = (over = {}) => ({
  id: 1n, token: T, title: 'Golden', clue: '', page: '', mode: MODES.fixed, amount: 2n * E8, step: 0n, floor: 0n, ratePpm: 0,
  maxFinds: 0, finds: 0, budget: 10n * E8, paid: 0n, ends: 0, paused: false, codeHash: '', created: 0, ...over,
});

test('mainnet set-up is cleared (audit 2026-12-19); the site\'s basket is null until Carl uploads it, then the same address everywhere', () => {
  assert.equal(MAINNET_READY, true);
  const file = JSON.parse(readFileSync(new URL('../../../site/egg-hunt/eggs.json', import.meta.url), 'utf8'));
  assert.equal(file.network, 'mainnet');
  if (BASKETS.mainnet === null) {
    assert.deepEqual(file, { basket: null, network: 'mainnet', updated: null, eggs: [] });
  } else {
    assert.match(BASKETS.mainnet, /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/);
    assert.equal(file.basket, BASKETS.mainnet, 'eggs.json names the same basket as BASKETS.mainnet');
  }
});

test('fixed reward: the same every find, never a part payment, stops at the cap, pause or end', () => {
  assert.equal(nextReward(egg(), 1), 2n * E8);
  assert.equal(nextReward(egg({ budget: 2n * E8 - 1n }), 1), 0n);
  assert.equal(nextReward(egg({ maxFinds: 3, finds: 3 }), 1), 0n);
  assert.equal(nextReward(egg({ paused: true }), 1), 0n);
  assert.equal(nextReward(egg({ ends: 100 }), 99), 2n * E8);
  assert.equal(nextReward(egg({ ends: 100 }), 100), 0n);
  assert.match(whyNot(egg({ paused: true }), 1), /paused/);
  assert.match(whyNot(egg({ ends: 5 }), 9), /ended/);
  assert.match(whyNot(egg({ maxFinds: 1, finds: 1 }), 1), /Every find/);
  assert.match(whyNot(egg({ budget: 0n }), 1), /refill/);
  assert.equal(whyNot(egg(), 1), '');
});

test('shrinking reward: a step less each find, held at the floor; with no floor it runs out', () => {
  const e = egg({ mode: MODES.shrinking, amount: 5n * E8, step: 15n * E8 / 10n, floor: E8, budget: 30n * E8 });
  assert.deepEqual(previewRewards(e, 1, 5), [5n * E8, 35n * E8 / 10n, 2n * E8, E8, E8]);
  const noFloor = egg({ mode: MODES.shrinking, amount: 3n, step: 1n, floor: 0n, budget: 100n });
  assert.deepEqual(previewRewards(noFloor, 1, 6), [3n, 2n, 1n]);
  // a huge step can't wrap around
  assert.equal(nextReward(egg({ mode: MODES.shrinking, amount: 5n, step: 2n ** 63n, finds: 4, floor: 0n }), 1), 0n);
});

test('share reward: a share of what the egg holds, never below the floor, never more than it holds', () => {
  const e = egg({ mode: MODES.share, ratePpm: 100_000, floor: E8 / 2n, amount: 0n, budget: 10n * E8 });
  assert.deepEqual(previewRewards(e, 1, 3), [E8, 9n * E8 / 10n, 81n * E8 / 100n]);
  assert.equal(nextReward(egg({ mode: MODES.share, ratePpm: 1, floor: 0n, budget: 999_999n }), 1), 0n);
  assert.equal(nextReward(egg({ mode: MODES.share, ratePpm: 1, floor: 5n, budget: 4n }), 1), 0n);
});

test('the owner form: plain values become the contract\'s, every bad value is named', () => {
  let r = readEggForm({ token: T, title: 'Golden', mode: 'fixed', amount: '2.5', maxFinds: '10', page: '/mana-calculator/', word: '  Crumb ' });
  assert.deepEqual(r.problems, []);
  assert.equal(r.args.amount, String(25n * E8 / 10n));
  assert.equal(r.args.max_finds, 10);
  assert.equal(r.word, 'crumb');
  r = readEggForm({ token: T, title: 'S', mode: 'shrinking', amount: '5', step: '0.5', floor: '1' }, 2);
  assert.deepEqual([r.args.amount, r.args.step, r.args.floor], ['500', '50', '100']);
  r = readEggForm({ token: T, title: 'H', mode: 'share', sharePercent: '7.5' });
  assert.equal(r.args.rate_ppm, 75_000);
  for (const [form, why] of [
    [{ title: '' }, /Name/], [{ title: 'x'.repeat(41) }, /Name/], [{ clue: 'é' }, /Clue/], [{ page: 'mana' }, /Page/],
    [{ page: '/<x>/' }, /Page/], [{ mode: 'nope' }, /how the reward works/], [{ amount: '0' }, /more than 0/],
    [{ amount: '1.123456789' }, /8 digits/], [{ amount: '99999999999999999999' }, /too large/],
    [{ mode: 'shrinking', amount: '1', step: '' }, /Less each find/], [{ mode: 'shrinking', amount: '1', step: '1', floor: '2' }, /Lowest reward/],
    [{ mode: 'share', sharePercent: '11' }, /Share/], [{ mode: 'share', sharePercent: '0' }, /Share/],
    [{ maxFinds: '1000001' }, /Most finds/], [{ maxFinds: '-1' }, /Most finds/], [{ endsAt: 'soon' }, /End/],
    [{ word: 'x'.repeat(65) }, /Magic word/],
  ]) {
    const { problems } = readEggForm({ token: T, title: 'Golden', mode: 'fixed', amount: '1', ...form });
    assert.ok(problems.some((p) => why.test(p)), `${JSON.stringify(form)}: ${problems.join(' | ')}`);
  }
});

test('the magic word: trimmed, lower case, sha256 (what the contract compares)', async () => {
  assert.equal(normalizeWord('  Golden CRUMB '), 'golden crumb');
  assert.equal(await wordHash(''), '');
  assert.equal(await wordHash(' ABC '), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('checks before the wallet opens: owner only, real eggs, amounts within the books, finds once', () => {
  const basket = { address: K, settings: { owner: O, pendingOwner: '' } };
  const base = { basket, me: O, now: 10 };
  assert.throws(() => checkEggAction({ ...base, me: A, action: 'refill', egg: egg(), args: { amount: 1n } }), /Only the basket's owner/);
  assert.throws(() => checkEggAction({ ...base, action: 'refill', egg: null, args: { amount: 1n } }), /No egg/);
  assert.throws(() => checkEggAction({ ...base, action: 'refill', egg: egg(), args: { amount: 0n } }), /more than 0/);
  assert.throws(() => checkEggAction({ ...base, action: 'fund', egg: egg(), tokenInfo: { free: 5n }, args: { amount: 6n } }), /free tokens/);
  checkEggAction({ ...base, action: 'fund', egg: egg(), tokenInfo: { free: 6n }, args: { amount: 6n } });
  assert.throws(() => checkEggAction({ ...base, action: 'unfund', egg: egg(), args: { amount: 11n * E8 } }), /at most what the egg holds/);
  assert.throws(() => checkEggAction({ ...base, action: 'withdraw', tokenInfo: { free: 1n }, args: { token: T, amount: 2n } }), /free tokens/);
  assert.throws(() => checkEggAction({ ...base, action: 'add_egg', args: { token: K, ends: '0' } }), /Token/);
  assert.throws(() => checkEggAction({ ...base, action: 'add_egg', args: { token: T, ends: '5' } }), /future/);
  assert.throws(() => checkEggAction({ ...base, action: 'add_egg', args: { problems: ['Name: bad.'] } }), /Name: bad/);
  assert.throws(() => checkEggAction({ ...base, action: 'set_egg', egg: egg({ finds: 4 }), args: { max_finds: 3, ends: '0' } }), /at least the 4/);
  // finds
  const f = { ...base, me: A, action: 'find' };
  assert.throws(() => checkEggAction({ ...f, me: K, egg: egg() }), /its own eggs/);
  assert.throws(() => checkEggAction({ ...f, egg: egg(), find: { found: true } }), /already found/);
  assert.throws(() => checkEggAction({ ...f, egg: egg({ codeHash: 'ab' }), args: { word: ' ' } }), /magic word/);
  assert.throws(() => checkEggAction({ ...f, egg: egg({ budget: 0n }) }), /can't be found right now/);
  checkEggAction({ ...f, egg: egg(), find: { found: false } });
  // owner role
  assert.throws(() => checkEggAction({ ...base, action: 'propose_owner', args: { value: K } }), /another Koinos address/);
  assert.throws(() => checkEggAction({ ...base, me: A, action: 'accept_owner' }), /not offered/);
  assert.throws(() => checkEggAction({ ...base, action: 'nope' }), /Unknown action/);
});

test('mainnet: no action is sent before the site\'s own basket is listed, and never to another basket', async () => {
  const { sendEggAction } = await import('../src/send.js');
  const fake = { getHeadInfo: async () => { throw new Error('read'); } };
  for (const basket of [K, null]) {
    await assert.rejects(sendEggAction({ provider: fake, reader: {}, signer: { getAddress: () => A }, basket, network: 'mainnet', action: 'find', args: { id: 1 } }), /not cleared for mainnet/);
  }
  assert.match(whyNot(egg({ mode: MODES.shrinking, amount: 2n, step: 1n, floor: 0n, finds: 2 }), 1), /run out/);
});

test('plain words: the rule, a find and owner actions say what will happen', () => {
  assert.match(describeRule(egg(), META), /Every find gets 2 UP\. Once per wallet\. 0 finds so far\./);
  assert.match(describeRule(egg({ mode: MODES.shrinking, amount: 5n * E8, step: E8, floor: E8, maxFinds: 9, finds: 2, codeHash: 'x' }), META), /first find gets 5 UP, each next one 1 UP less, never below 1 UP.*2 of 9 finds made, needs a magic word/);
  assert.match(describeRule(egg({ mode: MODES.share, ratePpm: 75_000 }), META), /7\.5% of what the egg holds/);
  const lines = describeFind({ basket: K, egg: egg({ title: '<b>hi</b>' }), finder: A, reward: 2n * E8, meta: META, word: 'crumb' });
  assert.ok(lines.some((l) => l.includes(A) && /pays the Mana/.test(l)));
  assert.ok(lines.some((l) => /You get: 2 UP/.test(l)));
  assert.ok(lines.some((l) => /public on the chain/.test(l)));
  assert.match(describeMove({ kind: 'refill', basket: K, owner: O, egg: egg(), amount: 3n * E8, meta: META }).join(' '), /Sends 3 UP from your wallet to the basket .* in one transaction/);
  assert.match(describeMove({ kind: 'withdraw', basket: K, owner: O, token: T, amount: E8, meta: META }).join(' '), /back to your wallet/);
  const save = describeEggSave({ basket: K, owner: O, egg: null, args: readEggForm({ token: T, title: 'G', mode: 'fixed', amount: '1' }).args, meta: META, word: '', keepWord: false });
  assert.match(save.join(' '), /Makes a new egg .* It starts empty: refill it next\..*Every find gets 1 UP/);
});

test('hidden eggs: only findable eggs on a page go in the site file, as plain text', async () => {
  const list = hiddenEggs([
    egg({ id: 1n, page: '/mana-calculator/', title: 'Ok' }),
    egg({ id: 2n, page: '', title: 'No page' }),
    egg({ id: 3n, page: '/x/', paused: true }),
    egg({ id: 4n, page: '/x/?a=1', title: 'Q\u0000' }),
    egg({ id: 5n, page: '/bad page/' }),
  ], 1);
  assert.deepEqual(list, [{ id: '1', page: '/mana-calculator/', title: 'Ok' }, { id: '4', page: '/x/', title: 'Q?' }]);
  assert.deepEqual(await siteEggsFile(null, { basket: null }), { basket: null, network: 'mainnet', updated: null, eggs: [] });
});

test('egg spots on pages: the file is checked, paths match with or without index.html', () => {
  assert.deepEqual(checkEggsFile(null), []);
  assert.deepEqual(checkEggsFile({ eggs: [{ id: '1', page: '/a/', title: 'Hi' }, { id: 'x', page: '/a/' }, { id: '2', page: 'javascript:alert(1)' }, { id: '3', page: '/a b/' }] }),
    [{ id: '1', page: '/a/', title: 'Hi' }]);
  assert.equal(samePage('/mana-calculator/index.html', '/mana-calculator/'), true);
  assert.equal(samePage('/mana-calculator', '/mana-calculator/'), true);
  assert.equal(samePage('/', '/'), true);
  assert.equal(samePage('/mana-calculator/', '/health-board/'), false);
  assert.equal(sitePath('/Koinos-Tools/mana-calculator/', '/Koinos-Tools/'), '/mana-calculator/');
});

test('AB-134: token decimals are read strictly: 0 is 0, a failed or out-of-range read stops, never a guessed 8', async () => {
  const { readTokenMeta, TOKEN_ENTRY } = await import('../src/egg-hunt.js');
  const { encodeMessage } = await import('../../wallet-scanner/src/scanner.js');
  const TOKEN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  const symbol = encodeMessage([[1, new TextEncoder().encode('EGG')]]);
  const reader = (decimals) => ({
    async readContract(_, ep) {
      if (ep === TOKEN_ENTRY.symbol) return symbol;
      if (decimals instanceof Error) throw decimals;
      return decimals;
    },
  });
  for (const d of [6, 8, 18]) assert.equal((await readTokenMeta(reader(encodeMessage([[1, d]])), TOKEN)).decimals, d);
  // KCS-4 decimals { uint32 value = 1 }: a 0 is left out, so the answer is empty.
  assert.deepEqual(await readTokenMeta(reader(new Uint8Array(0)), TOKEN), { symbol: 'EGG', decimals: 0 });
  await assert.rejects(readTokenMeta(reader(new Error('node down')), TOKEN), /Could not read how many decimals/);
  await assert.rejects(readTokenMeta(reader(encodeMessage([[1, 19]])), TOKEN), /at most 18/);
  await assert.rejects(readTokenMeta(reader(encodeMessage([[1, 2n ** 64n - 1n]])), TOKEN), /at most 18/);
  // The egg card never guesses 8 either.
  const app = readFileSync(new URL('../../../site/egg-hunt/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /decimals: 8 \}/);
});

test('mainnet set-up: only this site\'s own basket, with Koinos Tools\' upgrade wallet (review 2026-12-19)', async () => {
  const { deployBasket } = await import('../src/send.js');
  const { UPGRADERS } = await import('../../kit/src/upgrade.js');
  const { MAINNET_CHAIN_ID_B64URL: MAINNET_CHAIN_ID } = await import('../../kit/src/chain-id.js');
  const provider = { getChainId: async () => MAINNET_CHAIN_ID };
  const signer = { getAddress: () => K };
  for (const upgrader of ['', O, undefined]) {
    await assert.rejects(deployBasket({ provider, reader: {}, signer, bytecode: new Uint8Array([1]), network: 'mainnet', form: { name: 'x', owner: O, upgrader } }), /only this site's own egg basket/);
  }
  // with Koinos Tools' own upgrade wallet it goes on to the next check (the code fingerprint)
  await assert.rejects(deployBasket({ provider, reader: {}, signer, bytecode: new Uint8Array([1]), network: 'mainnet', form: { name: 'x', owner: O, upgrader: UPGRADERS.mainnet } }), /not a build published/);
});
