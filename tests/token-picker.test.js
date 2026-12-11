// The shared "pick from the token list" helper (site/assets/token-picker.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tokenSuggestions } from '../site/assets/token-picker.js';

test('token suggestions: verified tokens as address + "SYMBOL · Name"; bad entries left out', () => {
  const list = { tokens: [
    { address: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW', symbol: 'UP', name: 'Up' },
    { address: 'not-an-address', symbol: 'BAD', name: 'Bad' },
    { address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', symbol: '<b>KOIN</b>'.repeat(5), name: 'Koin' },
  ] };
  const out = tokenSuggestions(list);
  assert.deepEqual(out[0], { value: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW', label: 'UP · Up' });
  assert.equal(out.length, 2);
  assert.equal(out[1].label.split(' · ')[0].length, 16, 'symbols are cut short');
  assert.deepEqual(tokenSuggestions(null), []);
  assert.equal(tokenSuggestions({ tokens: Array.from({ length: 300 }, () => list.tokens[0]) }).length, 200);
  // The real list gives suggestions.
  const real = JSON.parse(readFileSync(new URL('../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  assert.ok(tokenSuggestions(real).some((s) => s.label.startsWith('KOIN · ')));
});

test('token picker: text only, and only this site\'s own token list is read', () => {
  const src = readFileSync(new URL('../site/assets/token-picker.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.match(src, /new URL\('\.\.\/token-list\/mainnet\.json', location\.href\)/);
  for (const page of ['token-holders', 'big-holder-moves']) {
    assert.match(readFileSync(new URL(`../site/${page}/app.js`, import.meta.url), 'utf8'), /addTokenPicker\(document\.getElementById\('(token|address)'\)\)/, page);
  }
});
