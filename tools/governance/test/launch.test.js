// System upgrades proposed through the code launcher: decoding, reading the saved code, plain words,
// twin proposals, block producer vote lines and the reviewed notes file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Writer, fromBase58, fromBase64, toBase64url, toHex } from '../src/proto.js';
import {
  CODE_LAUNCHER, CODE_STORE, MAX_CODE_READS, decodeStoredCode, describeOperation, encodeGetBytecode, headline, meaning, launchOf, readLaunchedCode, sameChanges, summarize,
  twinsOf, voteConfig, votesPct,
} from '../src/governance.js';
import { issueBody, report } from '../src/cli.js';
import { NOTES_STANDARD, noteFor, validateNotes } from '../src/notes.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const POB = '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv';
const id = (n) => `0x1220${n.toString(16).padStart(2, '0').repeat(32)}`;
const head = { height: 1_000_000, headTime: Date.UTC(2026, 11, 5) };
const text = (s) => new TextEncoder().encode(s);

function launchArgs(name, target) {
  const w = new Writer();
  w.bytes(1, typeof name === 'string' ? text(name) : name);
  if (target) w.bytes(2, fromBase58(target));
  return toHex(w.finish());
}
const launch = (name, target, extra = {}) => ({ type: 'call_contract', contractId: CODE_LAUNCHER.address, entryPoint: CODE_LAUNCHER.uploadContract, args: launchArgs(name, target), ...extra });
const proposal = (n, operations, extra = {}) => ({ id: id(n), status: 'pending', voteStartHeight: 1_100_000, voteTally: 0, voteThreshold: 241_920, updatesGovernance: false, fee: '1000000000', operations, ...extra });

function stored({ name = 'koin2', code = new Uint8Array([1, 2, 3, 4]), abi = '{"methods":{"transfer":{},"name":{},"mint":{}}}' } = {}) {
  const w = new Writer();
  w.bytes(1, text(name));
  w.bytes(2, code);
  w.bytes(3, text(abi));
  return w.finish();
}

test('launchOf: reads the code name and target of a code launcher call, and nothing else', () => {
  // Same size as the real mainnet proposal (34 bytes of arguments for koin2).
  const op = launch('koin2', KOIN);
  assert.equal((op.args.length - 2) / 2, 34);
  assert.deepEqual(launchOf(op), { codeName: 'koin2', target: KOIN });
  assert.equal(launchOf({ ...op, contractId: KOIN }), null, 'another contract');
  assert.equal(launchOf({ ...op, entryPoint: 1 }), null, 'another entry point');
  assert.equal(launchOf({ type: 'upload_contract', contractId: KOIN }), null);
  assert.equal(launchOf(launch('<script>', KOIN)), null, 'names are plain text only');
  assert.equal(launchOf(launch('a'.repeat(65), KOIN)), null);
  assert.equal(launchOf(launch(new Uint8Array([0xff, 0xfe]), KOIN)), null, 'not UTF-8');
  assert.equal(launchOf(launch('koin2', null)), null, 'no target');
  assert.equal(launchOf({ ...op, args: '0x0aff' }), null, 'broken arguments');
});

test('decodeStoredCode: size, code and the function names of its saved ABI (plain JSON only)', () => {
  const s = decodeStoredCode(stored());
  assert.equal(s.size, 4);
  assert.deepEqual(s.methods, ['mint', 'name', 'transfer']);
  assert.equal(decodeStoredCode(stored({ abi: 'not json' })).methods, null);
  assert.equal(decodeStoredCode(stored({ abi: '{"methods":{"<img src=x>":{}}}' })).methods, null, 'hostile names are dropped');
  assert.equal(decodeStoredCode(stored({ abi: '{"methods":[1,2]}' })).methods, null);
  assert.throws(() => decodeStoredCode(stored({ code: new Uint8Array(0) })), /no code/);
  assert.equal(toBase64url(encodeGetBytecode('koin2')), 'CgVrb2luMg==', 'get_bytecode arguments: { name }');
});

