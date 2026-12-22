import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkSummary, compareEntry, findKnown, recheck, searchKnown, validateKnown } from '../src/known.js';
import { run } from '../src/recheck.js';
import { fakeNode } from './fake-node.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const LIST = read('site/known-contracts/mainnet.json');
const WATCH = read('site/upgrade-transparency/watchlist.json');
const REGISTRY = read('site/abi-registry/registry.json');
const AFP = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';

test('the list on the site is valid, A Few Pools comes first', () => {
  assert.deepEqual(validateKnown(LIST), []);
  assert.deepEqual(LIST.contracts.slice(0, 2).map((c) => c.project), ['A Few Pools', 'A Few Pools']);
  assert.ok(LIST.contracts.filter((c) => c.project === 'A Few Pools').every((c) => c.updatesOften));
});

test('names agree with the upgrade watch list and the ABI registry where both list an address', () => {
  for (const c of LIST.contracts) {
    const w = WATCH.contracts.find((x) => x.address === c.address);
    if (w) assert.equal(w.name, c.name, c.address);
    const r = (REGISTRY.contracts ?? REGISTRY.entries ?? []).find((x) => x.address === c.address);
    if (r) assert.equal(r.name, c.name, c.address);
  }
  assert.ok(WATCH.contracts.some((x) => x.address === AFP), 'the pool contract is watched for upgrades');
});

test('bad lists are refused with plain reasons', () => {
  const bad = (edit) => {
    const l = structuredClone(LIST);
    edit(l);
    return validateKnown(l).join(' ');
  };
  assert.match(bad((l) => { l.standard = 'x'; }), /"standard" must be/);
  assert.match(bad((l) => { l.contracts[1].address = AFP; }), /listed twice/);
  assert.match(bad((l) => { l.contracts[0].name = '<b>Pool</b>'; }), /name must be short plain text/);
  assert.match(bad((l) => { l.contracts[0].kind = 'casino'; }), /kind must be one of/);
  assert.match(bad((l) => { l.contracts[0].site = 'http://afewpools.com'; }), /https/);
  assert.match(bad((l) => { l.contracts[0].codeSha256 = 'ABC'; }), /codeSha256/);
  assert.match(bad((l) => { l.contracts[0].owner = 'x'; }), /unknown field "owner"/);
  assert.match(bad((l) => { delete l.contracts[0].updatesOften; }), /updatesOften/);
  assert.deepEqual(validateKnown(null), ['The list must be a JSON object.']);
});

test('find and search', () => {
  assert.equal(findKnown(LIST, ` ${AFP} `).name, 'A Few Pools pool contract');
  assert.equal(findKnown(LIST, '1nope'), null);
  assert.deepEqual(searchKnown(LIST, 'koincity').map((c) => c.kind), ['staking', 'locks']);
  assert.equal(searchKnown(LIST, '').length, LIST.contracts.length);
});

test('compared with the chain: same, changed (expected or not), gone, unchecked', () => {
  const pool = findKnown(LIST, AFP);
  const kdx = findKnown(LIST, '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s');
  assert.equal(compareEntry(pool, { exists: true, codeSha256: pool.codeSha256 }).status, 'same');
  assert.match(compareEntry(pool, { exists: true, codeSha256: 'f'.repeat(64) }).text, /expected: update the list/);
  assert.match(compareEntry(kdx, { exists: true, codeSha256: 'f'.repeat(64) }).text, /Find out why/);
  assert.equal(compareEntry(pool, { exists: false }).status, 'gone');
  assert.equal(compareEntry({ ...pool, codeSha256: null }, { exists: true, codeSha256: 'a'.repeat(64) }).status, 'unchecked');
});

test('recheck reads every fingerprint (read only) and fails only on a real problem', async () => {
  const codes = Object.fromEntries(LIST.contracts.map((c) => [c.address, c.codeSha256]));
  const same = fakeNode(codes);
  const ok = await run({ list: LIST, nodes: ['https://node.test'], options: { fetchFn: same.fetchFn } });
  assert.equal(ok.ok, true, ok.lines.join('\n'));
  assert.ok(same.calls.every((m) => ['chain.get_chain_id', 'chain.invoke_system_call'].includes(m)));
  const poolChanged = fakeNode({ ...codes, [AFP]: 'e'.repeat(64) });
  const r1 = await run({ list: LIST, nodes: ['https://node.test'], options: { fetchFn: poolChanged.fetchFn } });
  assert.equal(r1.ok, true, 'A Few Pools updates often: printed, not failed');
  assert.ok(r1.lines.some((l) => /^changed/.test(l)));
  const routerChanged = fakeNode({ ...codes, '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s': 'e'.repeat(64) });
  assert.equal((await run({ list: LIST, nodes: ['https://node.test'], options: { fetchFn: routerChanged.fetchFn } })).ok, false);
  const gone = fakeNode({ ...codes, '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz': null });
  const rg = await recheck('https://node.test', LIST, { fetchFn: gone.fetchFn });
  assert.equal(rg.find((r) => r.entry.address === '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz').status, 'gone');
});

test('the wallet scanner labels known contracts by name, on their own chain only', async () => {
  const { buildKnowledge, checkFiles } = await import('../../wallet-scanner/src/scanner.js');
  const checked = checkFiles({ knownContracts: LIST });
  assert.deepEqual(checked.notes, []);
  const k = buildKnowledge({ chainId: LIST.chainId, ...checked.files });
  assert.equal(k.names.get('1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ'), 'KoinCity staking pools');
  assert.equal(buildKnowledge({ chainId: 'local', ...checked.files }).names.size, 0);
  assert.match(checkFiles({ knownContracts: { standard: 'x' } }).notes[0], /known contracts list could not be used/);
});

test('checkSummary: a contract that did not load is never called different, nor good news', () => {
  const r = (...kinds) => kinds.map((status) => ({ status }));
  assert.deepEqual(checkSummary(r('same', 'same')), ['Done: every contract runs the listed code. Nothing was signed or sent.', 'ok']);
  assert.deepEqual(checkSummary(r('error', 'error')), ['Nothing was checked: the node did not answer. Check your internet, then try again in a minute.', 'bad']);
  assert.deepEqual(checkSummary(r('same', 'error')), ['Not finished: 1 of 2 run the listed code. 1 could not be read: check again in a minute. Nothing was signed or sent.', '']);
  assert.match(checkSummary(r('same', 'changed', 'gone'))[0], /^Done: 2 differ from the list/);
  assert.match(checkSummary(r('changed', 'error'))[0], /^Not finished: 1 differs from the list \(see below\)\. 1 could not be read/);
  assert.match(checkSummary(r('same', 'unchecked'))[0], /1 has no fingerprint in the list yet/);
  assert.equal(checkSummary([])[1], 'bad');
});
