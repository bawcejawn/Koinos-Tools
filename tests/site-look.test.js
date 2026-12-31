// Every page wears the look (scripts/site-look.js): its stylesheet, its category's colour, Home's tile counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryTiles, pages, withLook, writeLook } from '../scripts/site-look.js';
import { TOOLS } from '../site/assets/site-map.js';

test('every page is in step (run: node scripts/site-map.js)', () => {
  assert.deepEqual(writeLook(TOOLS, { check: true }), []);
  assert.ok(pages(TOOLS).length > TOOLS.length, 'every tool page, Home, 404 and the contents');
});

test('withLook: the stylesheet after style.css, the font allowed, the colour on body; twice changes nothing', () => {
  const page = `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'">\n  <link rel="stylesheet" href="../assets/style.css">\n</head><body class="x">`;
  const once = withLook(page, 'mana');
  assert.match(once, /style-src 'self'; font-src 'self'; img-src/);
  assert.match(once, /style\.css">\n {2}<link rel="stylesheet" href="\.\.\/assets\/look\.css">/);
  assert.match(once, /<body class="x" data-cat="mana">/);
  assert.equal(withLook(once, 'mana'), once);
  assert.match(withLook(once, 'pay'), /<body class="x" data-cat="pay">/, 'a moved tool changes colour');
  assert.equal(withLook('<body>', 'mana'), '<body>', 'a page without the site stylesheet is left alone');
});

test('tiles: one per category, one tool is "1 tool"', () => {
  const tiles = categoryTiles([{ id: 'names', category: 'wallet' }]);
  assert.equal(tiles.split('\n').length, 12);
  assert.match(tiles, /Pay and get paid<\/strong>.*>1 tool</);
  assert.match(tiles, /Mana<\/strong>.*>0 tools</);
});
