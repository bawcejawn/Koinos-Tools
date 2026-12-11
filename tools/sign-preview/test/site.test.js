// The preview's page, the add-on and the box: safety rules that must hold for every change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/sign-preview/index.html');
const app = read('site/sign-preview/app.js');
const addon = read('site/sign-preview/v1/preview.js');
const frameHtml = read('site/sign-preview/v1/frame.html');
const frame = read('site/sign-preview/v1/frame.js');

// v1 is frozen: apps pin it by this hash. A change must go to a new version folder (v2/) instead. (One exception,
// 2026-12-10: the site moved from bawcejawn.github.io to koinos-tools.pages.dev, so its frame address and hash changed.)
const V1_SHA384 = 'sha384-2TGKJiMh6GZBFawgR6NtcmG6EyrodAuYpWWBRxyM4hbkw74mppt8wZRJpwPf1Cku';

const sri = (text) => `sha384-${createHash('sha384').update(text).digest('base64')}`;

test('v1/preview.js is frozen, and the page shows its exact integrity hash', () => {
  assert.equal(sri(readFileSync(new URL('site/sign-preview/v1/preview.js', root))), V1_SHA384,
    'v1/preview.js changed: apps that pinned it would stop loading it. Put the change in v2/ instead.');
  const tags = [...page.matchAll(/&lt;script src="https:\/\/koinos-tools\.pages\.dev\/sign-preview\/v1\/preview\.js" integrity="([^"]+)" crossorigin="anonymous"/g)];
  assert.ok(tags.length >= 1);
  for (const t of tags) assert.equal(t[1], V1_SHA384);
});

test('the add-on: no HTML from data, no network of its own, no keys, no storage', () => {
  const code = addon.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\('style'/);
  assert.doesNotMatch(code, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|document\.cookie/);
  assert.doesNotMatch(code, /privateKey|seed|mnemonic|signMessage/i);
  assert.doesNotMatch(code, /^\s*(import|export)\s/m, 'one plain script: no imports');
});

test('the add-on only trusts answers from its own frame, for the transaction it sent', () => {
  assert.match(addon, /event\.source !== frame\.contentWindow \|\| event\.origin !== frameUrl\.origin/);
  assert.match(addon, /data\.kind === 'answer' && data\.id === id/);
  assert.match(addon, /finish\(data\.confirm === true\)/);
  assert.match(addon, /postMessage\(\{ type: MSG, v: VERSION, kind: 'explain', id, transaction, node \}, frameUrl\.origin\)/, 'the transaction goes only to the frame\'s origin, with the add-on version');
  assert.match(addon, /layer\.showModal\(\)/, 'the box is a modal dialog: above the app\'s own pop-ups, focus kept inside');
  // Sandbox: scripts (and its own origin, for its own files) only. No pop-ups, top navigation or forms.
  assert.match(addon, /setAttribute\('sandbox', 'allow-scripts allow-same-origin'\)/);
  assert.doesNotMatch(addon, /allow-top-navigation|allow-popups|allow-forms|allow-modals/);
  assert.match(addon, /OFFICIAL_FRAME = 'https:\/\/koinos-tools\.pages\.dev\/sign-preview\/v1\/frame\.html'/);
});

test('the box: text only, answers only to the app that asked, decodes with this site\'s ABIs only', () => {
  for (const code of [frame, app]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|sendTransaction|submit_transaction|localStorage|sessionStorage|kondor/i);
  }
  assert.match(frame, /event\.source !== window\.parent/);
  assert.match(frame, /postMessage\(\{ type: MSG, kind: 'answer', id: requestId, confirm: confirm === true \}, appOrigin\)/);
  assert.match(frame, /postMessage\(\{ type: MSG, kind: 'ready' \}, '\*'\)/, 'the only message to any parent carries nothing');
  assert.match(frame, /if \(appOrigin\) return; \/\/ one transaction per box/);
  const imports = [...frame.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['../../lib/tools/tx-explainer/src/explain.js', '../../lib/tools/wallet-scanner/src/scanner.js']);
  assert.doesNotMatch(frame, /data\.(abi|abis|types|koilib_types)\b|Serializer|Contract\(/, 'the box never takes an ABI from the app');
  assert.match(frame, /abis: abi\.abis/, 'ABIs come from this site\'s registry');
  for (const dir of ['tools/tx-explainer/src', 'tools/wallet-scanner/src']) assert.ok(TOOL_SOURCES.includes(dir));
});

test('the box: the node is the app\'s choice, else the official mainnet node, never with a password', () => {
  assert.match(frame, /const MAINNET_NODE = 'https:\/\/api\.koinos\.io';/);
  assert.match(frame, /url\.username \|\| url\.password/);
  assert.match(frame, /\['https:', 'http:'\]\.includes\(url\.protocol\)/);
});

test('pages: scripts from this site, CSP allows the frame from this site only', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['v1/preview.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /frame-src 'self';/);
  const fsrcs = [...frameHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(fsrcs, ['../../lib/long/index.js', '../../lib/koilib/koinos.min.js', 'frame.js']);
  assert.doesNotMatch(frameHtml, /<a\s/, 'no links: the box must not navigate away');
  assert.match(page, /never asks for a key or seed phrase/);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
});
