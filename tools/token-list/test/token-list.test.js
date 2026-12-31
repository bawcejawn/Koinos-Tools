import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ENTRY_POINTS, MAINNET_CHAIN_ID, STANDARD, checkToken, compareWithChain, decodeField1, hasHiddenLetters, nearMiss,
  look, readChainId, readTokenInfo, readsLike, sameLook, search, validateList,
} from '../src/token-list.js';
import { recheck } from '../src/recheck.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const FAKE_USDT = '19WrWze3XAoMa3Mwqys4rJMP6emZX2wfpH';
const OTHER = '1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD';
const SRC = [{ name: 'Test source', url: 'https://example.org/source' }];

const sample = () => ({
  name: 'Test list',
  standard: STANDARD,
  version: { major: 1, minor: 0, patch: 0 },
  updated: '2026-12-05',
  network: 'mainnet',
  chainId: MAINNET_CHAIN_ID,
  tokens: [
    { address: KOIN, symbol: 'KOIN', name: 'Koin', decimals: 8, sources: SRC, checked: '2026-12-05' },
    { address: VUSDT, symbol: 'vUSDT', name: 'Vortex USDT', decimals: 8, apps: [{ name: 'Vortex bridge', url: 'https://vortexbridge.io' }], sources: SRC, checked: '2026-12-05' },
  ],
  lookalikes: [
    { chain: 'koinos', address: FAKE_USDT, symbol: 'USDT', looksLike: VUSDT, reason: 'Not vUSDT.', sources: SRC, checked: '2026-12-05' },
  ],
});

test('look() reads symbols the way people do', () => {
  const koin = look('KOIN');
  for (const copy of ['koin', 'K O I N', 'K.O-I_N', 'K0IN', 'KO1N', 'KOlN', 'КОIN', 'ΚΟΙΝ', 'ＫＯＩＮ', 'KÖIN', 'K​OIN', 'KОΙN']) {
    assert.equal(look(copy), koin, copy);
  }
  assert.equal(look('vUSDТ'), look('vUSDT')); // Cyrillic Т
  assert.equal(look('VН P'), look('VHP')); // Cyrillic Н
  assert.equal(look('U5DT'), look('USDT'));
  assert.notEqual(look('KOIN'), look('KOINDX'));
  assert.notEqual(look('USDT'), look('vUSDT'));
  assert.equal(look(''), '');
  assert.equal(look(null), '');
  assert.equal(look('🙂'), '');
});

test('hasHiddenLetters() spots letters outside plain text', () => {
  assert.equal(hasHiddenLetters('KOIN'), false);
  assert.equal(hasHiddenLetters('KОIN'), true);
  assert.equal(hasHiddenLetters('KOIN​'), true);
});

test('validateList() accepts a good list and the shipped list', () => {
  assert.deepEqual(validateList(sample()), []);
});

