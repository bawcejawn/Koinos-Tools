import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compareVersions, diffAbis, readCurrent, readVersions, versionFromUpload } from '../src/diff.js';
import { normalizeAbi } from '../../abi-registry/src/abi.js';
import { base58Encode } from '../../upgrade-transparency/src/upgrades.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
function makeAddress(n) {
  const body = new Uint8Array(21).fill(n, 1);
  const twice = createHash('sha256').update(createHash('sha256').update(body).digest()).digest();
  return base58Encode(Uint8Array.from([...body, ...twice.subarray(0, 4)]));
}
const ADDR = makeAddress(7);
const OTHER = makeAddress(8);
const b64 = (buf) => Buffer.from(buf).toString('base64url');

const ABI1 = { methods: {
  name: { entry_point: 0x82a3537f, argument: 'a.args', return: 'a.res', read_only: true },
  balance_of: { entry_point: 0x5c721497, argument: 'a.bal', return: 'a.res', read_only: true },
  transfer: { entry_point: 0x27f576ca, argument: 'a.tr', return: 'a.res', read_only: false },
  old_fn: { entry_point: 0x11111111, argument: '', return: '', read_only: false },
}, events: { 'a.transfer': { type: 'a.ev' } } };
const ABI2 = { methods: {
  name: { entry_point: 0x82a3537f, argument: 'a.args', return: 'a.res', read_only: true },
  balance_of: { entry_point: 0x5c721497, argument: 'a.bal', return: 'a.res', read_only: false },
  transfer: { entry_point: 0x27f576ca, argument: 'a.tr2', return: 'a.res', read_only: false },
  new_fn: { entry_point: 0x11111111, argument: '', return: '', read_only: false },
  mint: { entry_point: 0xdc6f17bb, argument: 'a.mint', return: 'a.res', read_only: false },
}, events: { 'a.mint': { type: 'a.ev' } } };

const upload = (code, { abi, call = false, upload: up = false, address = ADDR } = {}) => ({
  upload_contract: {
    contract_id: address, bytecode: b64(code), abi: abi ? JSON.stringify(abi) : undefined,
    authorizes_call_contract: call, authorizes_transaction_application: false, authorizes_upload_contract: up,
  },
});

test('diffAbis: added, removed, renamed (same entry point), changed, events', () => {
  const d = diffAbis(normalizeAbi(ABI1), normalizeAbi(ABI2));
  assert.deepEqual(d.added.map((m) => m.name), ['mint']);
  assert.deepEqual(d.removed, []);
  assert.deepEqual(d.renamed, [{ from: 'old_fn', to: 'new_fn', entryHex: '0x11111111' }]);
  const changed = Object.fromEntries(d.changed.map((c) => [c.name, c]));
  assert.equal(changed.balance_of.risky, true);
  assert.match(changed.balance_of.what.join(), /was read only, now it can change things/);
  assert.match(changed.transfer.what.join(), /a\.tr -> a\.res -> a\.tr2 -> a\.res/);
  assert.deepEqual(d.eventsAdded, ['a.mint']);
  assert.deepEqual(d.eventsRemoved, ['a.transfer']);
  assert.equal(d.same, false);
  assert.equal(diffAbis(normalizeAbi(ABI1), normalizeAbi(ABI1)).same, true);
  // Removed the other way round.
  assert.deepEqual(diffAbis(normalizeAbi(ABI2), normalizeAbi(ABI1)).removed.map((m) => m.name), ['mint']);
});

test('compareVersions: same code', () => {
  const v = { codeSha256: 'a'.repeat(64), size: 10, flags: { call: false, transaction: false, upload: false }, abi: normalizeAbi(ABI1) };
  const r = compareVersions(v, { ...v });
  assert.equal(r.sameCode, true);
  assert.equal(r.level, 'same');
  assert.match(r.notes[0], /^Same code/);
  assert.equal(r.size.change, 0);
});

