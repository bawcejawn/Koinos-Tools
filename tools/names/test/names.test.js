import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import {
  ENTRY, NICKNAMES_MAINNET, checkAvailable, cleanName, decodeMessage, editDistance, encodeMessage, fromBase64Url,
  lookupEverywhere, lookupName, mintArgs, nameProblem, nameWarnings, namesOf, readMintArgs, tokenIdHex, toBase64Url,
} from '../src/names.js';
import { MAINNET_CODE_SHA256, NICKNAMES_WASM_SHA256, recheck } from '../src/recheck.js';
import { addressBytes } from '../../mana-calculator/src/chain.js';

const require = createRequire(import.meta.url);
const BOX = dirname(require.resolve('@koinosbox/contracts/package.json'));
const ALICE = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq'; // a well-formed public address (the VHP contract)
const BOB = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('entry points match the contract\'s published ABI; the pinned wasm is the one tested', () => {
  const abi = JSON.parse(readFileSync(join(BOX, 'assembly/nicknames/nicknames-abi.json'), 'utf8'));
  for (const [name, entry] of Object.entries(ENTRY)) assert.equal(abi.methods[name].entry_point, entry, name);
  const wasm = readFileSync(join(BOX, 'assembly/nicknames/release/nicknames.wasm'));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), NICKNAMES_WASM_SHA256);
});

test('cleanName: @, spaces and capital letters only', () => {
  assert.equal(cleanName(' @Alice '), 'alice');
  assert.equal(cleanName('bob.smith'), 'bob.smith');
  assert.equal(cleanName('аlice'), 'аlice'); // Cyrillic а is kept, so it is caught
});

test('nameProblem mirrors the contract rules', () => {
  for (const ok of ['abc', 'alice', 'bob-1', 'joe.name.here', 'a1b', 'x'.repeat(32)]) assert.equal(nameProblem(ok), null, ok);
  const bad = {
    ab: /3 to 32/,
    ['x'.repeat(33)]: /3 to 32/,
    'shop.koin': /\.koin/,
    'ab.cde': /words of at least 3/,
    'abc..def': /words of at least 3/,
    'a--b': /two dashes/,
    '1abc': /start with a small letter/,
    '-abc': /start with a small letter/,
    'abc-': /end with/,
    'ab_c': /only small letters/,
    'ab c': /only small letters/,
    'аlice': /another alphabet/,
    'alice​': /another alphabet|hidden/,
  };
  for (const [name, why] of Object.entries(bad)) assert.match(nameProblem(name) ?? '', why, name);
});

test('nameWarnings: trusted words, address shapes, look-alikes of known names', () => {
  assert.deepEqual(nameWarnings('alice'), []);
  assert.match(nameWarnings('koinos-support')[0].text, /"koinos", "support"/);
  assert.match(nameWarnings('k0indx.team').map((w) => w.text).join(' '), /koindx/);
  // "koinosbox" is named once, not also as "koinos" and "koin".
  assert.match(nameWarnings('koinosbox').find((w) => w.code === 'trusted-word').text, /"koinosbox"\./);
  assert.ok(nameWarnings('1abcdefg').some((w) => w.code === 'address-like'));
  assert.ok(nameWarnings('аlice').some((w) => w.code === 'hidden'));
  const known = [{ name: 'Dogecoin', note: 'a verified token' }, { name: 'abc', note: 'short' }];
  assert.match(nameWarnings('dogec0in', { known }).find((w) => w.code === 'looks-like').text, /looks like "Dogecoin" \(a verified token\)/);
  assert.ok(nameWarnings('dogecoins', { known }).some((w) => w.code === 'looks-like'));
  assert.ok(!nameWarnings('xyz', { known }).some((w) => w.code === 'looks-like'));
  // Words with l, 1 or 0 are caught too (found in review).
  for (const n of ['wallet-claim', 'kollection', 'help-desk', 'official', '0fficial', 'he1p']) {
    assert.ok(nameWarnings(n).some((w) => w.code === 'trusted-word'), n);
  }
  // The very same name as a verified token is the most obvious copy.
  assert.match(nameWarnings('dogecoin', { known }).find((w) => w.code === 'same-as').text, /same name as "Dogecoin"/);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', 'ab'), 2);
});