test('validateList() rejects bad lists, one problem at a time', () => {
  const cases = [
    [(l) => { l.standard = 'other/1'; }, /standard/],
    [(l) => { l.version = { major: 1 }; }, /version/],
    [(l) => { l.updated = 'yesterday'; }, /updated/],
    [(l) => { l.chainId = 'abc'; }, /mainnet chain id/],
    [(l) => { l.tokens[0].address = '0xabc'; }, /Koinos address/],
    [(l) => { l.tokens[0].address = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHk0'; }, /Koinos address/], // 0 is not base58
    [(l) => { l.tokens.push({ ...l.tokens[0] }); }, /listed twice/],
    [(l) => { l.tokens[1].symbol = 'K0IN'; l.tokens[1].address = OTHER; }, /reads the same as/],
    [(l) => { l.tokens[0].symbol = 'KОIN'; }, /plain letters/],
    [(l) => { l.tokens[0].symbol = '<b>'; }, /plain letters/],
    [(l) => { l.tokens[0].symbol = 'A'.repeat(17); }, /plain letters/],
    [(l) => { l.tokens[0].name = ''; }, /name/],
    [(l) => { l.tokens[0].decimals = '8'; }, /decimals/],
    [(l) => { l.tokens[0].decimals = 19; }, /decimals/],
    [(l) => { l.tokens[0].website = 'http://koinos.io'; }, /website/],
    [(l) => { l.tokens[0].website = 'javascript:alert(1)'; }, /website/],
    [(l) => { l.tokens[0].logoURI = 'ipfs://abc'; }, /logoURI/],
    [(l) => { l.tokens[1].apps[0].url = 'javascript:alert(1)'; }, /apps\[0\]\.url/],
    [(l) => { l.tokens[1].apps[0].name = ''; }, /apps\[0\]\.name/],
    [(l) => { l.tokens[0].sources = []; }, /sources/],
    [(l) => { delete l.tokens[0].sources; }, /sources/],
    [(l) => { l.tokens[0].checked = '5 Dec'; }, /checked/],
    [(l) => { l.tokens[0].allowances = 'yes'; }, /allowances/],
    [(l) => { l.tokens[0].extra = 1; }, /unknown field/],
    [(l) => { l.tokens[0].otherChains = [{ chain: 'ethereum', symbol: 'vKOIN', address: '0x12' }]; }, /ethereum address/],
    [(l) => { l.tokens[0].otherChains = [{ chain: 'koinos', symbol: 'X', address: KOIN }]; }, /otherChains\[0\]\.chain/],
    [(l) => { l.lookalikes[0].looksLike = OTHER; }, /looksLike/],
    [(l) => { l.lookalikes[0].address = KOIN; }, /also listed as a verified token/],
    [(l) => { l.lookalikes[0].chain = 'bitcoin'; }, /chain must be/],
    [(l) => { l.lookalikes[0].reason = ''; }, /reason/],
    [(l) => { l.lookalikes[0].sources = [{ name: 'x', url: 'ftp://x' }]; }, /sources\[0\]\.url/],
    [(l) => { l.tokens = {}; }, /tokens must be an array/],
  ];
  for (const [change, expected] of cases) {
    const list = sample();
    change(list);
    const errors = validateList(list);
    assert.ok(errors.some((e) => expected.test(e)), `${expected}: got ${JSON.stringify(errors)}`);
  }
  assert.deepEqual(validateList(null), ['the list is not a JSON object']);
});

test('checkToken(): matched by address only, never by symbol', () => {
  const list = sample();
  assert.equal(checkToken(list, { address: KOIN }).status, 'verified');
  assert.equal(checkToken(list, { address: KOIN, symbol: 'KOIN' }).warnings.length, 0);
  assert.match(checkToken(list, { address: KOIN, symbol: 'XYZ' }).warnings[0], /list says "KOIN"/);
  const known = checkToken(list, { address: FAKE_USDT, symbol: 'USDT' });
  assert.equal(known.status, 'known-lookalike');
  assert.equal(known.real.address, VUSDT);
  // A token called exactly "KOIN" at another address is a look-alike, not KOIN.
  const copy = checkToken(list, { address: OTHER, symbol: 'KOIN' });
  assert.equal(copy.status, 'lookalike');
  assert.equal(copy.real.address, KOIN);
  const sneaky = checkToken(list, { address: OTHER, symbol: 'v USDТ' });
  assert.equal(sneaky.status, 'lookalike');
  assert.match(sneaky.warnings[0], /other alphabets/);
  assert.equal(checkToken(list, { address: OTHER, symbol: 'KCT' }).status, 'unknown');
  assert.equal(checkToken(list, { address: OTHER }).status, 'unknown');
  assert.equal(checkToken(list, {}).status, 'unknown');
});

test('search(): what the page answers for each kind of input', () => {
  const list = sample();
  const koin = search(list, 'koin');
  assert.deepEqual(koin.verified.map((t) => t.symbol), ['KOIN']);
  // A symbol match wins over name matches (many names contain "koin").
  assert.deepEqual(search({ ...list, tokens: [...list.tokens, { ...list.tokens[1], address: OTHER, symbol: 'BTK', name: 'Bitkoin' }] }, 'KOIN').verified.map((t) => t.symbol), ['KOIN']);
  assert.deepEqual(search({ ...list, tokens: [...list.tokens, { ...list.tokens[1], address: OTHER, symbol: 'BTK', name: 'Bitkoin' }] }, 'bitkoin').verified.map((t) => t.symbol), ['BTK']);
  assert.equal(koin.verdict, 'good');
  assert.equal(koin.disguised, false);

  const disguised = search(list, 'KОIN'); // Cyrillic О
  assert.equal(disguised.disguised, true);
  assert.equal(disguised.verdict, 'danger');

  const usdt = search(list, 'USDT'); // only a copy uses this name
  assert.deepEqual(usdt.lookalikes.map((l) => l.address), [FAKE_USDT]);
  assert.deepEqual(usdt.verified.map((t) => t.symbol), ['vUSDT']); // the real one is shown too
  assert.equal(usdt.verdict, 'unsure');

  const byAddress = search(list, ` ${FAKE_USDT} `);
  assert.equal(byAddress.verdict, 'danger');
  assert.deepEqual(byAddress.verified.map((t) => t.symbol), ['vUSDT']);

  assert.equal(search(list, VUSDT).verdict, 'good');
  assert.deepEqual(search(list, 'vortex').verified.map((t) => t.symbol), ['vUSDT']);
  assert.equal(search(list, 'vortex').verdict, 'good');
  assert.equal(search(list, 'zz').verified.length, 0); // names need 3+ letters
  assert.equal(search(list, '').verdict, 'unsure');
  assert.equal(search(list, '!!!').verdict, 'unsure');
  assert.equal(search(list, OTHER).verified.length, 0);
});

// ---------- reading from the chain, with a stand-in node ----------

const enc = (bytes) => Buffer.from(bytes).toString('base64url');
const str = (s) => { const b = Buffer.from(s); return enc([0x0a, b.length, ...b]); };
const u32 = (n) => (n === 0 ? '' : enc([0x08, ...varint(n)]));
function varint(n) {
  const out = [];
  let v = n;
  while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
  return out;
}

function fakeNode(tokens, { chainId = MAINNET_CHAIN_ID, calls = [] } = {}) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, ...body });
    const reply = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (body.method === 'chain.get_chain_id') return reply({ chain_id: chainId });
    if (body.method === 'chain.read_contract') {
      const t = tokens[body.params.contract_id];
      if (!t) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'contract does not exist' } }) };
      const by = { [ENTRY_POINTS.symbol]: str(t.symbol), [ENTRY_POINTS.name]: str(t.name), [ENTRY_POINTS.decimals]: u32(t.decimals) };
      const value = by[body.params.entry_point];
      return reply(value ? { result: value } : {});
    }
    throw new Error(`unexpected ${body.method}`);
  };
}

