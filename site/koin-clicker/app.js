// Koin clicker daily: the game. Nothing is read from a node, signed or sent. Today's best is the only thing saved,
// in this browser (BEST_KEY), as { day, best }. Everything is shown as text (textContent), never as HTML.

import { newGame, tap, view, result, readBest, daySeed, BEST_KEY, MANA_MAX } from '../lib/tools/koin-clicker/src/koin-clicker.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const seedParam = /^\d{1,9}$/.test(params.get('seed') ?? '') ? Number(params.get('seed')) : null;
let game = null;
let timer = 0;

const today = () => daySeed();
function best() {
  try { return readBest(localStorage.getItem(BEST_KEY), today()); } catch { return 0; }
}
function saveBest(score) {
  try { localStorage.setItem(BEST_KEY, JSON.stringify({ day: today(), best: score })); } catch { /* private mode: no record */ }
}
function showBest() {
  const b = best();
  $('best').textContent = b ? `Today's best: ${b}` : '';
}

function draw() {
  if (!game) return;
  const v = view(game, Date.now());
  $('time').textContent = `${(v.left / 1000).toFixed(1)} s`;
  $('points').textContent = `${v.score} points`;
  $('mana-bar').style.width = `${(v.mana / MANA_MAX) * 100}%`;
  $('mana-words').textContent = `Mana: ${Math.floor(v.mana)} of ${MANA_MAX}`;
  $('coin').classList.toggle('is-gold', v.gold);
  $('coin').textContent = v.gold ? 'GOLD ×5' : 'KOIN';
  if (v.over) finish();
}

function start() {
  clearInterval(timer);
  game = newGame({ seed: seedParam ?? today(), now: Date.now() });
  $('end').hidden = true;
  $('start').hidden = true;
  $('coin').disabled = false;
  $('coin').focus();
  $('status').textContent = '';
  timer = setInterval(draw, 100);
  draw();
}

function hit() {
  if (!game || $('coin').disabled) return;
  const r = tap(game, Date.now());
  game = r.game;
  if (r.why === 'no-mana') {
    $('status').textContent = 'Out of Mana! Wait a moment for it to refill.';
    $('status').className = 'result warn';
  } else if (r.got) {
    $('status').textContent = r.why === 'gold' ? '+5 gold!' : '';
    $('status').className = 'result';
  }
  draw();
}

function finish() {
  clearInterval(timer);
  $('coin').disabled = true;
  $('coin').classList.remove('is-gold');
  const before = best();
  const r = result(game, { best: before });
  if (r.newBest) saveBest(r.score);
  $('final').textContent = `${r.score} points${r.newBest ? ' · new best today!' : ''}`;
  $('lesson').textContent = r.lesson;
  $('share').textContent = r.share;
  $('status').textContent = '';
  $('end').hidden = false;
  game = null;
  showBest();
}

$('start').addEventListener('click', start);
$('again').addEventListener('click', start);
$('coin').addEventListener('pointerdown', (e) => { e.preventDefault(); hit(); });
$('coin').addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) hit(); }
});
showBest();
