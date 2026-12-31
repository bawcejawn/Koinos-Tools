import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  FLAGS, NOTICE_STANDARD, SYSTEM_NAMES, argsBase64, WATCHLIST_STANDARD, MAINNET_CHAIN_ID, addressBytes, base58Decode, base58Encode, base64ToBytes,
  compareStates, decodeContractMetadata, fingerprintFromHash, flagWords, mapLimit, noticeHours, noticeStatus, readChainId,
  readContractState, readSystemAddress, readTxTime, readUploads, rpc, shortSha, upgradeRule, validateNotices, validateWatchlist,
} from '../src/upgrades.js';
import { KOIN, SHA_A, SHA_B, TOKEN, VHP, fakeNode, metadataBytes, transferEntry, uploadEntry } from './helpers.js';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ALL_ON = { call: true, transaction: true, upload: true };
const ALL_OFF = { call: false, transaction: false, upload: false };

test('base58 round trip, and addresses are checked by their checksum', async () => {
  for (const a of [KOIN, VHP, TOKEN, '1111111111111111111114oLvT2']) assert.equal(base58Encode(base58Decode(a)), a);
  assert.equal((await addressBytes(KOIN)).length, 25);
  // One letter changed: the checksum catches the typo.
  const typo = KOIN.slice(0, -1) + (KOIN.endsWith('K') ? 'L' : 'K');
  await assert.rejects(addressBytes(typo), /typo/);
  await assert.rejects(addressBytes('0xabc'), /not a Koinos address/);
  await assert.rejects(addressBytes('1O0Il'), /not a Koinos address/);
});

test('base64 and base64url both decode; junk is refused', () => {
  assert.deepEqual([...base64ToBytes('-_8')], [0xfb, 0xff]);
  assert.deepEqual([...base64ToBytes('+/8=')], [0xfb, 0xff]);
  assert.throws(() => base64ToBytes('a$b'), /bad base64/);
  assert.throws(() => base64ToBytes('abcde'), /bad base64/);
});

test('fingerprints: multihash or bare 32 bytes, anything else is an error', () => {
  const raw = Uint8Array.from({ length: 32 }, (_, i) => i);
  const hex = Buffer.from(raw).toString('hex');
  assert.equal(fingerprintFromHash(Uint8Array.from([0x12, 0x20, ...raw])), hex);
  assert.equal(fingerprintFromHash(raw), hex);
  assert.throws(() => fingerprintFromHash(Uint8Array.from([0x13, 0x20, ...raw])), /unknown format/);
  assert.throws(() => fingerprintFromHash(raw.subarray(1)), /unknown format/);
});

test('metadata decoding: flags, system, and "no contract"', () => {
  const s = decodeContractMetadata(metadataBytes({ codeSha256: SHA_A, system: true, flags: { call: true, upload: true } }));
  assert.deepEqual(s, { exists: true, codeSha256: SHA_A, system: true, flags: { call: true, transaction: false, upload: true } });
  assert.deepEqual(decodeContractMetadata(new Uint8Array()), { exists: false });
  // A metadata object with no hash: a wallet.
  assert.deepEqual(decodeContractMetadata(Uint8Array.from([0x0a, 0x02, 0x10, 0x01])), { exists: false });
  assert.throws(() => decodeContractMetadata(Uint8Array.from([0x0a, 0x05, 0x0a])), /cut-off/);
  assert.throws(() => decodeContractMetadata(Uint8Array.from([0x0b])), /unexpected data/);
});

test('rpc only makes read calls, and reports node errors and timeouts in words', async () => {
  await assert.rejects(rpc('https://x.example', 'chain.submit_transaction', {}), /not a read call/);
  const node = fakeNode({ fail: { 'chain.get_chain_id': 'boom' } });
  await assert.rejects(readChainId('https://x.example', { fetchFn: node.fetchFn }), /the node said: boom/);
  const http = async () => ({ ok: false, status: 502 });
  await assert.rejects(readChainId('https://x.example', { fetchFn: http }), /HTTP 502/);
  const slow = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' }))));
  await assert.rejects(readChainId('https://x.example', { fetchFn: slow, timeoutMs: 20 }), /within 0.02 seconds/);
});