test('decodeField1() reads Koinos string and number results', () => {
  assert.equal(decodeField1(Buffer.from(str('KOIN'), 'base64url'), 'string'), 'KOIN');
  assert.equal(decodeField1(new Uint8Array([0x08, 0x08]), 'uint32'), 8);
  assert.equal(decodeField1(new Uint8Array([0x08, 0xac, 0x02]), 'uint32'), 300);
  assert.equal(decodeField1(new Uint8Array([]), 'uint32'), 0);
  assert.equal(decodeField1(new Uint8Array([]), 'string'), '');
  // Other fields are skipped.
  assert.equal(decodeField1(new Uint8Array([0x10, 0x05, 0x0a, 0x01, 0x41]), 'string'), 'A');
  assert.throws(() => decodeField1(new Uint8Array([0x0a, 0x05, 0x41]), 'string'), /cut-off/);
  assert.throws(() => decodeField1(new Uint8Array([0x08, 0xff]), 'uint32'), /bad number/);
  assert.throws(() => decodeField1(new Uint8Array([0x0b]), 'string'), /unexpected/);
});

test('readTokenInfo() reads symbol, name and decimals, read only', async () => {
  const calls = [];
  const fetchFn = fakeNode({ [KOIN]: { symbol: 'KOIN', name: 'Koin', decimals: 8 }, [OTHER]: { symbol: 'PACKS', name: 'Packs', decimals: 0 } }, { calls });
  assert.deepEqual(await readTokenInfo('https://node.test', KOIN, { fetchFn }), { symbol: 'KOIN', name: 'Koin', decimals: 8 });
  assert.deepEqual(await readTokenInfo('https://node.test', OTHER, { fetchFn }), { symbol: 'PACKS', name: 'Packs', decimals: 0 });
  assert.ok(calls.every((c) => c.method === 'chain.read_contract' && c.params.args === ''));
  assert.equal(await readChainId('https://node.test', { fetchFn }), MAINNET_CHAIN_ID);
  await assert.rejects(readTokenInfo('https://node.test', VUSDT, { fetchFn }), /contract does not exist/);
  await assert.rejects(readTokenInfo('https://node.test', 'not-an-address', { fetchFn }), /not a Koinos address/);
  await assert.rejects(readTokenInfo('https://node.test', KOIN, { fetchFn: async () => ({ ok: false, status: 502 }) }), /HTTP 502/);
  const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(readTokenInfo('https://node.test', KOIN, { fetchFn: hang, timeoutMs: 20 }), /no answer from the node/);
});

