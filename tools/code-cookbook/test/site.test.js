// The Code cookbook page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { SETUP } from '../src/code-cookbook.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/code-cookbook/index.html');
const app = read('site/code-cookbook/app.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything is shown as text', () => {
  assert.doesNotMatch(code(app), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  assert.match(page, /No recipe asks for a private key or seed phrase/);
});

test('reads only its own recipes.json: no node, no wallet', () => {
  assert.doesNotMatch(code(app), /signTransaction|sendTransaction|kondor|localStorage|createReader/i);
  assert.deepEqual([...code(app).matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1].split(',')[0]), ["'recipes.json'"]);
  assert.match(page, /connect-src 'self';/);
});

test('the setup line pins the same koilib as the data file', () => {
  assert.match(SETUP, /koilib@10\.0\.0/);
  assert.match(page, /<pre id="setup">\/\/ npm install koilib@10\.0\.0\n/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/code-cookbook/src'));
});

test('the page says how many recipes there are', () => {
  const { recipes } = JSON.parse(read('site/code-cookbook/recipes.json'));
  assert.match(page, new RegExp(`<li>${recipes.length} recipes</li>`));
});

test('the from-an-empty-folder example is the recipes as published, plus two lines, and runs as a module', () => {
  const { recipes, setup } = JSON.parse(read('site/code-cookbook/recipes.json'));
  const text = page.match(/<pre id="code-example">([\s\S]*?)<\/pre>/)[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  assert.ok(text.startsWith(setup.split('\n')[1]));
  for (const id of ['connect', 'token', 'token-info']) assert.ok(text.includes(recipes.find((r) => r.id === id).code), `${id} as published`);
  const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: text, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});