test('rpc waits and asks again when the node says too many requests, then gives up', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  let calls = 0;
  const busy = (times, retryAfter = null) => async () => {
    calls += 1;
    if (calls <= times) return { ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? retryAfter : null) } };
    return { ok: true, status: 200, json: async () => ({ result: { chain_id: 'c' } }) };
  };
  assert.equal(await readChainId('https://x.example', { fetchFn: busy(2), sleep }), 'c');
  assert.deepEqual(waits, [1000, 2000]);
  calls = 0;
  waits.length = 0;
  assert.equal(await readChainId('https://x.example', { fetchFn: busy(1, '30'), sleep }), 'c');
  assert.deepEqual(waits, [10_000], 'Retry-After is capped at 10 seconds');
  calls = 0;
  await assert.rejects(readChainId('https://x.example', { fetchFn: busy(9), sleep, retries: 2 }), /HTTP 429/);
  assert.equal(calls, 3);
});

test('readContractState asks system call 112 with the address bytes and decodes the answer', async () => {
  const node = fakeNode({ contracts: { [TOKEN]: { codeSha256: SHA_A, flags: { upload: true } }, [KOIN]: { codeSha256: SHA_B, system: true, flags: ALL_ON, options: { multihash: false } } } });
  const opts = { fetchFn: node.fetchFn };
  assert.deepEqual(await readContractState('https://n.example', TOKEN, opts), { exists: true, codeSha256: SHA_A, system: false, flags: { call: false, transaction: false, upload: true } });
  assert.deepEqual(await readContractState('https://n.example', KOIN, opts), { exists: true, codeSha256: SHA_B, system: true, flags: ALL_ON });
  assert.deepEqual(await readContractState('https://n.example', VHP, opts), { exists: false });
  assert.equal(node.calls[0].method, 'chain.invoke_system_call');
  assert.equal(node.calls[0].params.id, 112);
  // The argument is field 1 = the 25 address bytes.
  assert.deepEqual([...base64ToBytes(node.calls[0].params.args)], [0x0a, 25, ...base58Decode(TOKEN)]);
  await assert.rejects(readContractState('https://n.example', 'nope', opts), /not a Koinos address/);
});

test('arguments are padded base64url, so every system name can be read (not only "koin" and "governance")', async () => {
  assert.equal(argsBase64(Uint8Array.from([1])), 'AQ==');
  assert.equal(argsBase64(Uint8Array.from([0xfb, 0xff])), '-_8=');
  const node = fakeNode({ names: { vhp: VHP, pob: TOKEN } });
  for (const name of SYSTEM_NAMES) {
    const answer = await readSystemAddress('https://n.example', name, { fetchFn: node.fetchFn });
    assert.equal(answer, { vhp: VHP, pob: TOKEN }[name] ?? null, name);
  }
  for (const c of node.calls) assert.equal(c.params.args.length % 4, 0, c.params.args);
});

test('readSystemAddress resolves names, null for unknown names, and refuses odd names', async () => {
  const node = fakeNode({ names: { koin: KOIN } });
  assert.equal(await readSystemAddress('https://n.example', 'koin', { fetchFn: node.fetchFn }), KOIN);
  assert.equal(await readSystemAddress('https://n.example', 'nothing', { fetchFn: node.fetchFn }), null);
  assert.equal(node.calls[0].params.name, 'get_contract_address');
  await assert.rejects(readSystemAddress('https://n.example', 'Koin"', { fetchFn: node.fetchFn }), /not a system contract name/);
});

