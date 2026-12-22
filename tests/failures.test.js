// What a failed run says at the end: read from real `node --test` output, so a new Node that prints it another way shows here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { explainFailures, failuresIn } from '../scripts/failures.js';

function output(t, body) {
  const dir = mkdtempSync(join(tmpdir(), 'kt-failures-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'x.test.mjs'), `import { test } from 'node:test'; import assert from 'node:assert/strict';\n${body}`);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'x.test.mjs'], { cwd: dir, env, encoding: 'utf8' }).stdout;
}

test('a failed run names each failed test once, with its place and reason, not the test around it', (t) => {
  const out = output(t, `test('fine', () => {});
test('outer', async (t) => {
  await t.test('good step', () => {});
  await t.test("the owner's step", () => { assert.equal(1, 2, "it's one\\nnot two"); });
});
test('short', () => { throw new Error('no node answered'); });
test('later', { todo: true }, () => { throw new Error('not yet'); });`);
  const found = failuresIn(out);
  assert.deepEqual(found.map((f) => [f.name, f.why]), [["the owner's step", "it's one\nnot two\n\n1 !== 2"], ['short', 'no node answered']]);
  assert.match(found[0].where, /x\.test\.mjs:5:\d+$/);
  const text = explainFailures(out).join('\n');
  assert.match(text, /✗ short\n {4}in .*x\.test\.mjs:7\n {4}no node answered/);
});

test('a long reason is cut, and many failures are counted', () => {
  const block = (n, why) => `not ok ${n} - t${n}\n  ---\n  location: '/repo/a.test.js:${n}:1'\n  error: |-\n${why.map((l) => `    ${l}`).join('\n')}\n  ...\n`;
  const text = explainFailures(Array.from({ length: 12 }, (_, i) => block(i + 1, Array.from({ length: 20 }, (_x, k) => `line ${k}`))).join(''), { root: '/repo' });
  assert.equal(text[1], '    in a.test.js:1');
  assert.ok(text.includes('    line 7') && !text.includes('    line 8'));
  assert.equal(text.at(-1), '  … and 2 more (see the full output)');
});

test('a crash with no failed test shows the last lines instead', () => {
  const text = explainFailures('ok 1 - fine\nERROR TS2322 in assembly/index.ts\nnpm error code 1\n');
  assert.match(text[0], /No single test failed/);
  assert.equal(text.at(-1), '    ERROR TS2322 in assembly/index.ts');
});
