// Koin clicker daily: the game. Nothing is read from a node, signed or sent. Only the best score of each day is
// saved, in this browser (assets/play.js; BEST_KEY is the older record of today's best, still read). Everything is
// shown as text (textContent), never as HTML.

import { newGame, tap, view, result, medalFor, readBest, daySeed, BEST_KEY, GAME_MS, MANA_MAX } from '../lib/tools/koin-clicker/src/koin-clicker.js';
import { beatOf, beatWords, calm, confetti, loadResults, pop, saveResult, showAfter, sound, soundButton, todaysResult, weekStrip, withBeat } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const ID = 'koin-clicker';
const params = new URLSearchParams(location.search);
const seedParam = /^\d{1,9}$/.test(params.get('seed') ?? '') ? Number(params.get('seed')) : null;
const beat = beatOf(location.search, 999); // a friend's score to beat, from their link
const HINT = $('status').textContent;
let game = null;
let timer = 0;
let counting = 0;
let startedAt = 0;
let last = { gold: false, second: 0, medal: null };

const today = () => daySeed();
function best() {
  const saved = todaysResult(ID);
  let old = 0;
  try { old = readBest(localStorage.getItem(BEST_KEY), today()); } catch { /* private mode: no record */ }
  return Math.max(Number.isInteger(saved) ? saved : 0, old);
}
const allTime = () => Math.max(best(), ...Object.values(loadResults()[ID] ?? {}).filter(Number.isInteger));

function showBest() {
  const b = best();
  const top = allTime();
  $('beat').hidden = beat === null;
  $('beat').textContent = `🤝 A friend scored ${beat}. Can you beat it?`;
  $('best').textContent = b ? `Today's best: ${b}${top > b ? ` · your record: ${top}` : ''}` : top ? `Your record: ${top}` : '';
}
function say(text, kind = '') {
  if ($('status').textContent !== text) $('status').textContent = text;
  $('status').className = kind ? `result ${kind}` : 'result';
}

function draw() {
  if (!game) return;
  const v = view(game, Date.now());
  $('time').textContent = `${(v.left / 1000).toFixed(1)} s`;
  $('points').textContent = String(v.score);
  $('mana-bar').style.width = `${(v.mana / MANA_MAX) * 100}%`;
  $('mana-bar').classList.toggle('is-low', v.mana < 5);
  $('mana-words').textContent = `⚡ Mana: ${Math.floor(v.mana)} of ${MANA_MAX}`;
  $('ring').style.setProperty('--left', `${(v.left / GAME_MS) * 100}%`);
  $('coin').classList.toggle('is-gold', v.gold);
  $('coin').textContent = v.gold ? 'GOLD ×5' : 'KOIN';
  if (v.gold && !last.gold) sound('gold');
  last.gold = v.gold;
  const second = Math.ceil(v.left / 1000);
  $('time').classList.toggle('is-late', second <= 5);
  if (second !== last.second && second <= 5 && second > 0) sound('tick');
  last.second = second;
  const { medal } = medalFor(v.score);
  if (medal !== last.medal) {
    $('medal').textContent = medal.icon;
    pop($('medal'), 'is-pop');
    last.medal = medal;
  }
  if (v.over) finish();
}

// 3, 2, 1: time to get a thumb over the coin.
function start() {
  clearInterval(timer);
  clearTimeout(counting);
  game = null;
  last = { gold: false, second: 0, medal: null };
  $('game').classList.remove('is-over');
  $('end').hidden = true;
  $('start').hidden = true;
  $('best').textContent = '';
  $('beat').hidden = true;
  $('coin').disabled = true;
  $('coin').classList.remove('is-gold');
  $('coin').textContent = 'KOIN';
  $('points').textContent = '0';
  $('time').textContent = `${(GAME_MS / 1000).toFixed(1)} s`;
  $('time').classList.remove('is-late');
  $('medal').textContent = '–';
  $('mana-bar').style.width = '100%';
  $('mana-bar').classList.remove('is-low');
  $('ring').style.setProperty('--left', '100%');
  say(HINT);
  $('table').scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  $('count').hidden = false;
  let n = 3;
  const step = () => {
    if (n === 0) return go();
    $('count').textContent = String(n);
    pop($('count'), 'is-pop');
    sound('tick');
    n -= 1;
    counting = setTimeout(step, 700);
  };
  step();
}

function go() {
  $('count').hidden = true;
  startedAt = Date.now();
  game = newGame({ seed: seedParam ?? today(), now: startedAt });
  $('coin').disabled = false;
  $('coin').focus({ preventScroll: true });
  sound('go');
  say('');
  timer = setInterval(draw, 50);
  draw();
}

// A "+1" that floats up from where the tap landed.
function floater(text, e, cls) {
  const box = $('table').getBoundingClientRect();
  const s = document.createElement('span');
  s.className = `clicker-plus ${cls}`;
  s.setAttribute('aria-hidden', 'true');
  s.textContent = text;
  s.style.left = `${e?.clientX ? e.clientX - box.left : box.width / 2 + Math.random() * 60 - 30}px`;
  s.style.top = `${e?.clientY ? e.clientY - box.top - 20 : box.height / 3}px`;
  $('table').append(s);
  setTimeout(() => s.remove(), 700);
}

function hit(e) {
  if (!game || $('coin').disabled) return;
  const r = tap(game, Date.now());
  game = r.game;
  if (r.why === 'no-mana') {
    say('Out of Mana! Wait a moment for it to refill.', 'warn');
    pop($('coin'), 'is-shake');
    sound('no');
  } else if (r.got) {
    say(r.why === 'gold' ? '+5 gold!' : '');
    floater(`+${r.got}`, e, r.why === 'gold' ? 'is-gold' : '');
    pop($('coin'), 'is-hit');
    sound(r.why === 'gold' ? 'gold' : 'tap');
  }
  draw();
}

function finish() {
  clearInterval(timer);
  $('coin').disabled = true;
  $('coin').classList.remove('is-gold');
  $('coin').textContent = 'KOIN';
  const before = best();
  const r = result(game, { best: before });
  // the day this set belongs to: a game that runs past midnight UTC must not count for the new day
  saveResult(ID, r.score, { now: startedAt, better: (now, old) => !Number.isInteger(old) || now > old });
  const { medal, next, toNext } = medalFor(r.score);
  $('final').textContent = `${medal ? `${medal.icon} ` : ''}${r.score} points`;
  const share = withBeat(r.share, r.score);
  $('goal').textContent = (beat === null ? '' : `${beatWords(r.score, beat)} `) + (r.newBest ? 'New best today! ' : '') + (next ? `${toNext} more for ${next.icon} ${next.name.toLowerCase()}.` : 'The top medal. Nothing left to prove!');
  $('lesson').textContent = r.lesson;
  $('share').textContent = share;
  $('week').replaceChildren(weekStrip(ID, String));
  showAfter($('after'), { game: ID, next: 'New gold moments', share: () => share });
  say('');
  $('game').classList.add('is-over');
  $('end').hidden = false;
  pop($('end'), 'is-pop');
  // A thumb still tapping must not start a new game by accident.
  $('again').disabled = true;
  setTimeout(() => { $('again').disabled = false; }, 900);
  game = null;
  showBest();
  $('beat').hidden = true;
  if (medal && r.newBest) { confetti(); sound('win'); } else sound('right');
}

$('game').prepend(soundButton());
$('start').addEventListener('click', start);
$('again').addEventListener('click', start);
$('coin').addEventListener('pointerdown', (e) => { e.preventDefault(); hit(e); });
$('coin').addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on a phone is a tap, not a menu
$('coin').addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) hit(); }
});
showBest();
