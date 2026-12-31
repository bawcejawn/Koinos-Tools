// Contract safety check (item 68): the five answers, from the live code and this site's contract audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReader, bytesField, base58Decode, bytesToBase64url, concatBytes, uint64Field, decodeContractMetadata } from '../../kit/src/chain-read.js';
import { indexAudit } from '../../contract-audit/src/lookup.js';
import { listAlerts } from '../src/alerts.js';
import { checkAddress, checkContract, changeAnswer, verdictLine, QUESTIONS } from '../src/contract-safety.js';

const auditFile = JSON.parse(readFileSync(new URL('../../../site/known-contracts/code-audit.json', import.meta.url), 'utf8'));
const audit = indexAudit(auditFile);
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const EGG = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC'; // a KoinCity token: minted once at launch, sealed
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh'; // its bridge can mint more
const POOL = '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis';
const shaOf = (address) => audit.byAddress.get(address).codeSha256;
const live = (codeSha256, switches = {}, system = false) => ({ exists: true, codeSha256, system, switches: { authorizesCallContract: false, authorizesTransactionApplication: false, authorizesUploadContract: false, ...switches } });
const answer = (r, id) => r.questions.find((q) => q.id === id);

// get_contract_metadata's answer bytes, the way a node sends them.
function metadataBytes(sha, { system = false, call = false, tx = false, upload = false, multihash = true } = {}) {
  const hash = Uint8Array.from(Buffer.from(sha, 'hex'));
  const inner = concatBytes(
    bytesField(1, multihash ? concatBytes(Uint8Array.from([0x12, 0x20]), hash) : hash),
    system ? uint64Field(2, 1) : new Uint8Array(), call ? uint64Field(3, 1) : new Uint8Array(),
    tx ? uint64Field(4, 1) : new Uint8Array(), upload ? uint64Field(5, 1) : new Uint8Array(),
  );
  return bytesField(1, inner);
}

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('a name one letter off a verified token is said, as a warning', () => {
  const tokenList = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const result = { address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', kind: 'contract', codeSha256: 'ab'.repeat(32) };
  assert.deepEqual(listAlerts(result, { tokenList }, { symbol: 'vUSOT' }).map((a) => [a.level, /almost vUSDT, but it is a different token/.test(a.text)]), [['warning', true]]);
  assert.deepEqual(listAlerts(result, { tokenList }, { symbol: 'GOLD' }), []);
});

test('a token whose code can mint: a red Yes, and the code-change answer from the live switches', () => {
  const r = checkContract({ address: VUSDT, live: live(shaOf(VUSDT)), memory: { codeSha256: shaOf(VUSDT), uploads: 2 }, audit });
  assert.equal(r.kind, 'contract');
  assert.equal(answer(r, 'mint').answer, 'yes');
  assert.deepEqual(answer(r, 'mint').functions.length > 0, true);
  assert.equal(answer(r, 'pause').answer, 'no');
  assert.equal(answer(r, 'change').answer, 'key');
  assert.equal(r.level, 'watch');
  assert.match(verdictLine(r), /Careful: someone can make more coins/);
  assert.deepEqual(r.questions.map((q) => q.id), QUESTIONS.map((q) => q.id));
});

test('a sealed KoinCity token: made its coins once, and nobody can replace its code', () => {
  const r = checkContract({ address: EGG, live: live(shaOf(EGG), { authorizesUploadContract: true }), memory: { codeSha256: shaOf(EGG), uploads: 1 }, audit });
  assert.equal(answer(r, 'mint').answer, 'once');
  assert.match(answer(r, 'mint').words, /once, at launch/);
  assert.equal(answer(r, 'change').answer, 'never');
  assert.match(answer(r, 'change').words, /Nobody can replace it/);
  assert.equal(r.level, 'ok');
  assert.match(verdictLine(r), /nobody can replace its code/);
  // Without the switch the key holder can still upload: the hand-read code no longer decides.
  const keyed = checkContract({ address: EGG, live: live(shaOf(EGG)), audit });
  assert.equal(answer(keyed, 'change').answer, 'key');
  assert.match(verdictLine(keyed), /can still be changed/);
  // A switch on, but code with an authorize function: its own rules.
  assert.equal(changeAnswer({ switches: { authorizesUploadContract: true } }, { codeRead: true, powers: [{ id: 'self-upgrade' }] }).answer, 'contract');
  assert.equal(changeAnswer({ switches: { authorizesUploadContract: true } }).answer, 'contract');
});

test('BUN and FLOUR: nobody can replace their code, and coins come only from airdrop claims', () => {
  for (const symbol of ['BUN', 'FLOUR']) {
    const f = auditFile.families.find((x) => x.symbols?.includes(symbol) && x.project === 'Koinos Tools');
    const r = checkContract({ address: f.addresses[0], live: live(f.codeSha256, { authorizesCallContract: true, authorizesTransactionApplication: true, authorizesUploadContract: true }), audit });
    assert.equal(answer(r, 'change').answer, 'never', symbol);
    assert.notEqual(answer(r, 'mint').answer, 'yes', symbol);
    assert.equal(r.level, 'ok', symbol);
    assert.match(verdictLine(r), /only claims of its fixed airdrops/, symbol);
  }
});

test('a staking pool that can be paused', () => {
  const r = checkContract({ address: POOL, live: live(shaOf(POOL)), audit });
  assert.equal(answer(r, 'pause').answer, 'yes');
  assert.equal(answer(r, 'change').answer, 'key');
  assert.match(verdictLine(r), /pause it/);
});

test('KOIN: a system contract, changed only by a governance vote', () => {
  const r = checkContract({ address: KOIN, live: live(shaOf(KOIN), {}, true), audit });
  assert.equal(answer(r, 'change').answer, 'governance');
  assert.ok(!r.notes.some((n) => /smart wallet/.test(n)));
  assert.match(changeAnswer({ system: true }).words, /governance vote/);
});

test('KOIN as it runs since December 2026: read, nobody mints at will, no "Careful"', () => {
  const r = checkContract({ address: KOIN, live: live(shaOf(KOIN), {}, true), audit });
  assert.equal(shaOf(KOIN).slice(0, 8), '7b10301a');
  assert.equal(r.level, 'ok');
  assert.equal(answer(r, 'mint').answer, 'normal');
  assert.match(verdictLine(r), /part of Koinos itself\. No person can make its coins directly \(only Koinos system code can, such as block rewards and the KOIN claim\)/);
  // The same code at another address is a copy: its coins are not proven, and it never reads as Koinos itself.
  const copy = checkContract({ address: EGG, live: live(shaOf(KOIN)), audit });
  assert.equal(copy.supplyUnproven, true);
  assert.match(verdictLine(copy), /can't confirm how this token was set up/);
});

test('KOIN with new code our audit has not read: says it is part of Koinos, not "send only what you can lose"', () => {
  // Live 2026-12-16: real KOIN ran code eb38ea47 (replaced by a governance vote), newer than our audit.
  const r = checkContract({ address: KOIN, live: live('e'.repeat(64), {}, true), audit });
  assert.equal(r.level, 'unknown');
  assert.equal(r.system, true);
  assert.match(verdictLine(r), /part of Koinos itself/);
  assert.doesNotMatch(verdictLine(r), /send only what you can lose/);
  // An ordinary contract we have not read keeps the warning.
  assert.match(verdictLine(checkContract({ address: EGG, live: live('e'.repeat(64)), audit })), /send only what you can lose/);
});

test('a plain wallet is not a contract', () => {
  const r = checkContract({ address: EGG, live: { exists: false }, audit });
  assert.equal(r.kind, 'wallet');
  assert.deepEqual(r.questions, []);
  assert.match(verdictLine(r), /plain wallet/);
});

test('code we have not read, or no audit at all, is Unknown, never safe', () => {
  const unknownSha = 'f'.repeat(64);
  const r = checkContract({ address: EGG, live: live(unknownSha), memory: { codeSha256: shaOf(EGG), uploads: 3 }, audit });
  assert.equal(r.level, 'unknown');
  for (const id of ['mint', 'pause', 'block', 'withdraw']) assert.equal(answer(r, id).answer, 'unknown');
  assert.ok(r.changedSinceAudit);
  assert.ok(r.notes.some((n) => /changed since our whole-chain scan/.test(n)));
  assert.ok(r.notes.some((n) => /not in our audit yet/.test(n)));
  assert.ok(r.notes.some((n) => /replaced 2 times/.test(n)));
  assert.match(verdictLine(r), /could not read/);
  const none = checkContract({ address: EGG, live: live(shaOf(EGG)), audit: null });
  assert.equal(none.level, 'unknown');
  assert.match(answer(none, 'mint').words, /did not load/);
  // A family whose code was never read stays unknown too.
  const unread = auditFile.families.find((f) => !f.codeRead);
  if (unread) assert.equal(checkContract({ address: unread.addresses[0], live: live(unread.codeSha256), audit }).level, 'unknown');
});

test('hidden functions make it a watch, and a smart wallet is noted', () => {
  const fam = { codeSha256: 'e'.repeat(64), codeRead: true, level: 'watch', powers: [], hidden: ['secret_drain'], unnamed: 0, members: 1, name: 'x', kind: 'contract', confidence: 'unknown', addresses: [EGG] };
  const r = checkContract({ address: EGG, live: live(fam.codeSha256, { authorizesCallContract: true }), audit: indexAudit({ families: [fam] }) });
  assert.equal(r.level, 'watch');
  assert.ok(r.notes.some((n) => /secret_drain/.test(n)));
  assert.ok(r.notes.some((n) => /smart wallet/.test(n)));
  assert.match(verdictLine(r), /do not show/);
});

test('a name an address list gave is not shown for a copy of that code elsewhere', () => {
  const fam = auditFile.families.find((f) => f.confidence === 'known' && f.namedBy === 'address');
  if (!fam) return;
  const r = checkContract({ address: '1NotTheSameAddressAtAllxxxxxxxxxx', live: live(fam.codeSha256), audit });
  assert.equal(r.name, null);
});

test('metadata decoding: multihash or bare hash, switches, and no contract', () => {
  const sha = shaOf(EGG);
  assert.deepEqual(decodeContractMetadata(metadataBytes(sha, { upload: true })), live(sha, { authorizesUploadContract: true }));
  assert.deepEqual(decodeContractMetadata(metadataBytes(sha, { multihash: false, system: true, call: true })), live(sha, { authorizesCallContract: true }, true));
  assert.deepEqual(decodeContractMetadata(new Uint8Array()), { exists: false });
  assert.deepEqual(decodeContractMetadata(bytesField(1, bytesField(1, new Uint8Array()))), { exists: false });
  assert.throws(() => decodeContractMetadata(bytesField(1, bytesField(1, Uint8Array.from([1, 2, 3])))), /unknown format/);
});

test('checkAddress: one read-only system call, the address sent padded', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({ 'chain.invoke_system_call': { value: bytesToBase64url(metadataBytes(shaOf(EGG))) } }, calls) });
  const r = await checkAddress(reader, ` ${EGG} `, { audit, memoryIndex: new Map([[EGG, { codeSha256: shaOf(EGG), uploads: 1 }]]) });
  assert.equal(r.address, EGG);
  assert.equal(answer(r, 'mint').answer, 'once');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'chain.invoke_system_call');
  assert.equal(calls[0].params.id, 112);
  assert.equal(calls[0].params.args.length % 4, 0);
  assert.deepEqual(Buffer.from(calls[0].params.args, 'base64url').subarray(2), Buffer.from(base58Decode(EGG)));
  // A node that knows no contract at that address.
  const empty = createReader({ fetch: fakeFetch({ 'chain.invoke_system_call': {} }) });
  assert.equal((await checkAddress(empty, EGG, { audit })).kind, 'wallet');
});

