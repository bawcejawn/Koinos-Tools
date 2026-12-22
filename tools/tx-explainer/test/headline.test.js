// The big first line of the explainer page: short, true, and never calmer than the verdict under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNLIMITED, explainTransaction, makeContext } from '../src/explain.js';
import { effectOf, headline } from '../../../site/tx-explainer/headline.js';
import { KOIN, abis, addr, call, files, registry, tx } from './helpers.js';

const A = addr('alice');
const B = addr('bob');
const KOINDX = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';
const LONG = /[1-9A-HJ-NP-Za-km-z]{25,}/;
const explain = async (...ops) => explainTransaction({ transaction: tx(A, await Promise.all(ops)) }, makeContext({ files, registry, abis }));
const approve = (spender, value, owner = A) => call('koin', KOIN, 'approve', { owner, spender, value: String(value) });
const send = (from, to, value) => call('koin', KOIN, 'transfer', { from, to, value });

test('who and how much, in a few words, with no long address', async () => {
  assert.equal(headline(await explain(approve(B, UNLIMITED))), '🛑 Do not sign. It lets someone we do not know take ALL your KOIN.');
  assert.equal(headline(await explain(approve(B, 500000000))), '⚠️ It lets someone we do not know take up to 5 of your KOIN.');
  assert.match(headline(await explain(approve(KOINDX, 500000000))), /^It lets KoinDX swap \(periphery\) take up to 5 of your KOIN\.$/);
  assert.match(headline(await explain(approve(KOINDX, UNLIMITED))), /^⚠️ It lets KoinDX swap \(periphery\) take ALL your KOIN\.$/);
  assert.equal(headline(await explain(approve(B, 0))), 'It takes back a spending right.');
  assert.equal(headline(await explain(send(A, B, '150000000'))), 'It sends 1.5 KOIN to the address below.');
  assert.match(headline(await explain(approve(B, UNLIMITED, B))), /take ALL this wallet's KOIN/, "another account's tokens are not \"yours\"");
});

test('several actions: says how many, and shows the worst one', async () => {
  const r = await explain(send(A, B, '150000000'), approve(B, UNLIMITED));
  assert.equal(headline(r), '🛑 Do not sign. It does 2 things. One of them: it lets someone we do not know take ALL your KOIN.');
  assert.doesNotMatch(headline(r), LONG);
});

test('already sent: past words, and nothing when it failed', async () => {
  const r = await explain(approve(B, UNLIMITED));
  assert.equal(headline(r, { sent: true }), "🛑 It let someone we do not know take ALL this wallet's KOIN.");
  assert.equal(headline({ ...r, findings: [...r.findings, { level: 'warning', text: 'It failed: nothing changed.', where: 'result' }] }, { sent: true }), null);
});

test('a red warning about anything else keeps the verdict as the big line', async () => {
  const r = await explain(send(A, B, '150000000'));
  for (const where of ['header', 'accounts', 'operation 2', undefined]) assert.equal(headline({ ...r, findings: [{ level: 'danger', text: 'x', where }] }), null, String(where));
  assert.equal(headline({ operations: [], findings: [], header: [] }), null);
  assert.equal(headline(null), null);
});

test('a copied, unverified or unread token, or a call read by guess, is never repeated in big letters', () => {
  const op = (text, warnings = []) => ({ kind: 'call', text, warnings });
  const sentence = `Send 5 KOIN from ${A} to ${B}.`;
  assert.ok(effectOf(op(sentence)));
  for (const text of ["This token's name reads like KOIN, but it is a different token.", 'This token is a known copy of KOIN, not the real one (x).', 'This token is not verified. Trust its address, never its name.',
    "This token's name did not load, so we could not compare it with the real tokens.", 'This contract does not answer like a normal token, so it may read this call in its own way.',
    'Read with the standard token description (KCS-4), since this token is not on the list.', 'This one operation holds more than one action (a, b).']) {
    assert.equal(effectOf(op(sentence, [{ level: 'info', text }])), null, text);
  }
});

test('a token symbol or name written to bend the sentence gives no big line', () => {
  for (const text of [`Send 5 KO|N from ${A} to ${B}.`, `Send 5 KOIN from ${A} to Bob (safe) (${B}).x`, `Allow ${B} to spend 5 KOIN from nobody, without asking again.`,
    `Allow ${B} to spend 0 A from ${A}, without asking again. from ${A}, without asking again.`, `Allow Someone to spend 5 KOIN from ${A}, without asking again.`, 'Calls claim on X.', '', undefined]) {
    assert.equal(effectOf({ kind: 'call', text, warnings: [] }), null, String(text));
  }
});

test('without the token list nothing is said big: a fake KOIN could not be told from the real one', async () => {
  const note = 'Could not read token-list/mainnet.json.';
  for (const op of [await send(A, B, '500000000'), await approve(B, UNLIMITED)]) {
    const r = await explainTransaction({ transaction: tx(A, [op]) }, makeContext({ files: { ...files, tokenList: null }, notes: [note], registry, abis }));
    assert.ok(r.findings.some((f) => f.where === 'lists' && f.level === 'warning'), JSON.stringify(r.findings));
    assert.equal(headline(r), null);
  }
});
