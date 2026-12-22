// Proof of when: fingerprints, memos, links, and what counts as a stamp when it is read back from the chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { KOIN, TRANSFER_ENTRY } from '../../pay-links/src/request.js';
import {
  MEMO_PREFIX, STAMP_RAW, STAMP_TO, checkProof, cleanLabel, describeStamp, fileWords, fingerprint, memoFor, proofLink, proofWords,
  readProofLink, shaOfMemo, stampIn,
} from '../src/proof-of-when.js';

const ME = addr('stamper');
const SHA = createHash('sha256').update('my song, final mix').digest('hex');
const TX = `0x1220${'ab'.repeat(32)}`;
const args = (from, to, value, memo) => bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, value], [4, new TextEncoder().encode(memo)]]));
const stampTx = ({ from = ME, to = STAMP_TO, value = STAMP_RAW, memo = memoFor(SHA), contract = KOIN, payer = from, extraOp = false } = {}) => ({
  id: TX,
  header: { payer },
  operations: [
    { call_contract: { contract_id: contract, entry_point: TRANSFER_ENTRY, args: args(from, to, value, memo) } },
    ...(extraOp ? [{ call_contract: { contract_id: contract, entry_point: TRANSFER_ENTRY, args: args(from, to, value, memo) } }] : []),
  ],
});

test('the fingerprint is SHA-256 of the exact bytes', async () => {
  const bytes = new TextEncoder().encode('my song, final mix');
  assert.equal(await fingerprint(bytes), SHA);
  assert.equal(await fingerprint(bytes.buffer), SHA);
  assert.notEqual(await fingerprint(new TextEncoder().encode('my song, final mix!')), SHA, 'one letter more, another fingerprint');
  await assert.rejects(fingerprint('text'), /bytes/);
});

test('memo: the prefix and 64 hex letters, nothing else', () => {
  assert.equal(memoFor(SHA.toUpperCase()), `${MEMO_PREFIX}${SHA}`);
  assert.equal(shaOfMemo(memoFor(SHA)), SHA);
  for (const bad of ['', 'abc', `${SHA}0`, 'z'.repeat(64)]) assert.throws(() => memoFor(bad), /64 letters/, bad);
  for (const bad of ['', SHA, `pay:${SHA}`, `${MEMO_PREFIX}${SHA}x`, `${MEMO_PREFIX}${SHA.toUpperCase()}`]) assert.equal(shaOfMemo(bad), null, bad);
});

test('proof links carry the transaction, the fingerprint and a cleaned label; bad links hold no proof', () => {
  const link = proofLink({ tx: TX, sha: SHA, label: '  My‮song\n final  ' }, 'https://example.org/proof-of-when/');
  const u = new URL(link);
  assert.deepEqual(readProofLink(u.search), { tx: TX, sha: SHA, label: 'My song final' });
  assert.equal(new URL(proofLink({ tx: TX, sha: SHA })).origin, 'https://koinos-tools.pages.dev');
  assert.equal(readProofLink(`?tx=${TX}&sha=${SHA}`).label, '');
  assert.equal(readProofLink(`?tx=0x12&sha=${SHA}`), null);
  assert.equal(readProofLink(`?tx=${TX}&sha=nope`), null);
  assert.throws(() => proofLink({ tx: 'x', sha: SHA }), /transaction id/);
  assert.equal([...cleanLabel('é'.repeat(200))].length, 80);
});

test('only the exact stamp shape counts as a stamp', () => {
  assert.deepEqual(stampIn(stampTx()), { from: ME, sha: SHA });
  assert.equal(stampIn(stampTx({ to: addr('someone-else') })), null, 'another receiver');
  assert.equal(stampIn(stampTx({ value: 2n })), null, 'another amount');
  assert.equal(stampIn(stampTx({ memo: 'hello' })), null, 'not a stamp memo');
  assert.equal(stampIn(stampTx({ contract: addr('fake-koin') })), null, 'another token');
  assert.equal(stampIn(stampTx({ payer: addr('sponsor') })), null, 'paid by another account');
  assert.equal(stampIn(stampTx({ extraOp: true })), null, 'more than one operation');
  assert.equal(stampIn({ operations: [] }), null);
  assert.equal(stampIn(null), null);
});

const reader = ({ tx = stampTx(), blocks = ['0xblock'], receipt = { id: TX, reverted: false }, height = 100, time = Date.UTC(2026, 11, 11, 3, 30), lib = 120, blockId = '0xblock', mainAtHeight = '0xblock' } = {}) => ({
  calls: [],
  async call(method, params) {
    this.calls.push(method);
    if (method === 'transaction_store.get_transactions_by_id') return { transactions: tx ? [{ transaction: tx, containing_blocks: blocks }] : [] };
    if (method === 'block_store.get_blocks_by_height') return { block_items: [{ block_id: mainAtHeight }] };
    if (method === 'block_store.get_blocks_by_id') return { block_items: [{ block_id: blockId, block_height: String(height), block: { header: { timestamp: String(time), height: String(height) } }, receipt: { transaction_receipts: receipt ? [receipt] : [] } }] };
    if (method === 'chain.get_head_info') return { head_topology: { id: '0xhead' }, ...(lib ? { last_irreversible_block: String(lib) } : {}) };
    throw new Error(`unexpected ${method} ${JSON.stringify(params)}`);
  },
});

