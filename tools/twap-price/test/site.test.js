import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/twap-price/index.html');
const app = read('site/twap-price/app.js');
const registry = JSON.parse(read('site/tools.json'));

test('the page opens with What / Why / How, and every command has a Copy button', () => {
  const h2 = [...page.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(h2.slice(0, 3), ['What it is', 'Why it matters', 'How to use it']);
  assert.ok(page.includes('<h2>See it for yourself: try to fool the price</h2>'));
  assert.match(page, /<summary>For developers and pool builders<\/summary>/);
  assert.match(page, /Any contract can answer like a price feed, even a fake one/);
  const pres = [...page.matchAll(/<pre id="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pres.length >= 2);
  for (const id of pres) assert.match(page, new RegExp(`data-copy="${id}"`), id);
  assert.equal(page.match(/<pre(?! id=)/g), null, 'every <pre> needs an id and a Copy button');
});

test('read only: no key fields, no signing, chain data shown as text', () => {
  for (const code of [app, ...['twap', 'read', 'aggregate', 'simulate', 'abi', 'index'].map((f) => read(`tools/twap-price/src/${f}.js`))]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|sendTransaction|kondor|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const field of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) {
    assert.doesNotMatch(field[0], /key|seed|phrase|password|mnemonic|secret|wif/i, field[0]);
  }
  assert.match(page, /Read only: nothing is signed or sent, and no wallet is needed/);
});

test('scripts come from this site only, and the CSP allows nothing else', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  const inline = [...page.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline[0]).digest('base64')}'`));
  for (const host of [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname)) {
    assert.equal(host, 'github.com');
  }
});

test('the page is listed as live, and its code is copied into the site', () => {
  const entry = registry.tools.find((t) => t.id === 'twap-price');
  assert.equal(entry.status, 'live');
  assert.equal(entry.page, 'twap-price');
  assert.ok(TOOL_SOURCES.includes('tools/twap-price/src'));
  for (const m of app.matchAll(/'\.\.\/lib\/(tools\/[^']+)'/g)) {
    assert.ok(TOOL_SOURCES.some((s) => m[1].startsWith(`${s}/`)), m[1]);
    assert.ok(read(m[1]).length > 0, m[1]);
  }
});

test('nothing has to be typed: the pool list is filled in, typing is only under "advanced"', () => {
  assert.match(page, /<select id="source"><\/select>/);
  assert.match(app, /for \(const feed of KNOWN_FEEDS\) \$\('source'\)\.append\(new Option\(feed\.label, feed\.id\)\)/);
  assert.match(app, /\$\('source'\)\.value = KNOWN_FEEDS\[0\]\.id/);
  const advanced = page.slice(page.indexOf('<details id="advanced">'), page.indexOf('</details>', page.indexOf('<details id="advanced">')));
  const inputs = [...page.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(inputs.length >= 4);
  for (const input of inputs) assert.ok(advanced.includes(input), `outside "advanced": ${input}`);
});

test('the "fake feed" warning is where people type their own contract, and typing there switches the list', () => {
  const advanced = page.slice(page.indexOf('<details id="advanced">'), page.indexOf('</details>', page.indexOf('<details id="advanced">')));
  assert.match(advanced, /Any contract can answer like a price feed, even a fake one/);
  assert.match(app, /\$\('advanced'\)\.addEventListener\('toggle'/);
  assert.match(app, /for \(const id of \['feed', 'token-a', 'token-b', 'custom-url'\]\)/);
  assert.match(app, /no trade or deposit yet, so it has no average price yet/);
});
