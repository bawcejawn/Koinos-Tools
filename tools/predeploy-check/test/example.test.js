import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXAMPLE_SOURCE } from '../src/example.js';
import { checkSource } from '../src/predeploy-check.js';

test('the example with mistakes really shows red lines, and says never to upload it', () => {
  const r = checkSource([{ name: 'pasted code', text: EXAMPLE_SOURCE }]);
  const red = r.findings.filter((f) => f.level === 'danger').map((f) => f.title);
  assert.ok(red.length >= 2, JSON.stringify(r.findings.map((f) => [f.level, f.title])));
  assert.match(EXAMPLE_SOURCE, /Never upload it/);
  const app = readFileSync(new URL('../../../site/predeploy-check/app.js', import.meta.url), 'utf8');
  assert.match(app, /EXAMPLE_SOURCE/);
});
