// Address book and address check, with a pretend node. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addr, fakeNode, hex } from '../../wallet-scanner/test/fake-node.js';
import { ENTRY as NAME_ENTRY, NICKNAMES_MAINNET, decodeMessage, encodeMessage, fromBase64Url, toBase64Url } from '../../names/src/names.js';
import { addressBytes } from '../../mana-calculator/src/chain.js';
import {
  BACKUP_KEY, LIMITS, MAINNET_CHAIN_ID, STANDARD, STORAGE_KEY, bookFile, checkAddress, cleanText, emptyBook, loadBook, lookAlikes, looksAlike,
  makeKnowledge, mergeBooks, readBook, removeEntry, resolveInput, saveEntry, storeBook, verdictOf,
} from '../src/address-book.js';

const root = new URL('../../../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const files = { tokenList: json('site/token-list/mainnet.json'), sourceIndex: json('site/source-verification/records/index.json'), watchlist: json('site/upgrade-transparency/watchlist.json'), scamReports: json('site/report-scam/reports.json') };
const knowledge = makeKnowledge({ chainId: MAINNET_CHAIN_ID, files });
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

const MOM = addr('mom');
const NEW = addr('nobody-used-this');

// A valid address that starts and ends like `target` but is different (what scammers make).
// A pretend storage like localStorage.
function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

test('labels: one plain line, no hidden characters, capped', () => {
  assert.equal(cleanText('  Mom\n\t(savings)‮  ', 60), 'Mom (savings)');
  assert.equal(cleanText('a​b', 60), 'a b');
  assert.equal(cleanText('x'.repeat(100), LIMITS.label).length, 60);
  assert.equal(cleanText(null, 10), '');
});

test('saving, editing, watching and removing entries', async () => {
  let b = await saveEntry(emptyBook(), { address: ` ${MOM} `, label: 'Mom', note: 'birthday gifts', watch: true }, '2026-12-05');
  assert.deepEqual(b.entries, [{ address: MOM, label: 'Mom', note: 'birthday gifts', watch: true, added: '2026-12-05' }]);
  b = await saveEntry(b, { address: MOM, label: 'Mother' }, '2026-12-09');
  assert.deepEqual(b.entries, [{ address: MOM, label: 'Mother', added: '2026-12-05' }], 'edited in place, date kept, watch off');
  await assert.rejects(saveEntry(b, { address: `${MOM.slice(0, -1)}${MOM.endsWith('a') ? 'b' : 'a'}`, label: 'x' }), /not a valid Koinos address/);
  await assert.rejects(saveEntry(b, { address: NEW, label: '   ' }), /Give the address a name/);
  assert.deepEqual(removeEntry(b, MOM).entries, []);
});

test('limits: the book and the watch list are capped', async () => {
  let b = emptyBook();
  for (let i = 0; i < LIMITS.watch; i += 1) b = await saveEntry(b, { address: addr(`w${i}`), label: `w${i}`, watch: true });
  await assert.rejects(saveEntry(b, { address: addr('one-more'), label: 'x', watch: true }), /At most 20 addresses on the watch list/);
  const full = { standard: STANDARD, entries: Array.from({ length: LIMITS.entries }, (_, i) => ({ address: `1fake${i}`, label: 'x' })) };
  await assert.rejects(saveEntry(full, { address: NEW, label: 'x' }), /The book is full/);
});

test('reading a book keeps only valid entries; a file that is not a book is refused', async () => {
  const r = await readBook({
    standard: STANDARD,
    entries: [
      { address: MOM, label: 'Mom', watch: 'yes', added: 'yesterday', extra: '<script>' },
      { address: MOM, label: 'Mom again' },
      { address: '1notvalid', label: 'x' },
      { address: NEW, label: '' },
      { address: `${MOM.slice(0, -1)}${MOM.endsWith('a') ? 'b' : 'a'}`, label: 'typo' },
      'junk',
    ],
  });
  assert.deepEqual(r.book.entries, [{ address: MOM, label: 'Mom' }]);
  assert.equal(r.skipped, 5);
  for (const bad of [null, [], { standard: 'other', entries: [] }, { standard: STANDARD }]) assert.match((await readBook(bad)).problem, /not an address book/);
});

test('files: save and load round trip; loading adds new entries and keeps your names', async () => {
  const mine = await saveEntry(emptyBook(), { address: MOM, label: 'Mom' });
  const text = bookFile(await saveEntry(await saveEntry(emptyBook(), { address: MOM, label: 'Somebody' }), { address: NEW, label: 'New one' }));
  assert.equal(JSON.parse(text).standard, STANDARD);
  const r = await mergeBooks(mine, text);
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.book.entries.map((e) => e.label), ['Mom', 'New one']);
  assert.match((await mergeBooks(mine, 'not json')).problem, /not JSON/);
  assert.match((await mergeBooks(mine, 'x'.repeat(LIMITS.fileBytes + 1))).problem, /too big/);
  assert.equal((await mergeBooks(mine, '{"a":1}')).book, mine, 'a refused file changes nothing');
});