test('readLaunchedCode reads each saved code once, read only, from the code store', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const name = new TextDecoder().decode(fromBase64(body.params.args).slice(2));
    if (name === 'missing') return new Response(JSON.stringify({ error: { message: 'bytecode missing does not exist' } }));
    return new Response(JSON.stringify({ result: { result: toBase64url(stored({ name })) } }));
  };
  const proposals = [proposal(1, [launch('koin2', KOIN), launch('pob3', POB)]), proposal(2, [launch('pob3', POB), launch('koin2', KOIN), launch('missing', KOIN)])];
  const got = await readLaunchedCode('https://n.example', proposals, { fetchImpl });
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.method, 'chain.read_contract');
    assert.equal(c.params.contract_id, CODE_STORE.address);
    assert.equal(c.params.entry_point, CODE_STORE.getBytecode);
  }
  assert.equal(got.koin2.sha256, createHash('sha256').update(Buffer.from([1, 2, 3, 4])).digest('hex'));
  assert.equal(got.koin2.size, 4);
  assert.match(got.missing.error, /does not exist/);
  assert.deepEqual(await readLaunchedCode('https://n.example', [proposal(3, [])], { fetchImpl }), {});
  calls.length = 0;
  const many = proposal(4, Array.from({ length: 50 }, (_, i) => launch(`code${i}`, KOIN)));
  assert.equal(Object.keys(await readLaunchedCode('https://n.example', [many], { fetchImpl })).length, MAX_CODE_READS);
  assert.equal(calls.length, MAX_CODE_READS, 'a proposal naming many codes cannot make the page read them all');
});

