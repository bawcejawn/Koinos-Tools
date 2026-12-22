// Code cookbook: the recipe file, the page's data file, search, and every recipe that needs no chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Signer, utils } from 'koilib';
import { GROUPS, parseRecipes, search, withHelpers } from '../src/code-cookbook.js';
import { OUT, render } from '../scripts/build.js';
import * as R from '../recipes/recipes.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';

const SOURCE = readFileSync(new URL('../recipes/recipes.js', import.meta.url), 'utf8');
const recipes = parseRecipes(SOURCE);
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('recipes: about 40, every one complete, unique, in a known group, each one exported', () => {
  assert.ok(recipes.length >= 30, `${recipes.length} recipes`);
  assert.equal(new Set(recipes.map((r) => r.id)).size, recipes.length);
  for (const r of recipes) {
    assert.ok(GROUPS.some((g) => g.id === r.group), r.id);
    assert.equal(typeof R[r.name], 'function', r.id);
    assert.match(r.code, new RegExp(`^(async )?function ${r.name}\\(`), r.id);
    assert.ok(r.about.length <= 200, `${r.id}: keep the line short`);
  }
  for (const g of GROUPS) assert.ok(recipes.some((r) => r.group === g.id), `group ${g.id} has recipes`);
});

test('the page\'s recipes.json is up to date (run npm run code-cookbook)', () => {
  assert.equal(readFileSync(OUT, 'utf8'), render());
});