test('readUploads finds uploads to this contract, skips reverted ones and other contracts, and pages back', async () => {
  const v1 = Buffer.from('version one');
  const v2 = Buffer.from('version two');
  const history = { [TOKEN]: [
    uploadEntry(1, TOKEN, v1, { flags: { upload: true } }),
    ...Array.from({ length: 5 }, (_, i) => transferEntry(2 + i)),
    uploadEntry(7, TOKEN, Buffer.from('failed'), { reverted: true }),
    uploadEntry(8, KOIN, Buffer.from('someone else')),
    uploadEntry(9, TOKEN, v2, { flags: ALL_ON }),
    transferEntry(10),
  ] };
  const node = fakeNode({ history });
  const all = await readUploads('https://n.example', TOKEN, { pages: 5, pageSize: 3, fetchFn: node.fetchFn });
  assert.equal(all.complete, true);
  assert.deepEqual(all.uploads.map((u) => [u.seq, u.codeSha256, u.flags.upload]), [[9, sha(v2), true], [1, sha(v1), true]]);
  assert.deepEqual(all.uploads[0].flags, ALL_ON);
  // Pages go backwards: newest first, no entry read twice.
  const seqs = node.calls.map((c) => c.params.seq_num);
  assert.deepEqual(seqs, [undefined, '7', '4', '1']);
  assert.ok(node.calls.every((c) => c.params.ascending === false));
  // Only one page: the old upload is not reached, and the answer says so.
  const some = await readUploads('https://n.example', TOKEN, { pages: 1, pageSize: 3, fetchFn: fakeNode({ history }).fetchFn });
  assert.equal(some.complete, false);
  assert.equal(some.read, 3);
  assert.deepEqual(some.uploads.map((u) => u.seq), [9]);
  // With oldest: the first page from the start too, so the upload that created it is found.
  const node2 = fakeNode({ history });
  const ends = await readUploads('https://n.example', TOKEN, { pages: 1, pageSize: 3, oldest: true, fetchFn: node2.fetchFn });
  assert.deepEqual(ends.uploads.map((u) => u.seq), [9, 1]);
  assert.equal(ends.complete, false);
  assert.deepEqual(node2.calls[1].params, { address: TOKEN, seq_num: '0', limit: 3, ascending: true, irreversible: false });
  // When the two ends meet, nothing is counted twice and the history is complete.
  const node3 = fakeNode({ history });
  const met = await readUploads('https://n.example', TOKEN, { pages: 1, pageSize: 7, oldest: true, fetchFn: node3.fetchFn });
  assert.deepEqual(met.uploads.map((u) => u.seq), [9, 1]);
  assert.equal(met.read, 10);
  assert.equal(met.complete, true);
});

test('readTxTime finds the block time of a transaction, or null', async () => {
  const node = fakeNode({ txs: { '0x01': { block: '0xb1', height: 42, time: 1_700_000_000_000 } } });
  assert.deepEqual(await readTxTime('https://n.example', '0x01', { fetchFn: node.fetchFn }), { height: 42, time: 1_700_000_000_000 });
  assert.equal(await readTxTime('https://n.example', '0x02', { fetchFn: node.fetchFn }), null);
});

test('sealed needs both: the chain asks the code, and the code is known to refuse', () => {
  const state = (upload, system = false) => ({ exists: true, system, flags: { call: false, transaction: false, upload } });
  assert.equal(upgradeRule(state(true), { sealed: true }).level, 'sealed');
  assert.equal(upgradeRule(state(false), { sealed: true }).level, 'one-key', 'with the switch off, the key decides, whatever the code says');
  assert.equal(upgradeRule(state(true, true), { sealed: true }).level, 'system');
  assert.equal(upgradeRule(state(true)).level, 'own-rules');
});

test('upgradeRule and flagWords say who can change a contract, in plain words', () => {
  assert.equal(upgradeRule({ exists: false }).level, 'none');
  assert.equal(upgradeRule({ exists: true, system: true, flags: ALL_OFF }).level, 'system');
  assert.equal(upgradeRule({ exists: true, system: false, flags: { ...ALL_OFF, upload: true } }).level, 'own-rules');
  const oneKey = upgradeRule({ exists: true, system: false, flags: ALL_ON.upload ? ALL_OFF : ALL_ON });
  assert.equal(oneKey.level, 'one-key');
  assert.match(oneKey.text, /any time/);
  for (const f of Object.keys(FLAGS)) assert.notEqual(flagWords(f, true), flagWords(f, false));
  assert.throws(() => flagWords('nope', true), /unknown flag/);
});