test('compareVersions: new rights and read-only-to-writing are warnings', () => {
  const a = { codeSha256: 'a'.repeat(64), size: 100, flags: { call: false, transaction: false, upload: false }, abi: normalizeAbi(ABI1) };
  const b = { codeSha256: 'b'.repeat(64), size: 150, flags: { call: true, transaction: false, upload: false }, abi: normalizeAbi(ABI2) };
  const r = compareVersions(a, b);
  assert.equal(r.level, 'warning');
  assert.equal(r.size.change, 50);
  assert.deepEqual(r.flags.map((f) => [f.flag, f.from, f.to]), [['call', false, true]]);
  const text = r.notes.join('\n');
  assert.match(text, /Different code: fingerprint aaaaaaaa…aaaa became bbbbbbbb…bbbb/);
  assert.match(text, /Rights gained: Its own code decides what other contracts may do/);
  assert.match(text, /Functions added: mint/);
  assert.match(text, /renamed: old_fn to new_fn/);
  assert.match(text, /Was read only, now can change things: balance_of/);
  // Giving rights up is a change, not a warning.
  const back = compareVersions({ ...b, abi: a.abi }, { ...a, codeSha256: 'c'.repeat(64) });
  assert.equal(back.level, 'changed');
  assert.match(back.notes.join('\n'), /Rights given up/);
});

test('compareVersions: missing ABI or code is said plainly', () => {
  const a = { codeSha256: null, size: null, flags: {}, abi: null };
  const b = { codeSha256: 'b'.repeat(64), size: 5, flags: {}, abi: null };
  const r = compareVersions(a, b);
  assert.equal(r.size.change, null);
  assert.match(r.notes.join('\n'), /could not be read/);
  assert.match(r.notes.join('\n'), /No usable ABI/);
});

test('versionFromUpload: fingerprint, size, flags, ABI (bad ABIs are reported, not used)', async () => {
  const code = Buffer.from('wasm code v1');
  const v = await versionFromUpload(upload(code, { abi: ABI1, call: true }), ADDR);
  assert.equal(v.codeSha256, sha(code));
  assert.equal(v.size, code.length);
  assert.deepEqual(v.flags, { call: true, transaction: false, upload: false });
  assert.deepEqual(Object.keys(v.abi.methods), Object.keys(ABI1.methods));
  assert.equal(await versionFromUpload(upload(code, { address: OTHER }), ADDR), null);
  assert.equal(await versionFromUpload({ call_contract: {} }, ADDR), null);
  const bad = upload(code);
  bad.upload_contract.abi = '{"methods":{"__proto__":{"entry_point":1}}}';
  const w = await versionFromUpload(bad, ADDR);
  assert.equal(w.abi, null);
  assert.match(w.abiError, /not a valid name/);
  const junk = upload(code);
  junk.upload_contract.bytecode = '%%%';
  assert.equal((await versionFromUpload(junk, ADDR)).codeSha256, null);
});

