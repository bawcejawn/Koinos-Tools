// AB-120: the cross-chain lock switch and listed contracts can be changed only by tests. The key that allows it
// (tools/cross-chain-swap/src/test-overrides.js) must never be imported by a page or by tool code that pages load,
// except chains.js, which checks it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set(['tools/cross-chain-swap/src/chains.js', 'tools/cross-chain-swap/src/test-overrides.js']);
function* files(dir) {
  for (const n of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${n}`;
    if (n === 'node_modules' || rel === 'site/lib') continue;
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) yield* files(rel);
    else if (/\.(m?js|html)$/.test(n)) yield rel;
  }
}

test('no page and no tool src file imports the test-only override key', () => {
  const bad = [];
  const roots = ['site', ...readdirSync(join(ROOT, 'tools')).flatMap((t) => [`tools/${t}/src`, `tools/${t}/app`]).filter((d) => { try { return statSync(join(ROOT, d)).isDirectory(); } catch { return false; } })];
  for (const r of roots) for (const f of files(r)) {
    if (ALLOWED.has(f)) continue;
    if (/test-overrides/.test(readFileSync(join(ROOT, f), 'utf8'))) bad.push(f);
  }
  assert.deepEqual(bad, []);
});
