// The Add a Beat tool page. The rules for the full-screen game page are in tests/dare.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/add-a-beat/index.html');
const app = read('site/add-a-beat/play/app.js');
const synth = read('tools/add-a-beat/src/synth.js');

test('the tool page: this site only, no fields, one Play link', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', '../assets/wallet.js']);
  assert.match(page, /connect-src 'self';/);
  assert.match(page, /never asks for a private key or seed phrase/);
  assert.doesNotMatch(page, /<(input|textarea|form|iframe)\b/);
  assert.equal(page.match(/href="play\/"/g).length, 1);
  assert.ok(TOOL_SOURCES.includes('tools/add-a-beat/src'));
});

test('every sound is made here: no recording is loaded, by address or built in', () => {
  for (const code of [app, synth]) assert.doesNotMatch(code, /decodeAudioData|new Audio\b|fetch\(|data:audio|base64|\.(mp3|wav|ogg|m4a)\b/i);
});
