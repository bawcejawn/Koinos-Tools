// The known contracts page: text only, links only where they should go, reads only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const page = read('site/known-contracts/index.html');
const app = read('site/known-contracts/app.js');
const lib = read('tools/known-contracts/src/known.js');

test('text only, no key fields, scripts from this site only', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|localStorage|sessionStorage|Serializer/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  assert.deepEqual([...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]), ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.doesNotMatch(page.match(/Content-Security-Policy" content="([^"]+)"/)[1], /unsafe/);
});

test('links from the list open safely; the list is checked before it is shown', () => {
  assert.match(app, /validateKnown\(got\)\.length/);
  assert.match(app, /target: '_blank', rel: 'noopener noreferrer'/);
  assert.match(app, /encodeURIComponent\(address\)/);
  for (const m of page.matchAll(/href="(https?:[^"]+)"/g)) assert.equal(new URL(m[1]).hostname, 'github.com', m[1]);
});

test('the site build copies the library', () => {
  assert.ok(TOOL_SOURCES.includes('tools/known-contracts/src'));
  assert.ok(TOOL_SOURCES.includes('tools/upgrade-transparency/src'));
});
