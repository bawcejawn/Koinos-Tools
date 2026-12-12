// The Top tokens this week page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { parseSnapshots, SNAPSHOT_FORMAT } from '../src/top-tokens.js';
import { ciFilesPresent, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/top-tokens/index.html');
const app = read('site/top-tokens/app.js');
const lib = read('tools/top-tokens/src/top-tokens.js');
const cli = read('tools/top-tokens/src/cli.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('read only: nothing is signed or sent; the page fetches only this site\'s own files, node reads go through the pool reads', () => {
  for (const c of [app, lib, cli]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|sessionStorage|Serializer/i);
  for (const c of [lib, cli]) assert.doesNotMatch(code(c), /localStorage/);
  const uses = [...code(app).matchAll(/localStorage\.(\w+)\(([^,)]+)/g)].map((m) => `${m[1]}(${m[2].trim()})`);
  assert.deepEqual(uses.sort(), ['getItem(STAR_KEY)', 'setItem(STAR_KEY)'], 'stars are the only thing kept');
  assert.doesNotMatch(code(lib), /fetch\(/);
  const fetches = [...code(app).matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]);
  assert.deepEqual(fetches, ['path'], 'one getJson helper');
  const files = [...code(app).matchAll(/getJson\('([^']+)'\)/g)].map((m) => m[1]);
  assert.deepEqual(files.sort(), ['../token-list/mainnet.json', 'snapshots.json']);
  assert.match(app, /const NODES = \['https:\/\/api\.koinos\.io', 'https:\/\/api\.koinosblocks\.com'\]/);
  assert.match(app, /isMainnetChainId/);
});

test('links to other sites open in a new tab, safely', () => {
  assert.match(app, /const outLink = \(href, text\) => el\('a', \{ href, target: '_blank', rel: 'noopener noreferrer', text \}\)/);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
});

test('scripts: this site only; the build copies every library the page imports', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of app.matchAll(/from '\.\.\/lib\/(tools\/[^/]+\/src)\//g)) assert.ok(TOOL_SOURCES.includes(m[1]), m[1]);
  for (const dir of ['tools/top-tokens/src', 'tools/pool-depth/src', 'tools/koin-usd-price/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('every sortable column has a button the page knows', () => {
  const keys = [...page.matchAll(/data-sort="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['symbol', 'price', 'usd', 'depth', 'week', 'pools']);
  assert.match(app, /const SORT_KEYS = \['symbol', 'price', 'usd', 'depth', 'week', 'pools'\]/);
});

test('the published snapshots file is valid; GitHub Actions never makes it (CLAUDE.md rule 6)', () => {
  const file = JSON.parse(read('site/top-tokens/snapshots.json'));
  assert.equal(file.format, SNAPSHOT_FORMAT);
  assert.equal(parseSnapshots(file).snapshots.length, file.snapshots.length);
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm run top-tokens(?!\S)/, 'a publish step');
});
