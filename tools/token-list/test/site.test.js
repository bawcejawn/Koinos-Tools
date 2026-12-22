// The token list web page: safe to show chain and list data, plain words, and demo buttons that
// give the answers the page promises.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { search } from '../src/token-list.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/token-list/index.html');
const app = read('site/token-list/app.js');
const list = JSON.parse(read('site/token-list/mainnet.json'));
const registry = JSON.parse(read('site/tools.json'));

const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');

test('the page opens with What it is / Why it matters / How to use it', () => {
  const at = ['What it is', 'Why it matters', 'How to use it'].map((h) => page.indexOf(`<h2>${h}</h2>`));
  assert.ok(at.every((i) => i > 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.ok(at[2] < page.indexOf('<h2>Is this the real token?</h2>'));
});

test('list and chain data are shown as text only, with no key fields', () => {
  for (const code of [app, read('tools/token-list/src/token-list.js')]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|localStorage|sessionStorage/);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  assert.doesNotMatch(page, /seed|private key|mnemonic/i);
  // Links from the list only become clickable when they are https.
  assert.match(app, /protocol === 'https:'/);
  assert.match(app, /rel: 'noopener noreferrer'/);
});

test('scripts come only from this site, and the page may only talk to itself and the official node', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/sponsor-spot.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io;/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(app, /const MAINNET_NODE = 'https:\/\/api\.koinos\.io';/);
  assert.match(app, /from '\.\.\/lib\/tools\/token-list\/src\/token-list\.js'/);
});

test('each demo button gives the answer its label promises', () => {
  const demos = [...page.matchAll(/data-demo="([^"]+)">([^<]+)</g)].map((m) => ({ value: decode(m[1]), label: m[2] }));
  assert.equal(demos.length, 4);
  const verdicts = demos.map((d) => search(list, d.value).verdict);
  assert.deepEqual(verdicts, ['good', 'danger', 'danger', 'good']);
  assert.match(demos[1].value, /[Ѐ-ӿ]/, 'the fake KOIN demo really uses a Cyrillic letter');
  assert.ok(list.lookalikes.some((l) => l.address === demos[2].value));
  assert.equal(list.tokens.find((t) => t.address === demos[3].value)?.symbol, 'vUSDT');
});

test('every command or address on the page has a Copy button, and the list address is the real Pages address', () => {
  const pres = [...page.matchAll(/<pre id="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pres.length >= 2);
  for (const id of pres) assert.ok(page.includes(`data-copy="${id}"`), id);
  assert.match(page, /<pre id="list-url">https:\/\/koinos-tools\.pages\.dev\/token-list\/mainnet\.json<\/pre>/);
  assert.equal(list.about, 'https://koinos-tools.pages.dev/token-list/');
  assert.match(app, /copyButton\(t\.address\)/);
});

test('the hub lists this tool as live, pointing at this page', () => {
  const entry = registry.tools.find((t) => t.id === 'token-list');
  assert.equal(entry.status, 'live');
  assert.equal(entry.page, 'token-list');
});

test('the page explains every tier, including what was NOT checked, and has a table for each', () => {
  assert.match(page, /<summary>What the tiers mean<\/summary>/);
  for (const tier of ['Verified', 'Known code', 'Unreviewed']) assert.match(page, new RegExp(`<strong[^>]*>${tier}</strong>`));
  assert.match(page, /What we did <em>not<\/em> check/);
  assert.match(page, /Nobody pays to be listed/);
  assert.match(page, /<ul id="tokens" class="token-cards">/);
  for (const id of ['tokens-known', 'tokens-unreviewed', 'lookalikes']) assert.match(page, new RegExp(`<tbody id="${id}">`));
  assert.match(app, /byTier\('known-code'\)/);
  assert.match(app, /byTier\('unreviewed'\)/);
  // A token that is not verified is never shown with the green "Real" mark.
  assert.match(app, /function listedLine/);
  assert.doesNotMatch(app.slice(app.indexOf('function listedLine'), app.indexOf('function verifiedLine')), /Real|class: 'ok'/);
});
