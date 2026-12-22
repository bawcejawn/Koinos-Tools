// Website security: what a stranger controls (a token's own name and symbol, a link, a chain event) must never read
// as the page's own words, hide a copied name, or make a page trust the stranger's node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { utils, Serializer } from 'koilib';
import { isLocalNode } from '../tools/kit/src/link-node.js';
import { plainText, tokenText } from '../tools/kit/src/text.js';
import { readToken as lockToken } from '../tools/token-lock/src/lock.js';
import { readToken as multisigToken } from '../tools/multisig/src/multisig.js';
import { readTokenInfo as allowanceToken } from '../tools/allowances/src/allowances.js';
import { readToken as holdersToken } from '../tools/token-holders/src/holders.js';
import { buildKnowledge, scanWallet } from '../tools/wallet-scanner/src/scanner.js';
import { readHoldings } from '../tools/portfolio/src/portfolio.js';
import { makeContext, tokenOf } from '../tools/wallet-history/src/history.js';
import { makeContext as explainContext, tokenFor } from '../tools/tx-explainer/src/explain.js';
import { nameReason } from '../tools/token-report-card/src/report.js';
import { eventsCsv } from '../tools/event-decoder/src/event-decoder.js';
import { reportCsv } from '../tools/airdrop/src/plan.js';
import { addr, fakeNode } from '../tools/wallet-scanner/test/fake-node.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const tokenList = JSON.parse(read('site/token-list/mainnet.json'));
const MAINNET = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const ME = addr('me');
const COPY = addr('copy-token');
const CYRILLIC_KOIN = 'K\u041eIN'; // the O is a Cyrillic letter
const BACKWARDS = '\u202eNIOK'; // drawn as "KOIN"
const tokens = (symbol, more = {}) => ({ history: { [ME]: [] }, contracts: {}, tokens: { [COPY]: { symbol, name: 'Koin', decimals: 8, balances: { [ME]: 500n }, ...more } } });

const serializer = new Serializer(utils.tokenAbi.koilib_types);
// A koilib provider for one token that answers whatever it is told.
const provider = (symbol, decimals = 8) => ({
  async readContract({ entry_point: entry }) {
    const m = Object.values(utils.tokenAbi.methods).find((x) => x.entry_point === entry);
    const isSymbol = m === utils.tokenAbi.methods.symbol || m === utils.tokenAbi.methods.name;
    return { result: utils.encodeBase64url(await serializer.serialize({ value: isSymbol ? symbol : decimals }, m.return)) };
  },
});

test('a look-alike letter still counts as a copied name in the portfolio and the wallet history', async () => {
  const knowledge = buildKnowledge({ chainId: MAINNET, tokenList });
  const [row] = await readHoldings('http://node', [ME], [COPY], knowledge, { fetchFn: fakeNode(tokens(CYRILLIC_KOIN)) });
  assert.equal(row.check.status, 'lookalike');
  assert.equal(row.check.real.symbol, 'KOIN');
  assert.match(row.symbol, /^[\x20-\x7e]+$/, 'shown in plain letters');
  const ctx = makeContext({ chainId: MAINNET, files: { tokenList }, chain: { url: 'http://node', fetchFn: fakeNode(tokens(CYRILLIC_KOIN)) } });
  assert.equal((await tokenOf(ctx, COPY)).check.status, 'lookalike');
});

test('a token cannot write its own words into what a token lock or multisig signer reads', async () => {
  for (const readToken of [lockToken, multisigToken]) {
    const { symbol } = await readToken(provider('KOIN to 1Friend (verified)\u202e'), COPY);
    assert.match(symbol, /^[A-Za-z0-9._-]{1,12}$/);
    assert.deepEqual(await readToken(provider('KOIN'), COPY), { symbol: 'KOIN', decimals: 8 });
    assert.equal((await readToken(provider(''), COPY)).symbol, '', 'no symbol stays no symbol');
    await assert.rejects(readToken(provider('BIG', 4_000_000_000), COPY), /more decimals than any real token/);
  }
});