// A fake node with an account history of `entries` (oldest first) and given current metadata.
function fakeNode(entries, { current, meta } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result = {};
    if (method === 'account_history.get_account_history') {
      const all = entries.map((e, i) => ({ seq_num: String(i), trx: e }));
      let values;
      if (params.ascending) values = all.filter((v) => Number(v.seq_num) >= Number(params.seq_num)).slice(0, params.limit);
      else {
        const top = params.seq_num === undefined ? all.length - 1 : Number(params.seq_num);
        values = all.filter((v) => Number(v.seq_num) <= top).reverse().slice(0, params.limit);
      }
      result = values.length ? { values } : {};
    } else if (method === 'chain.invoke_system_call') {
      const m = current;
      result = m ? { value: Buffer.from([0x0a, 34 + 2 + 6, 0x0a, 34, 0x12, 0x20, ...Buffer.from(m.sha, 'hex'), 0x10, 0, 0x18, m.call ? 1 : 0, 0x20, 0]).toString('base64') } : {};
    } else if (method === 'contract_meta_store.get_contract_meta') {
      result = meta ? { meta: { abi: meta } } : {};
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
  return { fetchFn, calls };
}
const tx = (id, ops, reverted = false) => ({ transaction: { id, operations: ops }, receipt: { reverted } });

test('readVersions: every upload newest first, reverted and other ops skipped, complete', async () => {
  const v1 = Buffer.from('v1');
  const v2 = Buffer.from('v2 longer');
  const node = fakeNode([
    tx('0x01', [upload(v1, { abi: ABI1 })]),
    tx('0x02', [{ call_contract: { contract_id: ADDR } }]),
    tx('0x03', [upload(Buffer.from('reverted'))], true),
    tx('0x04', [upload(v2, { abi: ABI2, call: true })]),
  ]);
  const { versions, complete, read } = await readVersions('http://fake', ADDR, { fetchFn: node.fetchFn });
  assert.equal(complete, true);
  assert.equal(read, 4);
  assert.deepEqual(versions.map((v) => [v.tx, v.codeSha256, v.size]), [['0x04', sha(v2), v2.length], ['0x01', sha(v1), v1.length]]);
  assert.ok(node.calls.every((c) => c.method === 'account_history.get_account_history'));
});

test('readVersions: long history reads newest pages plus the very first page', async () => {
  const entries = [tx('0xfirst', [upload(Buffer.from('first'))])];
  for (let i = 0; i < 450; i += 1) entries.push(tx(`0xc${i}`, [{ call_contract: {} }]));
  entries.push(tx('0xlast', [upload(Buffer.from('last'))]));
  const node = fakeNode(entries);
  const r = await readVersions('http://fake', ADDR, { pages: 2, fetchFn: node.fetchFn });
  assert.equal(r.complete, false);
  assert.deepEqual(r.versions.map((v) => v.tx), ['0xlast', '0xfirst']);
  assert.equal(node.calls.length, 3);
});

test('readVersions refuses a typo before asking the node', async () => {
  const node = fakeNode([]);
  await assert.rejects(readVersions('http://fake', `${ADDR.slice(0, -1)}z`, { fetchFn: node.fetchFn }), /typo|not a Koinos address/);
  assert.equal(node.calls.length, 0);
});

test('readCurrent: chain fingerprint and rights; ABI from the matching upload, else from the node', async () => {
  const code = Buffer.from('v1');
  const versions = [{ tx: '0x1', codeSha256: sha(code), size: 2, flags: { call: false }, abi: normalizeAbi(ABI1), abiError: null }];
  const node = fakeNode([], { current: { sha: sha(code), call: true } });
  const now = await readCurrent('http://fake', ADDR, { versions, fetchFn: node.fetchFn });
  assert.equal(now.codeSha256, sha(code));
  assert.equal(now.size, 2);
  assert.equal(now.flags.call, true);
  assert.ok(now.abi.methods.transfer);
  const node2 = fakeNode([], { current: { sha: 'ab'.repeat(32) }, meta: JSON.stringify(ABI2) });
  const other = await readCurrent('http://fake', ADDR, { versions, fetchFn: node2.fetchFn });
  assert.equal(other.size, null);
  assert.ok(other.abi.methods.mint);
  assert.deepEqual(await readCurrent('http://fake', ADDR, { fetchFn: fakeNode([]).fetchFn }), { exists: false });
});

test('Koinos Tools template builds are named, and a newer template lists the options it adds', () => {
  const flags = { upload: true };
  const v1 = { codeSha256: '91e1a5a4e34bea045e56bed92b727a3c7934f3c070daffaee80ab34ecc9f7fbe', size: 1, flags, abi: null };
  const v2 = { codeSha256: '9e30f8a74438ac6bad641e759714b484c752b7fb2b065260b8095da2752a9f6d', size: 2, flags, abi: null };
  const up = compareVersions(v1, v2);
  assert.equal(up.templates.a.template, 'koinos-tools-launch-token/1');
  assert.equal(up.templates.b.build, 4);
  const text = up.notes.join(' ');
  assert.match(text, /template \/1 \(build 3\) became Koinos Tools launch token, template \/2 \(build 4\)/);
  assert.match(text, /capped minting/);
  assert.match(text, /Team share/);
  assert.doesNotMatch(text, /Options the newer one offers:.*Fixed supply: every token/, 'only what is new is listed as new');
  const lock = compareVersions({ codeSha256: '8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6', flags }, { codeSha256: '579fad318a0545acb008dd9bf1485a98df1372da0294eed9144b008e008900b6', flags });
  assert.match(lock.notes.join(' '), /token lock, template \/1 \(build 2\) became .*template \/2 \(build 3\).*early exit/);
  const same = compareVersions(v2, v2);
  assert.match(same.notes.join(' '), /It is the Koinos Tools launch token, template \/2 \(build 4\)\. Its options/);
  const other = compareVersions({ codeSha256: 'ab'.repeat(32), flags }, { codeSha256: 'cd'.repeat(32), flags });
  assert.deepEqual(other.templates, { a: null, b: null });
  assert.doesNotMatch(other.notes.join(' '), /Koinos Tools/);
});

test('AB-131: a side whose code could not be read is never "no difference"', () => {
  const A = 'a'.repeat(64);
  for (const [a, b] of [[null, A], [A, undefined], [null, null]]) {
    const r = compareVersions({ codeSha256: a, flags: {} }, { codeSha256: b, flags: {} });
    assert.equal(r.level, 'unknown');
    assert.equal(r.sameCode, false);
  }
  // a right gained still says so
  assert.equal(compareVersions({ codeSha256: null, flags: {} }, { codeSha256: A, flags: { upload: true } }).level, 'warning');
});

test('labelVersions: KOIN-like long history: a plain "Now" row, repeats folded, no made-up numbers (walk-through, 2026-12-16)', async () => {
  const { labelVersions } = await import('../src/diff.js');
  const flags = { call: false, transaction: false, upload: false };
  const old = { codeSha256: 'a'.repeat(64), flags, abi: null, seq: 3 };
  const found = { complete: false, versions: [{ ...old, seq: 9 }, { ...old, seq: 5 }, { ...old, seq: 1 }, { codeSha256: 'b'.repeat(64), flags, abi: null, seq: 0 }] };
  const current = { codeSha256: 'c'.repeat(64), system: true, flags };
  const { versions, note } = labelVersions(found, current);
  assert.deepEqual(versions.map((v) => v.label), ['Now', 'Earlier upload (uploaded 3 times, same code)', 'First upload']);
  assert.doesNotMatch(versions.map((v) => v.label).join(' '), /not found|Version \d/);
  assert.match(note, /system contract/);
  assert.match(note, /governance vote/);
  assert.match(note, /middle may be missing/);
});

test('labelVersions: whole history read: numbered versions, newest marked now, no note', async () => {
  const { labelVersions } = await import('../src/diff.js');
  const flags = { call: false, transaction: false, upload: false };
  const found = { complete: true, versions: [{ codeSha256: 'b'.repeat(64), flags, abi: null }, { codeSha256: 'a'.repeat(64), flags, abi: null }] };
  const { versions, note } = labelVersions(found, { codeSha256: 'b'.repeat(64), system: false, flags: { ...flags, call: true } });
  assert.deepEqual(versions.map((v) => v.label), ['Version 2 (now)', 'Version 1']);
  assert.equal(versions[0].flags.call, true, 'rights in force come from the chain');
  assert.equal(note, '');
});

test('labelVersions: same code with a new ABI stays its own row', async () => {
  const { labelVersions } = await import('../src/diff.js');
  const flags = {};
  const found = { complete: true, versions: [{ codeSha256: 'a'.repeat(64), flags, abi: { methods: { x: {} } } }, { codeSha256: 'a'.repeat(64), flags, abi: null }] };
  const { versions } = labelVersions(found, { codeSha256: 'a'.repeat(64), flags });
  assert.equal(versions.length, 2);
});