test('compareWithChain() flags symbol and decimals, and only notes names', () => {
  const entry = { symbol: 'KOIN', name: 'Koin', decimals: 8 };
  assert.deepEqual(compareWithChain(entry, { symbol: 'KOIN', name: 'Koin', decimals: 8 }), { problems: [], notes: [] });
  const off = compareWithChain(entry, { symbol: 'KOlN', name: 'Koinos', decimals: 6 });
  assert.equal(off.problems.length, 2);
  assert.equal(off.notes.length, 1);
});

test('recheck() compares the whole list with the chain, and fails on a mismatch', async () => {
  const quiet = () => {};
  const chain = {
    [KOIN]: { symbol: 'KOIN', name: 'Koin', decimals: 8 },
    [VUSDT]: { symbol: 'vUSDT', name: 'Vortex USDT', decimals: 8 },
    [FAKE_USDT]: { symbol: 'USDT', name: 'Tether', decimals: 6 },
  };
  const good = await recheck({ list: sample(), nodes: ['https://a.test'], options: { fetchFn: fakeNode(chain) }, log: quiet });
  assert.equal(good.ok, true, good.problems.join('\n'));

  const changed = { ...chain, [VUSDT]: { symbol: 'vUSDT', name: 'Vortex USDT', decimals: 6 } };
  const bad = await recheck({ list: sample(), nodes: ['https://a.test'], options: { fetchFn: fakeNode(changed) }, log: quiet });
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join('\n'), /decimals on chain are 6/);

  const missing = { [KOIN]: chain[KOIN], [FAKE_USDT]: chain[FAKE_USDT] };
  const gone = await recheck({ list: sample(), nodes: ['https://a.test'], options: { fetchFn: fakeNode(missing), retry: { firstWaitMs: 1 } }, log: quiet });
  assert.match(gone.problems.join('\n'), /could not read it/);

  // A node on another chain is skipped; with no right node, it stops.
  await assert.rejects(recheck({ list: sample(), nodes: ['https://a.test'], options: { fetchFn: fakeNode(chain, { chainId: 'other' }) }, log: quiet }), /no node/);
  const broken = sample();
  broken.tokens[0].decimals = 'x';
  assert.equal((await recheck({ list: broken, nodes: [], log: quiet })).ok, false);
});

// ---------- tiers (Carl, 2026-12-05: list every token found, not only one exchange's) ----------

const CODE = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';
const FOUND = '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ';
const FOUND2 = '1HpqHhCQPqeJf15MwAGF6RmhJ9aet8Hd5k';
const tiered = () => {
  const list = sample();
  list.codeTemplates = [{ codeSha256: CODE, name: 'Template', note: 'Checked.', sources: SRC, checked: '2026-12-05' }];
  list.tokens.push(
    { address: FOUND, symbol: 'RLE', name: 'RL-ENERGY', decimals: 8, tier: 'known-code', codeSha256: CODE, sources: SRC, checked: '2026-12-05' },
    { address: FOUND2, symbol: 'Kat 😺', name: 'Kat', decimals: 8, tier: 'unreviewed', sources: SRC, checked: '2026-12-05' },
  );
  return list;
};