test('plain words for a system upgrade: what is replaced, by which saved code, and what differs', () => {
  const names = { [KOIN]: 'KOIN token', [POB]: 'Proof of Burn' };
  const op = launch('koin2', KOIN);
  const sha = 'ab'.repeat(32);
  const d = describeOperation(op, { names, known: { [KOIN]: 'cd'.repeat(32) }, launched: { koin2: { size: 65250, sha256: sha, methods: ['mint', 'name', 'transfer'] } }, currentMethods: { [KOIN]: ['burn', 'name', 'transfer'] } });
  assert.equal(d.title, `Replace the code of KOIN token (${KOIN})`);
  assert.match(d.details.join(' '), /saved as "koin2"/);
  assert.match(d.details.join(' '), new RegExp(`65,250 bytes, fingerprint \\(sha256\\) ${sha}`));
  assert.match(d.details.join(' '), /different from the code the contract runs now \(cdcdcdcdcdcd…\)/);
  assert.match(d.details.join(' '), /adds mint and leaves out burn, compared with today's/);
  const same = describeOperation(op, { known: { [KOIN]: sha }, launched: { koin2: { size: 1, sha256: sha, methods: ['name'] } }, currentMethods: { [KOIN]: ['name'] } });
  assert.match(same.details.join(' '), /same code the contract runs now/);
  assert.match(same.details.join(' '), /ABI saved with it lists the same functions as today/);
  assert.match(describeOperation(op, { launched: { koin2: { error: 'timeout' } } }).details.join(' '), /could not be read just now \(timeout\)/);
  assert.match(summarize(proposal(1, [launch('koin2', KOIN), launch('pob3', POB)]), { names }), /^Upgrade 2 system contracts: install new code for KOIN token and Proof of Burn\.$/);
  assert.equal(headline(proposal(1, [launch('koin2', KOIN)])), 'Replace the code of one contract');
  assert.equal(headline(proposal(1, [launch('koin2', KOIN), launch('pob3', POB)])), 'Replace the code of 2 contracts');
  const leave = { type: 'set_system_contract', contractId: KOIN, systemContract: false };
  assert.equal(headline({ operations: [leave] }), 'Take a contract out of the chain itself');
  assert.equal(headline({ operations: [{ ...leave, systemContract: true }] }), 'Make a contract part of the chain itself');
  assert.match(meaning({ operations: [leave] }), /loses the special powers/);
  assert.match(meaning({ operations: [{ ...leave, systemContract: true }] }), /who wrote it/);
  assert.equal(meaning({ operations: [leave, launch('koin2', KOIN)] }), '', 'a mixed proposal gets no one-line meaning');
  assert.equal(meaning({ operations: [{ type: 'new_kind' }] }), '');
  assert.equal(headline({ operations: [leave, launch('koin2', KOIN)] }), '2 changes to Koinos at once');
  assert.equal(headline({ operations: [{ type: 'new_kind' }] }), 'One action this page does not know');
  assert.equal(headline({ operations: [{ type: 'set_system_call', callId: 1 }] }), 'Change how one built-in job of the chain works');
  assert.match(summarize(proposal(1, [launch('koin2', KOIN)]), { names }), /^Upgrade one system contract: install new code for KOIN token\./);
});

test('twins: two proposals with the same changes in another order are flagged; different ones are not', () => {
  const a = proposal(1, [launch('koin2', KOIN), launch('pob3', POB)]);
  const b = proposal(2, [launch('pob3', POB), launch('koin2', KOIN)]);
  const c = proposal(3, [launch('pob4', POB), launch('koin2', KOIN)]);
  assert.ok(sameChanges(a, b));
  assert.ok(!sameChanges(a, c));
  assert.ok(!sameChanges(proposal(4, []), proposal(5, [])), 'empty proposals are not twins');
  assert.deepEqual(twinsOf([a, b, c]), { [id(1)]: [id(2)], [id(2)]: [id(1)], [id(3)]: [] });
});

test('voteConfig: the exact lines a block producer adds to vote yes', () => {
  assert.equal(voteConfig([id(1)]), `approve-proposals:\n  - "${id(1)}"`);
  assert.equal(voteConfig([id(1), 'junk', id(2)]).split('\n').length, 3, 'bad ids are left out');
  assert.throws(() => voteConfig(['0x12']), /no proposal id/);
});

test('notes: the shipped file is valid and names the two live upgrade proposals; mistakes are found', () => {
  const notes = JSON.parse(readFileSync(new URL('../../../site/governance/notes.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateNotes(notes), []);
  assert.equal(notes.standard, NOTES_STANDARD);
  const live = ['0x12204a9ec65a480ff5b3fd695ec12692ba4f12d6c821fc10248697fc858ef717dfb5', '0x1220a4d49a50e3144101d0552ac0612c8ddcd38955bde80efef83edb467494874a2d'];
  for (const p of live) assert.match(noteFor(notes, p).title, /Koinos Fund/);
  assert.equal(noteFor(notes, id(1)), null);
  const copy = () => JSON.parse(JSON.stringify(notes));
  const first = (n) => Object.values(n.notes)[0];
  const cases = [
    [(n) => { n.standard = 'x'; }, /standard/],
    [(n) => { first(n).proposals = ['0x12']; }, /proposal ids/],
    [(n) => { first(n).text = 'Hi <script>alert(1)</script>'; }, /plain text/],
    [(n) => { first(n).text = 'x'.repeat(1201); }, /1,200/],
    [(n) => { first(n).title = 'a `b`'; }, /title/],
    [(n) => { first(n).written = 'today'; }, /written/],
    [(n) => { first(n).sources = []; }, /sources/],
    [(n) => { first(n).sources[0].url = 'javascript:alert(1)'; }, /https url/],
    [(n) => { first(n).sources[0].url = 'https://evil.example/x'; }, /https url/],
  ];
  for (const [change, message] of cases) {
    const n = copy();
    change(n);
    assert.ok(validateNotes(n).some((p) => message.test(p)), `${message}: ${validateNotes(n).join(' | ')}`);
  }
});

test('issue and terminal report: note, twins and the block producer lines', () => {
  const notes = { standard: NOTES_STANDARD, notes: { x: { proposals: [id(1)], title: 'Test upgrade', text: 'It upgrades KOIN.', written: '2026-12-05', sources: [{ url: 'https://github.com/a/b', label: 'src' }] } } };
  const a = proposal(1, [launch('koin2', KOIN)]);
  const b = proposal(2, [launch('koin2', KOIN)]);
  const body = issueBody(a, { head, names: { [KOIN]: 'KOIN token' }, pageUrl: 'https://x.example/', notes, twins: twinsOf([a, b]), launched: { koin2: { size: 9, sha256: 'ef'.repeat(32), methods: null } } });
  assert.match(body, /\*\*In plain words:\*\* It upgrades KOIN\./);
  assert.match(body, /\*\*Same changes as:\*\* `0x122002020202…0202`\. If either one passes/);
  assert.match(body, /```yaml\napprove-proposals:\n {2}- "0x1220(01){32}"\n```/);
  assert.match(body, /9 bytes, fingerprint \(sha256\) (ef){32}/);
  assert.doesNotMatch(body, /<(?!!--)/, 'no HTML besides the marker');
  const out = report({ head, proposals: [a, b], url: 'https://n.example', notes });
  assert.match(out, /In plain words: It upgrades KOIN\./);
  assert.match(out, /Same changes as 0x122001010101…0101: if either passes/);
});

test('the share of yes votes is rounded down: 100% only once every vote is there', () => {
  assert.equal(votesPct({ tally: 0, threshold: 60 }), '0%');
  assert.equal(votesPct({ tally: 59, threshold: 60 }), '98%');
  assert.equal(votesPct({ tally: 99_999, threshold: 100_000 }), '99%');
  assert.equal(votesPct({ tally: 60, threshold: 60 }), '100%');
  assert.equal(votesPct({ tally: 70, threshold: 60 }), '100%');
  assert.equal(votesPct({ tally: 5, threshold: 0 }), '0%');
});
