// The drawings (site/assets/signs.js): every live tool and category has one of its own, inside its 24 x 24 box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SIGNS } from '../site/assets/signs.js';
import { TOOLS } from '../site/assets/site-map.js';

test('no two tools share a drawing, and every drawing is plain path data', () => {
  const seen = new Map();
  for (const [id, sign] of Object.entries(SIGNS)) {
    assert.equal(sign.length, 2, id);
    for (const d of sign) assert.match(d, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]*$/, id);
    assert.ok(sign[0].startsWith('M'), `${id} has lines`);
    const key = sign.join('|');
    assert.ok(!seen.has(key), `${id} looks the same as ${seen.get(key)}`);
    seen.set(key, id);
  }
  // A tool fresh from the starter kit wears its category's drawing until it gets one: at most a few at a time.
  const without = TOOLS.filter((t) => !SIGNS[t.id]).map((t) => t.id);
  assert.ok(without.length <= 2, `draw a sign for ${without.join(', ')}`);
});

test('every drawing a page asks for by name exists', () => {
  const site = new URL('../site/', import.meta.url);
  for (const d of readdirSync(site, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    let html = '';
    try { html = readFileSync(new URL(`${d.name}/index.html`, site), 'utf8'); } catch { continue; }
    for (const [, id] of html.matchAll(/data-sign="([^"]+)"/g)) assert.ok(SIGNS[id], `${d.name}: ${id}`);
  }
});