test('tiers: a valid tiered list, and the rules that keep tiers honest', () => {
  assert.deepEqual(validateList(tiered()), []);
  const cases = [
    [(l) => { l.tokens[2].tier = 'trusted'; }, /tier must be one of/],
    [(l) => { l.tokens[2].codeSha256 = 'b'.repeat(64); }, /codeSha256 of one of the codeTemplates/],
    [(l) => { delete l.tokens[2].codeSha256; }, /codeSha256 of one of the codeTemplates/],
    [(l) => { l.tokens[2].codeSha256 = 'XYZ'; }, /64 lowercase hex/],
    [(l) => { l.codeTemplates[0].codeSha256 = 'abc'; }, /codeTemplates\[0\]: codeSha256/],
    [(l) => { l.codeTemplates.push({ ...l.codeTemplates[0] }); }, /listed twice/],
    [(l) => { l.codeTemplates[0].sources = []; }, /sources/],
    [(l) => { l.codeTemplates = {}; }, /codeTemplates must be an array/],
    [(l) => { l.tokens[3].symbol = 'K0IN'; }, /reads the same as verified/], // a copy of a verified name is never a token
    [(l) => { l.tokens[3].symbol = 'bad\u0000'; }, /control characters/],
    [(l) => { l.tokens[3].symbol = 'x'.repeat(33); }, /1 to 32/],
    [(l) => { l.lookalikes[0].looksLike = FOUND; }, /verified token/], // only verified tokens can be copied
  ];
  for (const [change, expected] of cases) {
    const list = tiered();
    change(list);
    const errors = validateList(list);
    assert.ok(errors.some((e) => expected.test(e)), `${expected}: got ${JSON.stringify(errors)}`);
  }
  // Two unverified tokens may share a symbol (nobody is claiming to be the real one).
  const twins = tiered();
  twins.tokens.push({ ...twins.tokens[3], address: OTHER });
  assert.deepEqual(validateList(twins), []);
});

test('tiers: only verified tokens are "verified"; others are "listed", and copies are still caught', () => {
  const list = tiered();
  const known = checkToken(list, { address: FOUND });
  assert.equal(known.status, 'listed');
  assert.equal(known.token.tier, 'known-code');
  assert.equal(checkToken(list, { address: FOUND2, symbol: 'Kat 😺' }).status, 'listed');
  // A listed token whose chain symbol now reads like a verified one is reported as a look-alike.
  const renamed = checkToken(list, { address: FOUND2, symbol: 'KOIN' });
  assert.equal(renamed.status, 'lookalike');
  assert.equal(renamed.real.address, KOIN);
  // A new token named like an unverified one is not a "look-alike": nothing is claimed about it.
  assert.equal(checkToken(list, { address: OTHER, symbol: 'RLE' }).status, 'unknown');

  const rle = search(list, 'rle');
  assert.deepEqual(rle.verified, []);
  assert.deepEqual(rle.listed.map((t) => t.symbol), ['RLE']);
  assert.equal(rle.verdict, 'unsure');
  assert.equal(search(list, FOUND).verdict, 'unsure');
  assert.deepEqual(search(list, FOUND).listed.map((t) => t.address), [FOUND]);
  assert.equal(search(list, 'koin').verdict, 'good');
  assert.deepEqual(search(list, 'koin').listed, []);
});

test('AB-130: Armenian, Cherokee, Lisu, small-capital and unmapped look-alike letters still read as the real symbol', async () => {
  const { mergeFound } = await import('../src/merge-found.js');
  const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  const FAKE = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
  const list = {
    standard: STANDARD, name: 'test', version: { major: 1, minor: 0, patch: 0 }, updated: '2026-12-10', network: 'mainnet', chainId: MAINNET_CHAIN_ID,
    tokens: [{ address: KOIN, symbol: 'KOIN', name: 'Koin', decimals: 8, sources: [{ name: 'koinos', url: 'https://koinos.io' }], checked: '2026-12-10' }],
    lookalikes: [],
  };
  const copies = [
    'KՕIN', 'kօin', // Armenian capital / small OH
    'ᏦᎤᎥᏁ', // Cherokee: Ꮶ Ꭴ Ꭵ Ꮑ (Ꭴ is unmapped: a wildcard)
    'ꓗꓳꓲꓠ', // Lisu ꓗꓳꓲꓠ
    'ᴋᴏɪɴ', // small capitals ᴋᴏɪɴ
    'KഠIN', // Malayalam ഠ: no mapping at all, still one letter standing for the O
    'K0IN', 'KO1N',
  ];
  for (const sym of copies) assert.equal(checkToken(list, { address: FAKE, symbol: sym }).status, 'lookalike', JSON.stringify(sym));
  // never dropped: an unmapped letter is a '?', so "KՕIN" is not "KIN", and a symbol made only of unknown letters matches nothing
  assert.equal(look('KഠIN'), 'k?in');
  assert.equal(sameLook('k?in', 'koin'), true);
  assert.equal(sameLook('k?in', 'kin'), false);
  assert.equal(sameLook('????', 'koin'), false);
  assert.equal(checkToken(list, { address: FAKE, symbol: 'KONG' }).status, 'unknown');
  // the token-list merge files a copy found on chain under lookalikes
  const report = { readAt: '2026-12-10T00:00:00Z', tokens: [{ address: FAKE, symbol: 'KՕIN', name: 'Koin', decimals: 8, foundIn: [{ source: 'koindx-pools', pools: 1 }] }] };
  const { list: out } = mergeFound(list, report);
  assert.ok(out.lookalikes.some((l) => l.address === FAKE));
  assert.ok(!out.tokens.some((t) => t.address === FAKE));
});