test('compareStates lists every change: code, system, each flag', () => {
  const known = { codeSha256: SHA_A, system: false, flags: ALL_OFF };
  assert.deepEqual(compareStates(known, { exists: true, ...known }), []);
  assert.deepEqual(compareStates(null, { exists: true, ...known }), []);
  const changes = compareStates(known, { exists: true, codeSha256: SHA_B, system: true, flags: { call: false, transaction: false, upload: true } });
  assert.equal(changes.length, 3);
  assert.match(changes[0], /code changed: was aaaaaaaa…aaaa, now bbbbbbbb…bbbb/);
  assert.match(changes[1], /became a system contract/);
  assert.match(changes[2], /authorizes_upload_contract turned on/);
  assert.deepEqual(compareStates(known, { exists: false }), ['the chain now shows no contract code at this address']);
  assert.equal(shortSha('x'), 'x');
});

const NOW = Date.parse('2026-12-06T00:00:00Z');
const notice = (extra = {}) => ({
  id: 'demo-upgrade', kind: 'upgrade', name: 'Demo', project: 'Demo project', summary: 'A demo upgrade.',
  contract: TOKEN, status: 'announced', announced: '2026-12-05', notBefore: '2026-12-07T12:00Z',
  from: { codeSha256: SHA_A }, to: { codeSha256: SHA_B, flags: { call: true, transaction: true, upload: true } },
  links: { announcement: 'https://example.com/post' }, ...extra,
});

test('noticeStatus follows a notice from announced to done, and catches a different upload', () => {
  const state = (codeSha256) => ({ exists: true, codeSha256, system: false, flags: ALL_ON });
  assert.equal(noticeStatus(notice(), state(SHA_A), NOW).key, 'waiting');
  assert.equal(noticeStatus(notice(), state(SHA_A), Date.parse('2026-12-08T00:00:00Z')).key, 'due');
  // AB-131: the announced code live BEFORE the promised date is a warning, not "done"
  assert.equal(noticeStatus(notice(), state(SHA_B), NOW).key, 'early');
  assert.equal(noticeStatus(notice(), state(SHA_B), Date.parse('2026-12-08T00:00:00Z')).key, 'done');
  assert.equal(noticeStatus(notice(), state('c'.repeat(64)), NOW).key, 'unexpected');
  assert.equal(noticeStatus(notice({ status: 'cancelled' }), state(SHA_B), NOW).key, 'cancelled');
  assert.equal(noticeStatus(notice({ status: 'planned', notBefore: undefined }), null, NOW).key, 'planned');
  assert.equal(noticeStatus(notice({ status: 'done' }), null, NOW).key, 'done');
  assert.equal(noticeHours(notice()), 60);
  assert.equal(noticeHours(notice({ notBefore: undefined })), null);
});

const noticesFile = (notices) => ({ standard: NOTICE_STANDARD, network: 'mainnet', chainId: MAINNET_CHAIN_ID, updated: '2026-12-05', notices });

