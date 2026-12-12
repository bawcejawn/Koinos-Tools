import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDay, dayKey, nextGame, streakOf } from '../site/assets/play-bar.js';
import { TOOLS } from '../site/assets/site-map.js';

test('play streak: days in a row up to today, junk dropped, list kept short', () => {
  assert.equal(dayKey(Date.parse('2026-12-12T23:59:00Z')), '2026-12-12');
  let days = addDay(['2026-12-10', 'junk', 5, '2026-12-11'], '2026-12-12');
  assert.deepEqual(days, ['2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(streakOf(days, '2026-12-12'), 3);
  assert.equal(streakOf(['2026-12-10', '2026-12-12'], '2026-12-12'), 1, 'a missed day starts again');
  assert.equal(streakOf(['2026-12-11'], '2026-12-12'), 0);
  assert.deepEqual(addDay(null, '2026-12-12'), ['2026-12-12']);
  days = [];
  for (let i = 0; i < 500; i += 1) days = addDay(days, dayKey(Date.parse('2025-01-01T00:00:00Z') + i * 86_400_000));
  assert.equal(days.length, 400);
  assert.equal(streakOf(days, days.at(-1)), 400);
});

test('next game goes round every play page, never off the site', () => {
  const games = TOOLS.filter((t) => t.category === 'play' && t.page);
  assert.ok(games.length >= 2);
  const seen = new Set();
  let g = games[0];
  for (let i = 0; i < games.length; i += 1) { seen.add(g.id); g = nextGame(g.id); }
  assert.equal(seen.size, games.length, 'the loop visits every game once');
  assert.equal(g.id, games[0].id);
  assert.equal(nextGame('x', [{ id: 'x', category: 'play', page: 'x' }]), null);
  const src = readFileSync(new URL('../site/assets/play-bar.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|fetch\(|https?:\/\//);
  assert.match(readFileSync(new URL('../site/assets/shell.js', import.meta.url), 'utf8'), /tool\?\.category === 'play'\) import\('\.\/play-bar\.js'\)/);
});