// Audit, 2026-12-22: signs, currency symbols and drawn letters were dropped, so these came back "unknown".
const DISGUISED = {
  KOIN: ['KO|N', 'KO!N', 'KO/N', 'KO\\N', 'KO¡N', 'K()IN', 'K[]IN', 'K{}IN', 'K<>IN', 'K@IN', 'K*IN', 'K°IN', 'K●IN', 'K⭕IN', 'K0|N', '$KO|N', 'KO|N!', '|<OIN', '|<()||\\|', 'KOI|\\|', '₭OIN', 'KOI₦', '🅺🅞🅘🅝', '🇰🇴🇮🇳', 'K🪙IN', 'K💰IN', 'К()ӀN', 'K O | N', 'K\u200b()IN'],
  vUSDT: ['vU$DT', '\\/USDT', 'vUSD₮', 'vU§DT', 'vUSD7', 'vUSD†', '√USDT'],
  VHP: ['VH₽', 'VH₱', 'V#P', '\\/HP', 'V|-|P', 'VH|>', 'VVHP'.slice(1)],
};

test('signs, currency symbols, digits and drawn letters are read as the letters they look like', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  for (const [real, copies] of Object.entries(DISGUISED)) {
    for (const copy of copies) {
      const r = checkToken(list, { address: '1FakeToken2222222222222222222222222', symbol: copy });
      assert.equal(r.status, 'lookalike', copy);
      assert.equal(r.real.symbol, real, copy);
      if (copy.toLowerCase() !== real.toLowerCase()) assert.equal(search(list, copy).verdict, 'danger', `typed: ${copy}`);
    }
  }
});

test('readsLike(): never quieter than look(), and other names are left alone', () => {
  for (const copy of ['$KOIN', 'KOIN!', '#KOIN', 'K.O.I.N', 'K-O/I|N', 'KՕIN']) assert.ok(readsLike(copy, 'KOIN'), copy);
  for (const [text, symbol] of [['KOINDX', 'KOIN'], ['K9', 'KG'], ['K6', 'KG'], ['1UP', 'UP'], ['UP2', 'UP'], ['KOIN2', 'KOIN'], ['KON', 'KOIN'], ['USD+', 'USDT'], ['USDT', 'vUSDT'], ['BTC/USD', 'BTC'], ['A$AP', 'GAS'],
    ['🙂🙂🙂🙂', 'KOIN'], ['🔥', 'KG'], ['$$$', 'KAN'], ['!!!', 'KOIN'], ['', 'KOIN'], ['KOIN', ''], [null, 'KOIN'], [undefined, undefined]]) assert.equal(readsLike(text, symbol), false, `${text} ~ ${symbol}`);
  // An unknown letter stands for one letter, for at most half of the name.
  assert.equal(readsLike('ツツ|N', 'KOIN'), true);
  assert.equal(readsLike('ツツツ|', 'KOIN'), false);
  assert.equal(readsLike('|'.repeat(5000), 'KOIN'), false, 'a very long symbol is answered at once');
});