test('storage: kept under one key; damaged or blocked storage gives an empty book and a plain note', async () => {
  const s = memoryStorage();
  storeBook(s, await saveEntry(emptyBook(), { address: MOM, label: 'Mom' }));
  assert.deepEqual(JSON.parse(s.map.get(STORAGE_KEY)).entries.map((e) => e.label), ['Mom']);
  assert.deepEqual((await loadBook(s)).book.entries.map((e) => e.address), [MOM]);
  assert.deepEqual(await loadBook(memoryStorage()), { book: emptyBook(), problem: null });
  assert.match((await loadBook(memoryStorage({ [STORAGE_KEY]: '{broken' }))).problem, /could not be read/);
  assert.match((await loadBook(memoryStorage({ [STORAGE_KEY]: '{"standard":"x"}' }))).problem, /could not be read/);
  assert.match((await loadBook({ getItem: () => { throw new Error('SecurityError'); } })).problem, /does not let the page keep data/);
});

test('storage: a saved book that cannot be read in full is copied aside before the next save writes over it', async () => {
  // A book from a newer page version: the whole book is refused.
  const newer = JSON.stringify({ standard: 'koinos-address-book/2', entries: [{ address: MOM, label: 'Mom' }] });
  const s = memoryStorage({ [STORAGE_KEY]: newer });
  const loaded = await loadBook(s);
  assert.equal(loaded.backup, newer);
  assert.equal(s.map.get(BACKUP_KEY), newer);
  storeBook(s, await saveEntry(loaded.book, { address: MOM, label: 'New' }));
  assert.equal(s.map.get(BACKUP_KEY), newer, 'the original is still there after a save');

  // One bad entry: the good ones load, the count is told, and the original is kept.
  const mixed = JSON.stringify({ standard: STANDARD, entries: [{ address: MOM, label: 'Mom' }, { address: '1bad', label: 'Typo' }] });
  const s2 = memoryStorage({ [STORAGE_KEY]: mixed });
  const r = await loadBook(s2);
  assert.deepEqual(r.book.entries.map((e) => e.label), ['Mom']);
  assert.match(r.problem, /1 saved address could not be read/);
  assert.equal(s2.map.get(BACKUP_KEY), mixed);

  // An older backup is never replaced: a newer damaged copy goes in the next slot, once.
  const s3 = memoryStorage({ [STORAGE_KEY]: '{broken', [BACKUP_KEY]: 'older' });
  assert.equal((await loadBook(s3)).backup, '{broken');
  await loadBook(s3);
  assert.equal(s3.map.get(BACKUP_KEY), 'older');
  assert.equal(s3.map.get(`${BACKUP_KEY}.2`), '{broken');
  assert.equal(s3.map.get(`${BACKUP_KEY}.3`), undefined, 'the same text is kept only once');
});