test('encode and decode protobuf messages', () => {
  const m = encodeMessage([[1, 'bytes', Uint8Array.from([1, 2, 3])], [3, 'varint', 300], [4, 'varint', 0], [2, 'bytes', new Uint8Array()]]);
  assert.deepEqual([...m], [0x0a, 3, 1, 2, 3, 0x18, 0xac, 0x02]);
  const d = decodeMessage(m);
  assert.deepEqual([...d[1][0]], [1, 2, 3]);
  assert.equal(d[3][0], 300n);
  assert.throws(() => decodeMessage(Uint8Array.from([0x0a, 9, 1])), /cut-off/);
  assert.throws(() => decodeMessage(Uint8Array.from([0x0d, 1, 2, 3, 4])), /unexpected/);
  assert.equal(toBase64Url(fromBase64Url('AQID')), 'AQID');
  assert.throws(() => fromBase64Url('a b'), /bad data/);
  assert.throws(() => fromBase64Url('abcde'), (e) => e.kind === 'bad-answer'); // a length atob refuses
  assert.deepEqual([...fromBase64Url('AQI=')], [1, 2]);
  assert.equal(tokenIdHex('abc'), '0x616263');
});

test('mint args: built and read back; anything else refused', async () => {
  const args = await mintArgs(ALICE, 'alice');
  assert.deepEqual(readMintArgs(args), { to: ALICE, name: 'alice' });
  // The same bytes koilib makes for mint { to, token_id: "0x616c696365" }.
  const bytes = fromBase64Url(args);
  assert.deepEqual([...bytes.slice(0, 2)], [0x0a, 25]);
  assert.deepEqual([...bytes.slice(27)], [0x12, 5, ...Buffer.from('alice')]);
  await assert.rejects(mintArgs('1bad', 'alice'), /not a Koinos address/);
  const extra = toBase64Url([...bytes, 0x18, 1]);
  assert.throws(() => readMintArgs(extra), /not mint args/);
  assert.throws(() => readMintArgs(toBase64Url(encodeMessage([[1, 'bytes', Uint8Array.from([1, 2])], [2, 'bytes', Uint8Array.from([97])]]))), /bad address/);
});

// A fake node holding a few names, answering like the contract.
function fakeNode(names, { fail = false, alter = null } = {}) {
  return async (url, init) => {
    if (fail) throw new Error('down');
    const { method, params } = JSON.parse(init.body);
    const ok = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    const no = (message) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32603, message } }));
    if (method !== 'chain.read_contract') return no('unknown');
    assert.equal(params.contract_id, NICKNAMES_MAINNET);
    const m = decodeMessage(fromBase64Url(params.args));
    const text = m[1] ? new TextDecoder().decode(m[1][0]) : '';
    const enc = (fields) => ok({ result: toBase64Url(encodeMessage(fields)) });
    if (params.entry_point === ENTRY.get_address) {
      const owner = alter?.[text] ?? names[text];
      if (!owner) return no('nickname does not exist');
      return enc([[1, 'bytes', await addressBytes(owner)]]);
    }
    if (params.entry_point === ENTRY.verify_valid_name) {
      if (names[text]) return no(`@${text} already exists`);
      if (text === 'alicia') return no('@alicia is similar to the existing name @alice');
      if (text === 'oddity') return no('something else');
      return enc([[1, 'bytes', new TextEncoder().encode(`@${text} is available`)]]);
    }
    const ownerOf = async (bytes) => {
      for (const a of Object.values(names)) if (Buffer.from(await addressBytes(a)).equals(Buffer.from(bytes))) return a;
      return null;
    };
    const owner = await ownerOf(m[1][0]);
    const mine = Object.entries(names).filter(([, a]) => a === owner).map(([n]) => n).sort();
    if (params.entry_point === ENTRY.get_main_token) return mine.length ? enc([[1, 'bytes', new TextEncoder().encode(mine[0])]]) : ok({});
    if (params.entry_point === ENTRY.get_tokens_by_address) {
      assert.equal(m[3][0], 100n);
      return ok({ result: toBase64Url(Uint8Array.from(mine.flatMap((n) => [0x0a, n.length, ...Buffer.from(n)]))) });
    }
    return no('unexpected');
  };
}

const NAMES = { alice: ALICE, alice2: ALICE, bob: BOB };