test('every token name on the chain: the new reading flags no honest name', () => {
  const index = JSON.parse(readFileSync(new URL('../../chain-memory/data/mainnet/contract-index.json', import.meta.url), 'utf8'));
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const real = list.tokens.filter((t) => (t.tier ?? 'verified') === 'verified');
  const symbols = [...new Set(index.contracts.filter((c) => c.token).map((c) => c.token.symbol))];
  assert.ok(symbols.length > 200);
  // A plain name (letters and digits only) may read like a verified one only when it did before (look()).
  const plain = symbols.filter((s) => /^[A-Za-z0-9]+$/.test(s));
  assert.ok(plain.length > 200);
  for (const s of plain) for (const t of real) if (readsLike(s, t.symbol)) assert.equal(look(s), look(t.symbol), `${s} ~ ${t.symbol}`);
});

test('a token with a giant name cannot freeze the page, and is always warned about (review of PR 329)', () => {
  const read = (p) => JSON.parse(readFileSync(new URL(`../../../site/token-list/${p}`, import.meta.url), 'utf8'));
  const list = { ...read('mainnet.json'), sameNames: read('same-names.json') };
  const check = (symbol) => checkToken(list, { address: '1FakeToken2222222222222222222222222', symbol });
  check('warm up');
  for (const symbol of [`Z${'|'.repeat(1_000_000)}Q`, `KOIN${'🪙'.repeat(500_000)}`, 'O'.repeat(1_000_000)]) {
    const start = performance.now();
    const r = check(symbol);
    const ms = performance.now() - start;
    assert.ok(ms < 1500, `${ms} ms`); // was 5,200 ms; about 200 to 300 ms here, more on a busy computer
    assert.match(r.warnings.join(' '), /characters long\. Real tokens use a few letters/);
  }
  // Hidden characters cannot push the real letters out of sight.
  assert.equal(check(`${'\u200b'.repeat(5000)}KO|N`).status, 'lookalike');
  for (const pad of [' ', '.', '-', '. ', '|', '🪙', '~_~ ']) assert.equal(check(`${pad.repeat(400)}KO|N`).status, 'lookalike', `padded with ${pad}`);
  assert.equal(check(`KOIN${'!'.repeat(5000)}`).status, 'lookalike');
  assert.equal(check('KOINDXX').warnings.some((w) => /characters long/.test(w)), false);
  // A very long search text is answered at once too.
  const start = performance.now();
  assert.equal(search(list, 'Q'.repeat(100_000)).verified.length, 0);
  assert.ok(performance.now() - start < 1500);
});

test('near misses: one small slip from a verified name is a warning, never a verdict, and no token on chain today is flagged by mistake', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const said = (symbol) => checkToken(list, { address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', symbol });
  for (const [symbol, real] of [['KQIN', 'KOIN'], ['KOJN', 'KOIN'], ['KDIN', 'KOIN'], ['KION', 'KOIN'], ['KOINN', 'KOIN'], ['KKOIN', 'KOIN'], ['vUSOT', 'vUSDT'], ['vUSQC', 'vUSDC'], ['uETH', 'vETH'], ['UHP', 'VHP']]) {
    const r = said(symbol);
    assert.deepEqual([r.status, r.near?.symbol], ['unknown', real], symbol);
    assert.ok(r.warnings.some((w) => w.includes(`is almost ${real}, but it is a different token`) && w.includes(r.near.address)), symbol);
  }
  for (const symbol of ['ETH', 'USDT', 'KON', 'AIKOIN', 'KAS', 'BALL', 'KING', 'GOLD', '', '🪙', 'KQIN'.repeat(3000)]) assert.equal(said(symbol).near, undefined, symbol.slice(0, 20));
  assert.equal(said('KOLN').status, 'lookalike', 'letters that look the same are still the stronger answer');
  assert.equal(nearMiss(list, 'KOIN'), null);
  assert.equal(nearMiss(list, undefined), null);
  const index = JSON.parse(readFileSync(new URL('../../chain-memory/data/mainnet/contract-index.json', import.meta.url), 'utf8'));
  const flagged = index.contracts.filter((c) => c.token && nearMiss(list, c.token.symbol)).map((c) => c.token.symbol);
  assert.deepEqual(flagged, []);
});