test('look-alike addresses: same start and end, different middle', () => {
  assert.equal(looksAlike(MOM, MOM), false);
  assert.equal(looksAlike('1AbCdXXXXXXXXXXXXXXXXXXXXXXwxyz', '1AbCdYYYYYYYYYYYYYYYYYYYYYYwxyz'), true);
  assert.equal(looksAlike('1AbCXXXXXXXXXXXXXXXXXXXXXXXwxyz', '1AcDYYYYYYYYYYYYYYYYYYYYYYYwxyz'), false, 'only 2 start letters match');
  assert.equal(looksAlike('1AbCdXXXXXXXXXXXXXXXXXXXXXXwxyz', '1QQQQYYYYYYYYYYYYYYYYYYYYYYwxyz'), false);
  const book = { standard: STANDARD, entries: [{ address: '1AbCdXXXXXXXXXXXXXXXXXXXXXXwxyz', label: 'Mom' }] };
  assert.deepEqual(lookAlikes('1AbCdYYYYYYYYYYYYYYYYYYYYYYwxyz', { book }), [{ address: '1AbCdXXXXXXXXXXXXXXXXXXXXXXwxyz', name: 'Mom', mine: true }]);
  const koinLike = `${KOIN.slice(0, 4)}${'Z'.repeat(KOIN.length - 8)}${KOIN.slice(-4)}`;
  assert.deepEqual(lookAlikes(koinLike, { knowledge }).map((x) => x.address), [KOIN]);
});

// A pretend mainnet node: the wallet scanner's, plus the Nicknames contract.
function node(chain, names = {}) {
  const base = fakeNode(chain);
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'chain.read_contract' && params.contract_id === NICKNAMES_MAINNET) {
      chain.calls.push({ method, params });
      const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
      const no = (message) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message } }) });
      const m = decodeMessage(fromBase64Url(params.args));
      if (params.entry_point === NAME_ENTRY.get_address) {
        const owner = names[new TextDecoder().decode(m[1][0])];
        return owner ? ok({ result: toBase64Url(encodeMessage([[1, 'bytes', await addressBytes(owner)]])) }) : no('nickname does not exist');
      }
      const mine = [];
      for (const [n, a] of Object.entries(names)) if (Buffer.from(await addressBytes(a)).equals(Buffer.from(m[1][0]))) mine.push(n);
      if (params.entry_point === NAME_ENTRY.get_main_token) return mine.length ? ok({ result: toBase64Url(encodeMessage([[1, 'bytes', new TextEncoder().encode(mine[0])]])) }) : ok({});
      if (params.entry_point === NAME_ENTRY.get_tokens_by_address) return ok({ result: toBase64Url(Uint8Array.from(mine.flatMap((n) => [0x0a, n.length, ...Buffer.from(n)]))) });
      return no('unexpected');
    }
    return base(url, init);
  };
}

const usedEntry = { seq_num: '3', trx: { transaction: { id: '0x1', header: { payer: MOM }, operations: [] }, receipt: { events: [] } } };

test('check: a saved, used plain wallet with an @name is fine', async () => {
  const chain = { history: { [MOM]: [usedEntry] } };
  const book = await saveEntry(emptyBook(), { address: MOM, label: 'Mom' });
  const r = await checkAddress(MOM, { url: 'http://node', book, knowledge, fetchFn: node(chain, { 'mom.koinos': MOM }) });
  assert.equal(r.verdict.level, 'ok');
  assert.equal(r.label, 'Mom');
  const text = r.findings.map((f) => `${f.level}:${f.text}`);
  // AB-019: the book is a note, never an "ok" by itself (another page of this web address could plant it)
  assert.ok(text.includes('info:Saved in your address book on this browser as "Mom". The book is only a note: it does not prove this is the right address.'));
  assert.ok(!r.findings.some((f) => f.level === 'ok' && /address book/.test(f.text)));
  assert.ok(text.includes('info:This is a plain wallet (not a contract): whoever holds its key controls what is sent to it.'));
  assert.ok(text.includes('info:It has been used (1 entries in its history).'));
  assert.ok(text.includes('info:Its @names: @mom.koinos.'));
  const methods = new Set(chain.calls.map((c) => c.method));
  assert.deepEqual([...methods].sort(), ['account_history.get_account_history', 'chain.invoke_system_call', 'chain.read_contract']);
});

