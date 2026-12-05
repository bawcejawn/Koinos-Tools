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
  for (const h3 of ['Try it: demo mode', 'Check a real price feed', 'For developers']) assert.ok(page.includes(`<h3>${h3}</h3>`), h3);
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
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('scripts come from this site only, and the CSP allows nothing else', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../assets/copy.js', 'app.js']);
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