test('lookupName: found, not found, and bad names never asked', async () => {
  const fetchImpl = fakeNode(NAMES);
  assert.deepEqual(await lookupName('https://n', '@Alice', { fetchImpl }), { name: 'alice', address: ALICE, permanent: false });
  assert.deepEqual(await lookupName('https://n', 'carol', { fetchImpl }), { name: 'carol', address: null });
  let asked = false;
  const r = await lookupName('https://n', 'аlice', { fetchImpl: async () => { asked = true; } });
  assert.equal(r.address, null);
  assert.match(r.problem, /another alphabet/);
  assert.equal(asked, false);
  await assert.rejects(lookupName('https://n', 'alice', { fetchImpl: fakeNode(NAMES, { fail: true }) }), (e) => e.kind === 'network');
});

test('namesOf: main name and all names', async () => {
  const r = await namesOf('https://n', ALICE, { fetchImpl: fakeNode(NAMES) });
  assert.deepEqual(r, { address: ALICE, main: 'alice', names: ['alice', 'alice2'] });
  const none = await namesOf('https://n', BOB, { fetchImpl: fakeNode({}) });
  assert.deepEqual([none.main, none.names], [null, []]);
  await assert.rejects(namesOf('https://n', `${ALICE.slice(0, -1)}x`, { fetchImpl: fakeNode(NAMES) }), /typo|not a Koinos/);
});

test('checkAvailable in plain words', async () => {
  const fetchImpl = fakeNode(NAMES);
  assert.deepEqual(await checkAvailable('https://n', 'carol', { fetchImpl }), { ok: true, name: 'carol', text: '@carol is free to create.' });
  assert.match((await checkAvailable('https://n', 'alice', { fetchImpl })).text, /is taken/);
  assert.match((await checkAvailable('https://n', 'alicia', { fetchImpl })).text, /too close to @alice/);
  assert.match((await checkAvailable('https://n', 'oddity', { fetchImpl })).text, /The contract says no: something else/);
  assert.match((await checkAvailable('https://n', 'ab', { fetchImpl })).text, /3 to 32/);
});

test('lookupEverywhere: names count only when every node that answered agrees', async () => {
  const good = fakeNode(NAMES);
  const evil = fakeNode(NAMES, { alter: { alice: BOB } });
  const route = (map) => (url, init) => map[url](url, init);
  const same = await lookupEverywhere(['https://a', 'https://b'], 'alice', { fetchImpl: route({ 'https://a': good, 'https://b': good }) });
  assert.deepEqual([same.agree, same.answered, same.result.address], [true, 2, ALICE]);
  const differ = await lookupEverywhere(['https://a', 'https://b'], 'alice', { fetchImpl: route({ 'https://a': good, 'https://b': evil }) });
  assert.equal(differ.agree, false);
  const oneDown = await lookupEverywhere(['https://a', 'https://b'], 'alice', { fetchImpl: route({ 'https://a': fakeNode({}, { fail: true }), 'https://b': good }) });
  assert.deepEqual([oneDown.agree, oneDown.answered, oneDown.asked], [true, 1, 2]);
  await assert.rejects(lookupEverywhere(['https://a'], 'alice', { fetchImpl: fakeNode({}, { fail: true }) }));
});

test('recheck reports a contract that changed', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const r = await recheck({ nodes: ['https://x'], log: () => {} });
    assert.equal(r.ok, false);
    assert.match(r.problems[0], /no node worked/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('recheck: passes on the known mainnet build, fails when the contract is upgraded', async () => {
  const originalFetch = globalThis.fetch;
  const text = (t) => toBase64Url(encodeMessage([[1, 'bytes', new TextEncoder().encode(t)]]));
  globalThis.fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const ok = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    if (method === 'chain.get_chain_id') return ok({ chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' });
    const ep = params.entry_point;
    if (ep === 0x82a3537f) return ok({ result: text('Nicknames') });
    if (ep === 0xb76a7ca1) return ok({ result: text('NICK') });
    if (ep === ENTRY.verify_valid_name) return ok({ result: text('available') });
    if (ep === ENTRY.get_address) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'nickname does not exist' } }));
    return ok({});
  };
  try {
    const log = () => {};
    assert.deepEqual(await recheck({ nodes: ['https://x'], log, readCode: async () => MAINNET_CODE_SHA256 }), { ok: true, problems: [], node: 'https://x' });
    const upgraded = await recheck({ nodes: ['https://x'], log, readCode: async () => 'f'.repeat(64) });
    assert.equal(upgraded.ok, false);
    assert.match(upgraded.problems[0], /contract was upgraded/);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.notEqual(MAINNET_CODE_SHA256, NICKNAMES_WASM_SHA256);
});
