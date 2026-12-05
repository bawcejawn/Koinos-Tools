import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { STANDARD, VERSION, validateQuote } from '../src/index.js';

const dir = new URL('../../../standards/swap-quote/', import.meta.url);
const spec = readFileSync(new URL('README.md', dir), 'utf8');

test('every example in the standard passes the checks', () => {
  const files = readdirSync(new URL('examples/', dir)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 3);
  for (const f of files) {
    const q = JSON.parse(readFileSync(new URL(`examples/${f}`, dir), 'utf8'));
    assert.deepEqual(validateQuote(q), [], f);
    assert.ok(spec.includes(`examples/${f}`), `the standard links ${f}`);
  }
});

test('the standard and the library agree on names, numbers and entry points', () => {
  assert.match(spec, new RegExp(`"${STANDARD}"`));
  assert.match(spec, new RegExp(`version ${VERSION}`));
  for (const ep of ['0xefdc45c1', '0x7d5b5ed7', '0x6d0c5abf', '0xaf7aee93', '0x453f3fab']) assert.ok(spec.includes(ep), ep);
  for (const addr of ['17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s', '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz']) assert.ok(spec.includes(addr), addr);
  assert.match(spec, /No fee for the aggregator/);
});