test('check: an address nobody used is amber (a typo?)', async () => {
  const r = await checkAddress(NEW, { url: 'http://node', knowledge, fetchFn: node({ history: {} }) });
  assert.equal(r.verdict.level, 'warning');
  assert.ok(r.findings.some((f) => /Nobody has ever used this address/.test(f.text)));
});

test('check: an address with a checked scam report is red, and says why (item 71)', async () => {
  const { buildReports } = await import('../../report-scam/src/report-scam.js');
  const SCAM = addr('reported-drainer');
  const scamReports = buildReports([{ number: 9, labels: ['scam-confirmed'], body: `### What is it?\n\nA wallet address\n\n### Address or link\n\n${SCAM}\n\n### What kind of scam?\n\nTakes coins (drainer, fake approval)` }]);
  const k = makeKnowledge({ chainId: MAINNET_CHAIN_ID, files: { ...files, scamReports } });
  const r = await checkAddress(SCAM, { url: 'http://node', knowledge: k, fetchFn: node({ history: {} }) });
  assert.equal(r.verdict.level, 'danger');
  assert.equal(r.facts.report.issue, 9);
  assert.ok(r.findings.some((f) => f.level === 'danger' && /Reported as a scam: it takes coins.*#9.*Do not send anything here/.test(f.text)));
  const clean = await checkAddress(NEW, { url: 'http://node', knowledge: k, fetchFn: node({ history: {} }) });
  assert.equal(clean.facts.report, null);
  assert.equal(clean.facts.reportsMissing, false);
  // Without the list, "no reports" would be a guess: amber, and said.
  const blind = await checkAddress(SCAM, { url: 'http://node', knowledge: makeKnowledge({ chainId: MAINNET_CHAIN_ID, files: { ...files, scamReports: undefined } }), fetchFn: node({ history: {} }) });
  assert.equal(blind.facts.reportsMissing, true);
  assert.ok(blind.findings.some((f) => f.level === 'warning' && /list of reported scams did not load/.test(f.text)));
});

test('check: a look-alike of a saved address is red, and says which one', async () => {
  const fake = addr('scammer');
  const book = { standard: STANDARD, entries: [{ address: MOM, label: 'Mom' }] };
  // A saved address that shares both ends with the fake one (a real checksum can't be ground here
  // quickly, so the saved one is the made-up twin).
  const twin = { standard: STANDARD, entries: [...book.entries, { address: `${fake.slice(0, 4)}${'Z'.repeat(fake.length - 8)}${fake.slice(-4)}`, label: 'Exchange' }] };
  const r = await checkAddress(fake, { url: 'http://node', book: twin, knowledge, fetchFn: node({ history: { [fake]: [usedEntry] } }) });
  assert.equal(r.verdict.level, 'danger');
  assert.match(r.findings[0].text, /It looks like "Exchange" in your address book .* but it is a DIFFERENT address/);
});

test('check: token contracts, known copies and unknown contracts', async () => {
  const verifiedToken = files.tokenList.tokens.find((t) => t.address === KOIN);
  const chain = { history: {}, contracts: { [KOIN]: { codeSha256: hex('koin'), system: true } } };
  const r = await checkAddress(KOIN, { url: 'http://node', knowledge, fetchFn: node(chain) });
  assert.ok(r.findings.some((f) => f.level === 'ok' && f.text.startsWith(`This is the ${verifiedToken.symbol} token contract (verified). Tokens are not wallets`)));
  assert.ok(r.findings.some((f) => /system contract/.test(f.text)));
  assert.ok(!r.findings.some((f) => /Nobody has ever used/.test(f.text)), 'contracts are not called unused');

  const copy = files.tokenList.lookalikes[0];
  const c = await checkAddress(copy.address, { url: 'http://node', knowledge, fetchFn: node({ history: {}, contracts: { [copy.address]: { codeSha256: hex('copy') } } }) });
  assert.equal(c.verdict.level, 'danger');
  assert.ok(c.findings.some((f) => f.text.startsWith(`This is a known copy of a real token (${copy.symbol})`)));

  const unknown = addr('some-contract');
  const u = await checkAddress(unknown, { url: 'http://node', knowledge, fetchFn: node({ history: {}, contracts: { [unknown]: { codeSha256: hex('x'), flags: {} } } }) });
  assert.equal(u.verdict.level, 'warning');
  assert.ok(u.findings.some((f) => /contract that is not on any list here/.test(f.text)));
});

test('check: a failed read is amber, never "fine"', async () => {
  const r = await checkAddress(MOM, { url: 'http://node', knowledge, fetchFn: node({ history: {}, fail: { 'chain.invoke_system_call': 'http', 'account_history.get_account_history': 'http' } }) });
  assert.equal(r.verdict.level, 'warning');
  assert.ok(r.findings.some((f) => /Could not check whether this is a contract/.test(f.text)));
  assert.ok(r.findings.some((f) => /Could not read its history/.test(f.text)));
  const noHistory = await checkAddress(MOM, { url: 'http://node', knowledge, fetchFn: node({ history: null }) });
  assert.ok(noHistory.findings.some((f) => /keeps no account history/.test(f.text)));
});

test('input: an address, an @name (mainnet only), or a plain message', async () => {
  assert.deepEqual(await resolveInput(` ${MOM} `), { address: MOM });
  await assert.rejects(resolveInput(`${MOM.slice(0, -1)}${MOM.endsWith('a') ? 'b' : 'a'}`), /has a typo/);
  const fetchFn = node({ history: {} }, { 'koinos.support': MOM });
  const r = await resolveInput('@Koinos.Support', { url: 'http://node', chainId: MAINNET_CHAIN_ID, fetchFn });
  assert.equal(r.address, MOM);
  assert.equal(r.name, 'koinos.support');
  assert.ok(r.nameWarnings.some((w) => w.code === 'trusted-word'));
  const checked = await checkAddress(MOM, { url: 'http://node', knowledge, fetchFn: node({ history: { [MOM]: [usedEntry] } }), ...r });
  assert.ok(checked.findings.some((f) => f.level === 'warning' && /Anyone can create any free name/.test(f.text)));
  await assert.rejects(resolveInput('@nobody', { url: 'http://node', chainId: MAINNET_CHAIN_ID, fetchFn }), /Nobody has the name @nobody/);
  await assert.rejects(resolveInput('@ab', { url: 'http://node', chainId: MAINNET_CHAIN_ID, fetchFn }), /3 to 32 characters/);
  await assert.rejects(resolveInput('@alice', { url: 'http://node', chainId: 'test' }), /mainnet only/);
  await assert.rejects(resolveInput('<script>'), /Paste a Koinos address/);
});

test('verdict', () => {
  assert.equal(verdictOf([]).level, 'ok');
  assert.equal(verdictOf([{ level: 'info' }, { level: 'warning' }]).level, 'warning');
  assert.equal(verdictOf([{ level: 'danger' }, { level: 'ok' }]).text, 'Stop: read the red warning before you send anything here.');
});

test('check: an address planted in the book never turns a contract nobody lists into an "ok" (AB-019)', async () => {
  const book = await saveEntry(emptyBook(), { address: NEW, label: 'Mom' });
  const r = await checkAddress(NEW, { url: 'http://node', book, knowledge, fetchFn: node({ history: {} }) });
  assert.equal(r.verdict.level, 'warning', 'nobody ever used it: still amber, even though it is "Mom" in the book');
  assert.ok(r.findings.every((f) => f.level !== 'ok'));
});

test('AB-145: labels lose every bidi and invisible character (isolates, U+061C, U+180E, fillers too)', async () => {
  const { cleanText } = await import('../src/address-book.js');
  for (const ch of ['‮', '​', '⁦', '⁧', '⁨', '⁩', '؜', '᠎', '﻿', 'ㅤ']) {
    assert.equal(cleanText(`Mom${ch}evil`, 60), 'Mom evil', `U+${ch.codePointAt(0).toString(16)}`);
  }
});