test('the kit refuses every system call but the read-only ones', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({ 'chain.invoke_system_call': {} }, calls) });
  await assert.rejects(reader.call('chain.invoke_system_call', { id: 2, args: '' }), /read-only system calls/);
  await assert.rejects(reader.call('chain.invoke_system_call', { name: 'get_contract_address', args: '' }), /read-only system calls/);
  await assert.rejects(reader.call('chain.invoke_system_call', { id: 112, name: 'apply_upload_contract_operation', args: '' }), /read-only system calls/);
  await assert.rejects(reader.call('chain.invoke_system_call', {}), /read-only system calls/);
  assert.equal(calls.length, 0);
});

test('a typo in the address is caught before any request', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch({}, calls) });
  await assert.rejects(checkAddress(reader, `${EGG.slice(0, -1)}J`), /typo/);
  await assert.rejects(checkAddress(reader, 'hello'), /not a Koinos address/);
  assert.equal(calls.length, 0);
});

test('code that makes its coins once, at an address we have not seen set up: the supply is not called certain', () => {
  const sealed = { authorizesUploadContract: true };
  const seen = checkContract({ address: EGG, live: live(shaOf(EGG), sealed), memory: { codeSha256: shaOf(EGG), uploads: 1 }, audit });
  assert.equal(seen.supplyUnproven, false);
  assert.doesNotMatch(verdictLine(seen), /can't confirm/);
  const unseen = checkContract({ address: POOL, live: live(shaOf(EGG), sealed), audit });
  assert.equal(unseen.supplyUnproven, true);
  assert.match(verdictLine(unseen), /can't confirm how this token was set up/);
  assert.match(unseen.notes.join(' '), /don't treat its supply as certain/);
  const replaced = checkContract({ address: EGG, live: live(shaOf(EGG), sealed), memory: { codeSha256: shaOf(EGG), uploads: 2 }, audit });
  assert.equal(replaced.supplyUnproven, true);
});

test('an upgraded contract whose new fingerprint chain memory could not read counts as changed; a new one does not', () => {
  const seen = (uploads) => checkContract({ address: EGG, live: live(shaOf(EGG)), memory: { codeSha256: null, uploads }, audit }).changedSinceAudit;
  assert.equal(seen(2), true);
  assert.equal(seen(1), false);
});