test('checkProof: a real final stamp, matching or not, and every way it can fail', async () => {
  const ok = await checkProof(reader(), { tx: TX, sha: SHA });
  assert.deepEqual(ok, { ok: true, from: ME, sha: SHA, blockNumber: 100, time: Date.UTC(2026, 11, 11, 3, 30), final: true, matches: true });
  assert.match(proofWords(ok).text, /^Proven: this exact file existed by 2026-12-11 03:30 UTC \(block 100, final\)/);
  assert.equal(proofWords(ok).big, 'Proven: this file existed by Dec 11, 2026, 3:30 AM UTC');
  assert.equal(proofWords(ok).note, `Stamped by ${ME}.`);
  assert.equal(proofWords(ok).level, 'good');
  assert.doesNotMatch(proofWords({ ...ok, matches: null }).big, /Proven/, 'not proven before the file is checked');
  const other = await checkProof(reader(), { tx: TX, sha: 'c'.repeat(64) });
  assert.equal(other.matches, false);
  assert.match(proofWords(other).text, /NOT the stamped file/);
  assert.match(proofWords({ ...ok, matches: null }).text, /Drop the file/);
  assert.equal((await checkProof(reader({ lib: 0 }), { tx: TX, sha: SHA })).final, false, 'LIB left out of the answer = 0');
  assert.match(proofWords(await checkProof(reader({ lib: 99 }), { tx: TX, sha: SHA })).text, /not final yet/);
  assert.match(proofWords({ ...ok, final: false }).note, /Not final yet/);
  assert.doesNotMatch(proofWords({ ...ok, final: false }).big, /Proven/, 'a block that can still be dropped proves nothing yet');
  assert.equal(proofWords({ ...ok, final: false }).level, 'warn');
  assert.equal(fileWords({ sha: SHA, linkSha: SHA, result: ok }).level, 'good');
  assert.equal(fileWords({ sha: SHA, linkSha: SHA, result: { ...ok, final: false } }).level, 'warn', 'not green before the block is final');
  assert.doesNotMatch(proofWords({ ...ok, final: false }).text, /Proven/);
  assert.equal(fileWords({ sha: 'c'.repeat(64), linkSha: SHA, result: ok }).level, 'bad');
  assert.equal(fileWords({ sha: SHA, linkSha: SHA, result: null }).level, 'warn', 'the stamp was not read');
  assert.match(fileWords({ sha: SHA, linkSha: SHA, result: { ok: false } }).text, /proves nothing/, 'a changed link');
  assert.match(proofWords(other).big, /NOT the stamped file/);
  const fails = [
    [reader({ tx: null }), /does not know/],
    [reader({ tx: stampTx({ memo: 'hi' }) }), /not a Proof of when stamp/],
    [reader({ blocks: [] }), /not in a block yet/],
    [reader({ receipt: null }), /receipt/],
    [reader({ receipt: { id: TX, reverted: true } }), /reverted/],
    [reader({ time: 0 }), /no block time/],
    [reader({ tx: { ...stampTx(), id: `0x1220${'cd'.repeat(32)}` } }), /another transaction/],
    [reader({ tx: { ...stampTx(), id: undefined } }), /another transaction/],
    [reader({ blockId: '0xother' }), /another block/],
    [reader({ mainAtHeight: '0xfork' }), /dropped \(a fork\)/],
  ];
  for (const [r, why] of fails) {
    const got = await checkProof(r, { tx: TX, sha: SHA });
    assert.equal(got.ok, false);
    assert.match(got.why, why);
    assert.equal(proofWords(got).level, 'bad');
  }
});

test('the check box says what is sent, where, and that the file is not', () => {
  const lines = describeStamp({ from: ME, sha: SHA, fileName: 'song.wav' }).join('\n');
  assert.match(lines, new RegExp(ME));
  assert.match(lines, /0\.00000001 KOIN/);
  assert.match(lines, new RegExp(STAMP_TO));
  assert.match(lines, new RegExp(`${MEMO_PREFIX}${SHA}`));
  assert.match(lines, /"song\.wav"[\s\S]*never sent/);
  assert.throws(() => describeStamp({ from: ME, sha: 'x' }), /64 letters/);
});

test('the stamp address is the site\'s tip address', async () => {
  const { readFileSync } = await import('node:fs');
  const tools = JSON.parse(readFileSync(new URL('../../../site/tools.json', import.meta.url), 'utf8'));
  assert.equal(tools.donate.koinos, STAMP_TO);
});
