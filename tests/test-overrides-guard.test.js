// AB-120: the cross-chain lock switch and listed contracts can be changed only by tests. The key that allows it
// (tools/cross-chain-swap/testing/test-overrides.js) lives in a folder the site never ships, registers itself only in
// Node (chains.js registerTestKey), and no page or tool code that pages load may name it, register a key, or import
// anything through a computed specifier (which a text search could not see).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { TOOL_SOURCES } from '../scripts/build-site.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set(['tools/cross-chain-swap/src/chains.js']);
function* files(dir) {
  for (const n of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${n}`;
    if (n === 'node_modules' || rel === 'site/lib') continue;
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) yield* files(rel);
    else if (/\.(m?js|html)$/.test(n)) yield rel;
  }
}
const pageRoots = () => ['site', ...readdirSync(join(ROOT, 'tools')).flatMap((t) => [`tools/${t}/src`, `tools/${t}/app`])
  .filter((d) => { try { return statSync(join(ROOT, d)).isDirectory(); } catch { return false; } })];

// JS escapes (\u002d, \u{2d}, \x2d) and strings glued with + are undone first, so 'test\u002doverrides' or
// 'test-' + 'overrides' are seen too.
export const unescape = (text) => text
  .replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (_, a, b, c) => String.fromCodePoint(parseInt(a ?? b ?? c, 16)))
  .replace(/(['"`])\s*\+\s*(['"`])/g, '');

test('no page and no tool src file names the test-only key or registers one', () => {
  const bad = [];
  for (const r of pageRoots()) for (const f of files(r)) {
    if (ALLOWED.has(f)) continue;
    const KEY = /overrides|registerTestKey|TEST_ONLY/i;
    if (/overrides|registerTestKey|TEST_ONLY/i.test(readFileSync(join(ROOT, f), 'utf8')) || KEY.test(unescape(readFileSync(join(ROOT, f), 'utf8')))) bad.push(f);
  }
  assert.deepEqual(bad, []);
});

test('the guard sees an escaped or glued specifier', () => {
  for (const planted of [
    "import { TEST_ONLY as K } from '../lib/tools/cross-chain-swap/testing/test\\u002doverrides.js';",
    "const m = await import('../lib/tools/cross-chain-swap/testing/test-' + 'over' + 'rides.js');",
    "const m = await import('../lib/tools/x/te\\x73t-over\\u{72}ides.js');",
  ]) assert.match(unescape(planted), /overrides/, planted);
});

test('no page or tool src/app file uses a computed dynamic import', () => {
  const bad = [];
  for (const r of pageRoots()) for (const f of files(r)) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    for (const m of text.matchAll(/(?<![\w.])import\s*\(([^)]*)\)/g)) {
      const arg = m[1];
      if (!arg.trim()) continue; // prose such as "a dynamic import()" in an error message
      const literalOnly = /^\s*(['"])[^'"\\]+\1\s*$/.test(arg) || /^\s*new URL\(\s*(['"])[^'"\\]+\1\s*,\s*import\.meta\.url\s*$/.test(arg);
      if (!literalOnly) bad.push(`${f}: import(${arg.slice(0, 60)})`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the key is not in a folder the site ships', () => {
  const shipped = [];
  for (const dir of TOOL_SOURCES) {
    for (const f of readdirSync(join(ROOT, dir))) if (f.endsWith('.js') && /test-?overrides|test-?only|test-?key/i.test(f)) shipped.push(`${dir}/${f}`);
  }
  assert.deepEqual(shipped, []);
  assert.ok(!TOOL_SOURCES.some((d) => /\/testing$/.test(d)), 'a testing/ folder is never shipped');
});

test('a page cannot register a key: registerTestKey refuses outside Node', async () => {
  const { registerTestKey, assertCanLock, CHAINS } = await import('../tools/cross-chain-swap/src/chains.js');
  const key = Object.freeze({});
  for (const fake of [{ window: {} }, { document: {} }, { WorkerGlobalScope: function W() {} }, { importScripts: () => {} }]) {
    const [name] = Object.keys(fake);
    globalThis[name] = fake[name];
    try {
      assert.throws(() => registerTestKey(key), /only in Node tests/, name);
    } finally {
      delete globalThis[name];
    }
  }
  // the unregistered (look-alike) key changes nothing
  assert.throws(() => assertCanLock(CHAINS['evm-1'], { testOnly: key, swaps: true, deployments: { 'evm-1': '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB' } }), /switched off/);
  assert.throws(() => registerTestKey({}), /frozen/);
});
