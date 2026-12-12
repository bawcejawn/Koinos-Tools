// The Sponsor spots page and the spot box on other pages: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { ciFilesPresent, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/sponsor-spots/index.html');
const app = read('site/sponsor-spots/app.js');
const box = read('site/assets/sponsor-spot.js');
const lib = read('tools/sponsor-spots/src/sponsor-spots.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything is shown as text', () => {
  for (const c of [app, box, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form|<input|<textarea/i);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('nothing is signed or sent, no node is read: only this site\'s own files', () => {
  for (const c of [app, box, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|createReader|XMLHttpRequest|WebSocket/i);
  assert.deepEqual([...code(app).matchAll(/getJson\('([^']+)'\)/g)].map((m) => m[1]), ['../tools.json', 'spots.json']);
  assert.match(box, /new URL\('\.\.\/sponsor-spots\/spots\.json', import\.meta\.url\)/);
  assert.equal([...code(box).matchAll(/fetch\(/g)].length, 1);
  assert.doesNotMatch(code(lib), /fetch\(/);
});

test('a paid spot is labelled Sponsored and its link is marked sponsored, opening safely', () => {
  assert.match(box, /'Sponsored'/);
  assert.match(box, /go\.rel = spot\.sponsored \? 'sponsored noopener noreferrer' : 'noopener'/);
  assert.match(box, /go\.target = '_blank'/);
});

test('the spot sits on Home and the token pages, apart from the checks, and its script is this site\'s', () => {
  const where = { 'site/index.html': 'home', 'site/token-report-card/index.html': '', 'site/token-list/index.html': '', 'site/token-grades/index.html': '' };
  for (const [file, kind] of Object.entries(where)) {
    const html = read(file);
    assert.match(html, kind ? /<div data-sponsor-spot="home" hidden><\/div>/ : /<div data-sponsor-spot hidden><\/div>\n\n {4}<h2>Code example<\/h2>/, file);
    assert.match(html, /<script type="module" src="\.{1,2}\/assets\/sponsor-spot\.js"><\/script>/, file);
  }
  // The token report card's grading code never reads the spot.
  for (const f of ['site/token-report-card/app.js', 'site/token-grades/app.js', 'site/token-list/app.js']) assert.doesNotMatch(read(f), /sponsor/i, f);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/sponsor-spot.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/sponsor-spots/src', 'tools/pay-links/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the booking form asks for nothing private and states the rules; no GitHub workflow reads payments', () => {
  const form = read('.github/ISSUE_TEMPLATE/sponsor-spot.yml');
  assert.match(form, /Never write a private key, seed phrase or password here/);
  assert.match(form, /paying never changes a grade, a warning or a verified mark/);
  assert.doesNotMatch(form, /address|wallet/i, 'no wallet details asked for');
  // GitHub Actions only test and publish our own code (2026-12-10): the spots file is made by hand and comes in by pull request.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm run sponsor-spots/, 'a publish step');
  assert.match(read('tools/sponsor-spots/README.md'), /npm run sponsor-spots -- --issues/);
  // The repo holds the published file (empty until the first booking).
  const empty = JSON.parse(read('site/sponsor-spots/spots.json'));
  assert.deepEqual([empty.format, empty.spots, empty.waiting], ['koinos-tools-sponsor-spots/1', [], []]);
});