test('recipes never handle keys or decode with outside ABIs', () => {
  const code = recipes.map((r) => r.code).join('\n');
  assert.doesNotMatch(code, /privateKey|fromWif|fromSeed|mnemonic|localStorage|innerHTML|eval\(|new Function/);
  // Contracts only with koilib's built-in token ABI, but for two named recipes: the builder's own ABI file (which says
  // so), and the Mana Station's one read function, written out in the recipe.
  for (const r of recipes.filter((x) => !['open-contract', 'station-pays'].includes(x.id))) {
    for (const m of r.code.matchAll(/new Contract\(\{([^}]*)\}/g)) assert.match(m[1], /abi: utils\.tokenAbi/, r.id);
  }
  assert.match(recipes.find((r) => r.id === 'open-contract').about, /never pass an ABI read from the chain or typed by a person/);
});

test('a broken recipe block is refused', () => {
  assert.throws(() => parseRecipes('/**\n * @recipe x\n * @group nope\n * @title T\n * About.\n */\nexport function x() {\n}\n'), /needs @recipe/);
  const one = '/**\n * @recipe x\n * @group read\n * @title T\n * About.\n */\nexport function x() {\n}\n';
  assert.throws(() => parseRecipes(one + one), /twice/);
  assert.deepEqual(parseRecipes(one).map((r) => [r.id, r.code]), [['x', 'function x() {\n}']]);
});

test('search: every word must match; empty shows all', () => {
  assert.equal(search(recipes, '').length, recipes.length);
  assert.deepEqual(search(recipes, 'cancel approval').map((r) => r.id), ['revoke']);
  assert.ok(search(recipes, 'MANA').some((r) => r.id === 'mana'));
  assert.deepEqual(search(recipes, 'zzzz nothing'), []);
});

test('amounts: exact, no floats, plain refusals', () => {
  assert.equal(R.toUnits('2.5'), '250000000');
  assert.equal(R.toUnits('0.00000001'), '1');
  assert.equal(R.fromUnits('250000000'), '2.5');
  assert.equal(R.fromUnits(1n, 8), '0.00000001');
  for (const bad of ['', '1,5', '-1', '1e3', '0', 'abc']) assert.throws(() => R.toUnits(bad), bad);
});

test('addresses, short addresses, plain errors', () => {
  assert.equal(R.isGoodAddress(KOIN), true);
  assert.equal(R.isGoodAddress(`${KOIN.slice(0, -1)}J`), false);
  assert.equal(R.isGoodAddress('0xabc'), false);
  assert.equal(R.shortAddress(KOIN), '19GYj…HkK'.replace('…HkK', `…${KOIN.slice(-4)}`));
  assert.match(R.plainError(new Error('insufficient rc')), /Mana/);
  assert.match(R.plainError(new Error('insufficient balance')), /coins/);
  assert.match(R.plainError(new Error('invalid nonce')), /pending/);
  assert.match(R.plainError(new Error('User rejected')), /said no/);
  assert.match(R.plainError(new Error('Failed to fetch')), /node/);
});

test('a reverted receipt is never a success', () => {
  assert.throws(() => R.checkReceipt({ reverted: true, logs: ['nope'] }), /failed: nope/);
  assert.throws(() => R.checkReceipt(null), /No receipt/);
  const ok = { rc_used: '5' };
  assert.equal(R.checkReceipt(ok), ok);
});

test('retry: tries again with growing waits, then gives the last error', async (t) => {
  skipWaits(t);
  let n = 0;
  assert.equal(await R.withRetry(async () => { n += 1; if (n < 3) throw new Error('busy'); return 'ok'; }, 4), 'ok');
  assert.equal(n, 3);
  await assert.rejects(R.withRetry(async () => { throw new Error('down'); }, 1), /down/);
});

test('sign a message and find who signed it, with a key made just for this test', async () => {
  const signer = new Signer({ privateKey: randomBytes(32) });
  const sig = await R.signMessage(signer, 'I own this wallet');
  assert.equal(await R.signedBy('I own this wallet', sig), signer.getAddress());
  assert.notEqual(await R.signedBy('I own another wallet', sig), signer.getAddress());
  // Kondor may answer with base64url text instead of bytes: same result.
  const asText = { signMessage: async (m) => sig.length && (await signer.signMessage(m)).length && R.signMessage(signer, m) };
  assert.equal(await R.signMessage(asText, 'I own this wallet'), sig);
  await assert.rejects(R.signMessage({ signMessage: async () => new Uint8Array(3) }, 'x'), /did not return a signature/);
});

test('Kondor signer: the first shared account, or a plain error', async () => {
  const kondor = { getAccounts: async () => [{ address: KOIN }], getSigner: (a) => ({ a }) };
  assert.deepEqual(await R.kondorSigner(kondor), { a: KOIN });
  await assert.rejects(R.kondorSigner({ getAccounts: async () => [] }), /no account/);
});

test('Kondor signer: no kondor-js, or an extension that never answers, ends in a plain error', async () => {
  await assert.rejects(R.kondorSigner(null), /Load kondor-js/);
  await assert.rejects(R.kondorSigner({ getAccounts: () => new Promise(() => {}) }, 10), /installed and unlocked/);
});

test('is-mainnet: both spellings of the same chain id count, a test chain does not', async () => {
  const says = (id) => R.isMainnet({ getChainId: async () => id });
  assert.equal(await says('EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA=='), true);
  assert.equal(await says('EiBZK/GGVP0H/fXVAM3j6EAuz3+B+l3ejxRSewi7qIBfSA=='), true);
  assert.equal(await says('EiBZK/GGVP0H/fXVAM3j6EAuz3+B+l3ejxRSewi7qIBfSA'), true);
  assert.equal(await says('EiBnotmainnetnotmainnetnotmainnetnotmainnetAAAA=='), false);
  assert.equal(await says(undefined), false);
});

test('copy with what it uses: every helper once, and the result is a working module on its own', () => {
  for (const r of recipes) {
    const code = withHelpers(recipes, r.id);
    for (const o of recipes) {
      const times = code.split(`function ${o.name}(`).length - 1;
      assert.ok(times <= 1, `${r.id}: ${o.name} once`);
      if (new RegExp(`\\b${o.name}\\(`).test(code)) assert.equal(times, 1, `${r.id} needs ${o.name}`);
    }
  }
  assert.match(withHelpers(recipes, 'revoke'), /function revoke[\s\S]*function approve[\s\S]*function manaLimit/);
});

test('a write is never sent for a method the ABI does not have', async () => {
  await assert.rejects(R.callContract({ abi: { methods: {} } }, 'mint'), /no method "mint"/);
});

test('a write needs a signer, said in words', async () => {
  await assert.rejects(R.callContract({ abi: { methods: { mint: {} } } }, 'mint'), /with a signer/);
});

test('confirmed: a send that reverted in its block, or has no receipt, is never a success', async () => {
  const node = (receipts) => ({ wait: async () => ({ blockNumber: 9 }), getBlocks: async () => [{ receipt: { transaction_receipts: receipts } }] });
  assert.deepEqual(await R.confirmed(node([{ id: 'a', rc_used: '250000000' }]), 'a'), { id: 'a', block: 9, manaUsed: '2.5' });
  await assert.rejects(R.confirmed(node([{ id: 'a', reverted: true, logs: ['no'] }]), 'a'), /failed: no/);
  await assert.rejects(R.confirmed(node([{ id: 'b' }]), 'a'), /Maybe sent/);
});

test('Mana Station send: a wallet that changes the transaction it was given is caught, and nothing is sent', async () => {
  const signer = new Signer({ privateKey: randomBytes(32) });
  const sent = [];
  const provider = {
    readContract: async () => ({ result: utils.encodeBase64url(Uint8Array.from([8, 1])) }), // would_pay says ok: true
    getNextNonce: async () => utils.encodeBase64url(Uint8Array.from([56, 1])), getChainId: async () => utils.encodeBase64url(randomBytes(34)),
    sendTransaction: async (tx) => { sent.push(tx); return { transaction: tx }; },
    wait: async () => ({ blockNumber: 1 }), getBlocks: async () => [{ receipt: { transaction_receipts: [{ id: sent[0].id }] } }],
  };
  const ops = [{ call_contract: { contract_id: KOIN, entry_point: 1, args: '' } }];
  const wallet = (change) => ({ getAddress: () => signer.getAddress(), signTransaction: async (tx) => { change(tx); return Object.assign(tx, { signatures: ['x'] }); } });
  await assert.rejects(R.sendPaidByStation(provider, wallet((tx) => { tx.id = '0x1220ff'; }), KOIN, ops), /changed the transaction/);
  assert.equal(sent.length, 0);
  await R.sendPaidByStation(provider, wallet((tx) => { tx.header.rc_limit = '999'; }), KOIN, ops);
  assert.equal(sent[0].header.rc_limit, '200000000', 'our own transaction is sent, not the wallet\'s copy');
  assert.equal(sent[0].header.payee, signer.getAddress());
});

test('submit: the chain\'s no is an error, anything unclear is "maybe sent" with the id, and the plain line says so', async () => {
  const node = (message) => ({ sendTransaction: async () => { throw new Error(message); } });
  await assert.rejects(R.submit(node('{"error":"insufficient rc","code":-1}'), { id: '0xa' }), (e) => !e.sentId && /Mana/.test(R.plainError(e)));
  for (const m of ['fetch failed', 'undefined error', 'Bad gateway', '{"error":"Service Unavailable","code":503}']) {
    await assert.rejects(R.submit(node(m), { id: '0xa' }), (e) => e.sentId === '0xa' && /may have gone through \(transaction 0xa\)/.test(R.plainError(e)));
  }
  await assert.rejects(R.confirmed({ wait: async () => { throw new Error('Transaction not mined after 60000 ms'); } }, '0xa'), (e) => e.sentId === '0xa');
  assert.match(R.plainError(new Error(`{"error":"account '1ArcXyz' has insufficient balance","code":1}`)), /coins/);
});
