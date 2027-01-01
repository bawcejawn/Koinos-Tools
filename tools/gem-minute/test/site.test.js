// The Gem Minute tool page. The rules for the full-screen game page are in tests/dare.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/gem-minute/index.html');

test('the tool page: this site only, no fields, one Play link', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', '../assets/wallet.js']);
  assert.match(page, /connect-src 'self';/);
  assert.match(page, /never asks for a private key or seed phrase/);
  assert.doesNotMatch(page, /<(input|textarea|form|iframe)\b/);
  assert.equal(page.match(/href="play\/"/g).length, 1);
  assert.ok(TOOL_SOURCES.includes('tools/gem-minute/src'));
});

test('the gem pictures are drawn here: nothing loaded, sent or written as HTML', () => {
  assert.doesNotMatch(read('site/gem-minute/play/gems.js'), /innerHTML|fetch\(|XMLHttpRequest|WebSocket|https?:/);
  assert.doesNotMatch(read('site/gem-minute/play/game.css'), /@import|https?:/);
});

test('chance only decorates: the score never uses Math.random', () => {
  for (const line of read('site/gem-minute/play/app.js').split('\n').filter((l) => l.includes('Math.random'))) assert.match(line, /const a = |bits\.push|\* j\)/, line);
});
