// The parts the games you send to a friend share (site/assets/dare.js, docs/dare-games.md), and the rules their pages follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dareHash, newBoard, readDare, readScoreDare, rng, verdict } from '../site/assets/dare.js';

const site = new URL('../site/', import.meta.url);
const read = (p) => readFileSync(new URL(p, site), 'utf8');
const FROZEN = [428320, 437466, 353583];
const games = readdirSync(site, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/play/index.html`, site))).map((d) => d.name);

test('the same name deals the same numbers, for good (links people sent must keep working)', () => {
  const a = rng('k3x9a:0');
  const b = rng('k3x9a:0');
  for (let i = 0; i < 50; i += 1) assert.equal(a(), b());
  const c = rng('k3x9a:0');
  assert.deepEqual([c(), c(), c()].map((n) => Math.floor(n * 1e6)), FROZEN);
  for (let i = 0; i < 200; i += 1) assert.match(newBoard(), /^[a-z0-9]{5}$/);
});

test('a dare link reads back as it was written; cut off, changed or made up, it is no dare', () => {
  const h = dareHash('k3x9a', 120);
  assert.deepEqual(readDare(`#${h}`), ['k3x9a', '120']);
  assert.deepEqual(readScoreDare(`#${h}`, 165), { board: 'k3x9a', score: 120 });
  assert.equal(readScoreDare(`#${h}`, 100), null, 'more than the game can give');
  const song = 'Ab-_9'.repeat(30);
  assert.deepEqual(readDare(dareHash(song)), [song]);
  for (let i = 1; i < h.length; i += 1) assert.equal(readDare(h.slice(0, i)), null, h.slice(0, i));
  for (const bad of ['', '#', '#.', '#how-it-works', '#k3x9a.120', '#<b>.1.aa', `#${h}.x`, '#a.b.c.d.e.f.g.aa']) assert.equal(readDare(bad), null, bad);
  assert.equal(readScoreDare(`#${dareHash('<b>'.replace(/\W/g, ''), 5)}`, 165), null, 'a board has five characters');
  for (const bad of [[], [''], ['a b'], ['a.b'], ['x'.repeat(601)], [1, 2, 3, 4, 5, 6, 7]]) assert.throws(() => dareHash(...bad));
});

test('the words on the card: beaten, tied, not yet', () => {
  const dare = { board: 'k3x9a', score: 90 };
  assert.equal(verdict(91, dare), 'You beat 90!');
  assert.equal(verdict(90, dare), 'A tie at 90!');
  assert.equal(verdict(80, dare), '11 more to win');
  assert.equal(verdict(80, null, true), 'Your best yet!');
  assert.equal(verdict(80, null, false), 'Your score');
});

test('the shared parts load nothing, send nothing to a server and show text only', () => {
  assert.doesNotMatch(read('assets/dare.js'), /innerHTML|outerHTML|insertAdjacent|fetch\(|XMLHttpRequest|sendBeacon|WebSocket|import /);
  assert.doesNotMatch(read('assets/dare.css'), /@import|https?:/);
  assert.match(read('assets/dare.css'), /prefers-reduced-motion/);
});

test('every full-screen game: found from its tool page, no wallet, no node, a preview of its own', () => {
  assert.ok(games.includes('chain-pop'));
  for (const id of games) {
    const page = read(`${id}/play/index.html`);
    const app = read(`${id}/play/app.js`);
    assert.match(page, /default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'"/, id);
    assert.match(page, /assets\/dare\.css/, id);
    assert.match(page, /<noscript>/, id);
    assert.doesNotMatch(page, /wallet|koinos(?!-tools\.pages\.dev)|crypto/i, `${id}: no crypto words on the way in`);
    assert.match(page, new RegExp(`og:image" content="https://koinos-tools\\.pages\\.dev/${id}/share\\.png"`), id);
    assert.ok(existsSync(new URL(`${id}/share.png`, site)), `${id}/share.png`);
    assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacent|fetch\(|XMLHttpRequest|sendBeacon|WebSocket|wallet\.js|kondor/i, id);
    assert.match(read(`${id}/index.html`), /href="play\/"/, `${id}: the tool page has a Play link`);
  }
});