test('validateNotices accepts a good file and explains each problem', () => {
  assert.deepEqual(validateNotices(noticesFile([notice()])), { errors: [], warnings: [] });
  const bad = (extra) => validateNotices(noticesFile([notice(extra)])).errors.join('\n');
  assert.match(bad({ contract: undefined }), /needs the contract's address/);
  assert.match(bad({ notBefore: undefined }), /announced upgrade needs notBefore/);
  assert.match(bad({ notBefore: '2026-12-04T00:00Z' }), /before the announcement/);
  assert.match(bad({ notBefore: 'tomorrow' }), /UTC time/);
  assert.match(bad({ to: { flags: ALL_ON } }), /must give the new code's fingerprint/);
  assert.match(bad({ links: { announcement: 'http://example.com' } }), /links.announcement/);
  assert.match(bad({ links: { announcement: 'javascript:alert(1)' } }), /links.announcement/);
  assert.match(bad({ links: undefined }), /links must be an object/);
  assert.match(bad({ name: '<b>x</b>' }), /plain text/);
  assert.match(bad({ kind: 'new-contract' }), /new contract has no "from"/);
  assert.match(bad({ app: { url: 'https://user:pw@example.com' } }), /app.url/);
  assert.match(bad({ app: {} }), /app is empty/);
  assert.match(bad({ extra: 1 }), /unknown field "extra"/);
  assert.match(bad({ from: { codeSha256: 'ABC' } }), /from.codeSha256/);
  assert.match(bad({ to: { codeSha256: SHA_B, flags: { call: 'yes' } } }), /flags.call must be true or false/);
  const twice = validateNotices(noticesFile([notice(), notice()])).errors.join('\n');
  assert.match(twice, /used twice/);
  // Short notice is allowed but flagged.
  assert.match(validateNotices(noticesFile([notice({ notBefore: '2026-12-05T12:00Z' })])).warnings[0], /only 12 hours of notice/);
  assert.match(validateNotices({ ...noticesFile([]), chainId: 'other' }).errors.join(), /mainnet chainId/);
  assert.match(validateNotices({ ...noticesFile([]), standard: WATCHLIST_STANDARD }).errors.join(), /standard must be/);
  assert.deepEqual(validateNotices([]).errors, ['the file must be a JSON object']);
});

const watchFile = (contracts) => ({ standard: WATCHLIST_STANDARD, network: 'mainnet', chainId: MAINNET_CHAIN_ID, updated: '2026-12-05', contracts });
const entry = (extra = {}) => ({ address: TOKEN, name: 'KOINDX token', group: 'token', known: { codeSha256: SHA_A, system: false, flags: ALL_OFF, checked: '2026-12-05' }, ...extra });

test('validateWatchlist accepts a good list and explains each problem', () => {
  assert.deepEqual(validateWatchlist(watchFile([entry(), entry({ address: KOIN, group: 'system', systemName: 'koin', known: null })])), []);
  const bad = (extra) => validateWatchlist(watchFile([entry(extra)])).join('\n');
  assert.match(bad({ address: 'x' }), /not a Koinos address/);
  assert.match(bad({ group: 'other' }), /group must be/);
  assert.match(bad({ systemName: 'KOIN' }), /lowercase name/);
  assert.match(bad({ known: { codeSha256: SHA_A, system: false, flags: ALL_OFF } }), /known.checked/);
  assert.match(bad({ known: { codeSha256: SHA_A.toUpperCase(), system: false, flags: ALL_OFF, checked: '2026-12-05' } }), /64 lowercase hex/);
  const known = { codeSha256: SHA_A, system: true, flags: ALL_OFF, checked: '2026-12-31' };
  assert.equal(bad({ known: { ...known, codeRead: false } }), '');
  assert.match(bad({ known: { ...known, codeRead: true } }), /codeRead is only written as false/);
  assert.match(bad({ known: 'yes' }), /known must be an object/);
  assert.match(bad({ app: { demo: 'ftp://x.example' } }), /app.demo/);
  assert.deepEqual(validateWatchlist(watchFile([entry({ updatesOften: true, changes: 'https://github.com/x/y/commits/main' })])), []);
  assert.match(bad({ updatesOften: 'yes' }), /updatesOften must be true or false/);
  assert.match(bad({ changes: 'javascript:alert(1)' }), /changes must be an https/);
  assert.match(validateWatchlist(watchFile([entry(), entry()])).join(), /listed twice/);
  assert.match(validateWatchlist(watchFile([])).join(), /non-empty/);
});

test('mapLimit keeps order and never runs more than the limit at once', async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, n));
    running -= 1;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(most, 2);
});