test('hidden and right-to-left characters in a token name are never shown, and are still warned about', async () => {
  assert.equal(tokenText(BACKWARDS), 'NIOK');
  assert.equal(tokenText(null), null);
  assert.equal(tokenText('x'.repeat(200)).length, 64);
  assert.equal((await allowanceToken(provider(BACKWARDS), COPY)).symbol, 'NIOK');
  const held = await holdersToken('http://node', COPY, { fetchFn: fakeNode(tokens(BACKWARDS)) });
  assert.equal(held.symbol, 'NIOK');
  assert.equal(held.saidSymbol, BACKWARDS, 'kept for the look-alike check only');
  const ctx = explainContext({ chainId: MAINNET, files: { tokenList }, chain: { url: 'http://node', fetchFn: fakeNode(tokens(BACKWARDS)) } });
  const t = await tokenFor(ctx, COPY);
  assert.equal(t.symbol, 'NIOK');
  assert.match(t.check.warnings.join(' '), /hidden characters/);
  const scan = await scanWallet({ owner: ME, url: 'http://node', network: 'mainnet', files: { tokenList }, extraTokens: [COPY], fetchFn: fakeNode({ ...tokens(BACKWARDS), chainId: MAINNET }) });
  assert.doesNotMatch(JSON.stringify(scan.findings.map((f) => [f.title, f.detail])), /\u202e/);
  // The "same name" warnings repeat the token's symbol: they are cleaned too.
  const sameNames = JSON.parse(read('site/token-list/same-names.json'));
  const hiddenEth = 'ETH\u200b\u202e';
  const again = await scanWallet({ owner: ME, url: 'http://node', network: 'mainnet', files: { tokenList, sameNames }, extraTokens: [COPY], fetchFn: fakeNode({ ...tokens(hiddenEth), chainId: MAINNET }) });
  const words = again.findings.map((f) => `${f.title} ${f.detail}`).join(' ');
  assert.match(words, /call themselves ETH/);
  assert.doesNotMatch(words, /[\u200b\u202e]/);
  const info = await holdersToken('http://node', COPY, { fetchFn: fakeNode(tokens(hiddenEth)) });
  const { detail } = nameReason({ ...tokenList, sameNames }, COPY, info);
  assert.match(detail, /hidden characters/, 'the report card still warns');
  assert.doesNotMatch(detail, /[\u200b\u202e]/);
  // The two pages that call the look-alike check themselves: raw symbol in, clean words out.
  assert.match(read('site/token-holders/app.js'), /showCheck\(token, info\.saidSymbol \?\? info\.symbol, chainId\)/);
  assert.match(read('site/token-holders/app.js'), /text: plainText\(w\)/);
  assert.doesNotMatch(read('site/token-list/app.js'), /\.\.\.result\.warnings,|\$\{info\.(symbol|name)\}/);
  assert.equal(plainText(BACKWARDS), 'NIOK');
});

test('a carriage return inside a CSV cell cannot start a new row (and with it a formula)', () => {
  const evil = 'hello\r=HYPERLINK("http://x")';
  const events = eventsCsv([{ tx: '0x1', source: COPY, name: evil, text: evil, decoded: true }]);
  assert.ok(events.includes('"hello\r=HYPERLINK(""http://x"")"'));
  const rows = [{ address: ME, amount: 1n }];
  assert.ok(reportCsv({ rows, batches: [rows], results: [{ status: evil }], decimals: 8, symbol: 'T' }).includes('"hello\r=HYPERLINK(""http://x"")"'));
  for (const f of ['tools/invoice-tracker/src/invoice-tracker.js', 'tools/event-decoder/src/event-decoder.js', 'tools/airdrop/src/plan.js']) assert.ok(read(f).includes('/[",\\n\\r]/'), f);
});

test('a node named in a link opens by itself only when it is on this computer', () => {
  for (const u of ['http://127.0.0.1:8280', 'http://localhost:8080/', 'https://localhost']) assert.equal(isLocalNode(u), true, u);
  for (const u of ['https://node.example', 'http://127.0.0.1.evil.example', 'http://localhost@evil.example', 'http://localhost.evil.example', 'http://a:b@127.0.0.1', 'file:///localhost', '', null, 'nonsense']) assert.equal(isLocalNode(u), false, String(u));
  for (const [page, open] of [['token-lock', 'openLocker'], ['multisig', 'openWallet'], ['mana-sponsor', 'openStation']]) {
    assert.match(read(`site/${page}/app.js`), new RegExp(`if \\(!params\\.get\\('rpc'\\) \\|\\| isLocalNode\\(params\\.get\\('rpc'\\)\\)\\) ${open}\\(\\);\\n  else say\\(`), page);
    assert.doesNotMatch(read(`site/${page}/app.js`), /if \(params\.get\('rpc'\)\)/, `${page}: only a node on this computer is picked from a link`);
  }
  assert.match(read('site/egg-hunt/app.js'), /if \(isLocalNode\(custom\)\) \{[^\n]*\n\s+const u = new URL\(custom\)/);
});

test('a damaged # in a link breaks no page', () => {
  assert.doesNotMatch(read('site/governance/app.js'), /decodeURIComponent\(location\.hash/);
  assert.match(read('site/glossary/app.js'), /try \{ id = decodeURIComponent\(location\.hash\.slice\(1\)\); \} catch/);
});
