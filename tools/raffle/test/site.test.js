// The raffle page: read only, text only, no key fields, imports only what the library exports, and the site
// build ships the library.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import * as drawLib from '../src/draw.js';
import * as chainLib from '../src/chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/raffle/index.html');
const app = read('site/raffle/app.js');

test('every name the page imports is exported by the library', () => {
  for (const [file, mod] of [['draw', drawLib], ['chain', chainLib]]) {
    const block = app.match(new RegExp(`import \\{([^}]+)\\} from '\\.\\./lib/tools/raffle/src/${file}\\.js'`))[1];
    const names = block.split(',').map((s) => s.trim()).filter(Boolean);
    assert.ok(names.length >= 4, file);
    for (const n of names) assert.ok(n in mod, `${file}.js does not export ${n}`);
  }
  assert.ok(TOOL_SOURCES.includes('tools/raffle/src'));
});

test('every element id the script uses exists on the page', () => {
  const ids = new Set([...app.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((m) => m[1]));
  for (const list of app.matchAll(/for \(const id of \[((?:'[a-z0-9-]+',?\s*)+)\]/g)) for (const m of list[1].matchAll(/'([a-z0-9-]+)'/g)) ids.add(m[1]);
  assert.ok(ids.size > 15);
  for (const id of ids) assert.match(page, new RegExp(`id="${id}"`), id);
});

test('read only and text only: no wallet, no key fields, nothing sent', () => {
  for (const code of [app, read('tools/raffle/src/draw.js'), read('tools/raffle/src/chain.js')]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|kondor|signTransaction|submit_transaction|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form|kondor|koilib/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  for (const field of fields) assert.doesNotMatch(field, /seed|phrase|password|mnemonic|secret|wif|private/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
  assert.match(page, /id="free-entry"/);
  assert.match(page, /Entry is free/);
  assert.match(app, /officialRulesText/);
  assert.match(read('site/raffle/rules.css'), /min-height: 44px/);
});

test('a link opens its own part: raffle, Secret Santa or bracket; a check link opens the Draw step', async () => {
  const { modeOf } = await import('../../../site/raffle/modes.js');
  assert.equal(modeOf(), 'raffle');
  assert.equal(modeOf('?hash=abc&start=1'), 'raffle');
  assert.equal(modeOf('?santa=1', '#santa=x'), 'santa');
  assert.equal(modeOf('?bracket=1'), 'bracket');
  assert.equal(modeOf('', '#bracket=x'), 'bracket');
  assert.equal(modeOf('?mode=santa'), 'santa');
  assert.equal(modeOf('?mode=constructor'), 'raffle');
  for (const m of ['raffle', 'santa', 'bracket']) assert.match(page, new RegExp(`data-mode="${m}"`));
  assert.match(page, /data-wizard-param="hash">\s*<h3>3\. Draw/);
  assert.ok(page.indexOf('src="modes.js"') < page.indexOf('src="app.js"'), 'the right part is open before the other scripts scroll to it');
});

test('the list is checked against the fingerprint before waiting for blocks', () => {
  const body = app.slice(app.indexOf('async function tryDraw'), app.indexOf('async function run'));
  assert.ok(body.indexOf('hashHex !== a.hash') < body.indexOf('readDecidingBlocks('));
  assert.match(body, /publishedHash: a\.hash/);
});
