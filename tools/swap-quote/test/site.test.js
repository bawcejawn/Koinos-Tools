import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEMO_TOKENS, MAINNET, bestRoute, demoVenues, describeRoutes, formatAmount, formatBps, parseAmount, venueName } from '../src/index.js';
import { isAddress } from '../src/proto.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/swap-quote/index.html');
const app = read('site/swap-quote/app.js');

test('the page opens with What it is, Why it matters and How to use it', () => {
  const heads = [...page.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(heads.slice(0, 3), ['What it is', 'Why it matters', 'How to use it']);
  assert.ok(page.includes('data-copy="usage"') && page.includes('data-copy="json"'), 'Copy buttons');
  assert.match(page, /never asks for a key or a wallet, and it never swaps anything/);
});

test('the page only reads: no wallet, no keys, text only, and a strict CSP', () => {
  for (const code of [app, ...['amm', 'orderbook', 'router', 'quote', 'chain', 'venues', 'format', 'proto', 'index'].map((f) => read(`tools/swap-quote/src/${f}.js`))]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|localStorage|sessionStorage/);
    assert.doesNotMatch(code, /kondor|signTransaction|privateKey|sendTransaction|transaction_submit|submit_transaction/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.doesNotMatch(page, /<script(?![^>]*src=)[^>]*>/, 'no inline scripts');
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src https://api.koinos.io https://api.koinosblocks.com; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'");
  for (const node of MAINNET.nodes) assert.ok(csp.includes(node), node);
  const links = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of links) assert.equal(host, 'github.com');
  assert.ok(TOOL_SOURCES.includes('tools/swap-quote/src'), 'the page\'s library is copied into site/lib');
  // the page imports only names the library exports
  const imported = app.match(/import \{([^}]+)\} from '\.\.\/lib\/tools\/swap-quote\/src\/index\.js'/)[1].split(',').map((s) => s.trim()).filter(Boolean);
  return import('../src/index.js').then((lib) => {
    for (const name of imported) assert.ok(name in lib, name);
  });
});

test('mainnet settings are the addresses read from the chain', () => {
  assert.equal(MAINNET.koindx.periphery, '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s');
  assert.equal(MAINNET.tradekoinos.contract, '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz');
  assert.deepEqual(MAINNET.tokens.map((t) => t.symbol), ['KOIN', 'VHP', 'vUSDT', 'vUSDC', 'vETH']);
  for (const t of MAINNET.tokens) assert.ok(isAddress(t.address), t.symbol);
  assert.deepEqual([...MAINNET.nodes], ['https://api.koinos.io', 'https://api.koinosblocks.com']);
  assert.ok(Object.isFrozen(MAINNET) && Object.isFrozen(MAINNET.tokens));
});

test('amounts: typed text to raw units and back', () => {
  assert.equal(parseAmount('1', 8), 100000000n);
  assert.equal(parseAmount('0.5', 8), 50000000n);
  assert.equal(parseAmount(' 1,000.25 ', 8), 100025000000n);
  assert.equal(parseAmount('.1', 8), 10000000n);
  assert.equal(parseAmount('1.', 8), 100000000n);
  for (const bad of ['', 'abc', '-1', '1e5', '0', '0.000000001', '1.2.3', '184467440737.09551616', 'Infinity']) {
    assert.throws(() => parseAmount(bad, 8), RangeError, bad);
  }
  assert.equal(formatAmount(123456789012345n, 8), '1,234,567.890123');
  assert.equal(formatAmount(100000000n, 8), '1');
  assert.equal(formatAmount(1n, 8), '0.00000001', 'tiny amounts are not shown as 0');
  assert.equal(formatAmount(0n, 8), '0');
  assert.equal(formatAmount(150n, 2, 2), '1.5');
  assert.equal(formatBps(25), '0.25%');
  assert.equal(formatBps(null), 'unknown');
});

test('routes in plain words', () => {
  const [K, U] = DEMO_TOKENS.map((t) => t.address);
  const tokens = Object.fromEntries(DEMO_TOKENS.map((t) => [t.address, t]));
  const r = bestRoute(demoVenues(), K, U, 100000n * 100000000n, { includeEstimates: true });
  const words = describeRoutes(r, tokens);
  assert.equal(words.length, r.routes.length);
  assert.ok(Math.abs(words.reduce((s, w) => s + w.share, 0) - 100) < 1);
  assert.ok(words.some((w) => w.steps.some((s) => /on Demo order book \(estimate\)/.test(s))));
  assert.match(words[0].steps[0], /^[0-9,.]+ KOIN → [0-9,.]+ (USDT|ETH) on Demo /);
  assert.equal(venueName('koindx'), 'KoinDX');
  assert.equal(venueName('afp'), 'A Few Pools');
  assert.equal(venueName('<b>x</b>'), '<b>x</b>', 'unknown names pass through as text (shown with textContent)');
});

test('UX fix 11: live mode names what it reads and leaves out, a big price loss is red, and A Few Pools comes first', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../../../site/swap-quote/app.js', import.meta.url), 'utf8');
  assert.match(app, /A Few Pools and KoinDX pools/);
  assert.match(app, /mode: 'live', live/, 'real prices first; practice is a choice');
  // Item 94: the line comes from priceWarning (5% or more = 'stop', shown red).
  assert.match(app, /const w = priceWarning\(bps\);/);
  assert.match(app, /w\.level === 'stop' \? 'bad'/);
  assert.match(app, /afpUrl\('swap\.html', \{ from: best\.tokenIn, to: best\.tokenOut/);
  assert.doesNotMatch(app, /innerHTML/);
});
