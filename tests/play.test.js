// What the game pages share (site/assets/play.js, play-quiz.js, play.css): results kept in this browser, the five daily
// games, the countdown, and the rules every game page follows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DAILY, beatOf, beatWords, dailyList, dayKey, gameStreak, nextDaily, readResults, untilTomorrow, withBeat, withResult } from '../site/assets/play.js';
import { TOOLS } from '../site/assets/site-map.js';

const read = (p) => readFileSync(new URL(`../site/${p}`, import.meta.url), 'utf8');

test('saved results: good ones kept, anything broken dropped without an error', () => {
  for (const bad of [null, '', '{oops', '[]', '5', 'null']) assert.deepEqual(readResults(bad), {}, String(bad));
  assert.deepEqual(readResults(JSON.stringify({
    'trivia-daily': { '2026-12-20': [true, false], junk: [true], '2026-12-21': ['<b>'] },
    'koin-clicker': { '2026-12-21': 230, '2026-12-20': -1, '2026-12-19': 1.5 },
    '<img>': { '2026-12-21': 1 },
    empty: null,
  })), { 'trivia-daily': { '2026-12-20': [true, false] }, 'koin-clicker': { '2026-12-21': 230 } });
});

test('the first result of a day stays unless the game says the new one is better; old days drop off', () => {
  const better = (a, b) => a > b;
  let r = withResult({}, 'koin-clicker', '2026-12-21', 100, better);
  assert.equal(withResult(r, 'koin-clicker', '2026-12-21', 90, better), r);
  assert.equal(withResult(r, 'koin-clicker', '2026-12-21', 190)['koin-clicker']['2026-12-21'], 100);
  assert.equal(withResult(r, 'koin-clicker', '2026-12-21', 190, better)['koin-clicker']['2026-12-21'], 190);
  for (let i = 0; i < 90; i += 1) r = withResult(r, 'x', dayKey(Date.parse('2026-01-01') + i * 86_400_000), 1);
  assert.equal(Object.keys(r.x).length, 60);
  assert.ok('2026-03-31' in r.x && !('2026-01-01' in r.x));
});

test('a game\'s streak: up to today, still alive from yesterday, broken by a missed day', () => {
  const r = { g: { '2026-12-18': 1, '2026-12-20': 1, '2026-12-21': 1 } };
  assert.equal(gameStreak(r, 'g', '2026-12-21'), 2);
  assert.equal(gameStreak(r, 'g', '2026-12-22'), 2, 'today is still open');
  assert.equal(gameStreak(r, 'g', '2026-12-23'), 0);
  assert.equal(gameStreak({}, 'g', '2026-12-23'), 0);
});

test('the five daily games are live tools, and the next one offered is one not played yet', () => {
  for (const g of DAILY) assert.ok(TOOLS.some((t) => t.id === g.id && t.page), g.id);
  const day = '2026-12-21';
  let r = {};
  assert.equal(nextDaily(r, day, 'streak-garden').id, DAILY[0].id, 'goes round');
  assert.equal(nextDaily(r, day, null).id, DAILY[0].id);
  for (const g of DAILY.slice(0, 4)) r = withResult(r, g.id, day, 1);
  assert.equal(nextDaily(r, day, DAILY[0].id).id, 'streak-garden');
  assert.equal(nextDaily(r, day, 'streak-garden'), null);
  assert.equal(dailyList(r, day).filter((g) => g.done).length, 4);
});

test('the countdown to midnight UTC in plain words', () => {
  const at = (t) => untilTomorrow(Date.parse(`2026-12-21T${t}Z`));
  assert.equal(at('18:48:00'), '5 h 12 min');
  assert.equal(at('23:51:00'), '9 min');
  assert.equal(at('23:59:30'), 'less than a minute');
});

test('shared game code loads nothing, sends nothing and shows text only', () => {
  for (const f of ['assets/play.js', 'assets/play-quiz.js']) {
    assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacent|fetch\(|https?:\/\/|XMLHttpRequest|sendBeacon/, f);
  }
  assert.match(read('assets/play.css'), /prefers-reduced-motion/);
  assert.doesNotMatch(read('assets/play.css'), /url\(|@import/);
});

test('every game page loads the shared game styles', () => {
  for (const t of TOOLS.filter((x) => x.category === 'play' && x.page)) assert.match(read(`${t.page}/index.html`), /assets\/play\.css/, t.id);
});

test('a "beat my score" link: only a whole number in range counts, and a zero dares nobody', () => {
  assert.equal(beatOf('?beat=4', 5), 4);
  assert.equal(beatOf('?mode=everyday&beat=10', 10), 10);
  for (const bad of ['', '?beat=', '?beat=0', '?beat=6', '?beat=-1', '?beat=2.5', '?beat=1e1', '?beat=<b>', '?beat=99999999']) assert.equal(beatOf(bad, 5), null, bad);
  assert.equal(withBeat('Quiz: 4/5\nhttps://koinos-tools.pages.dev/trivia-daily/', 4), 'Quiz: 4/5\nhttps://koinos-tools.pages.dev/trivia-daily/?beat=4');
  assert.equal(withBeat('x\nhttps://koinos-tools.pages.dev/spot-the-fake/?mode=everyday', 9), 'x\nhttps://koinos-tools.pages.dev/spot-the-fake/?mode=everyday&beat=9');
  assert.equal(withBeat('x\nhttps://a.b/', 0), 'x\nhttps://a.b/');
  assert.match(beatWords(5, 4), /You beat/);
  assert.match(beatWords(4, 4), /tie/);
  assert.match(beatWords(3, 4), /still leads/);
  assert.equal(beatWords(3, null), '');
});
