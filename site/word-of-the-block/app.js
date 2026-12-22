// Word of the block: the page. READ ONLY: it reads blocks through the starter kit's read-only client and never signs
// or sends anything. Guesses and the streak are saved only in this browser (STORE_KEY; assets/play.js marks the day as
// played). Everything is shown as text (textContent), never as HTML.

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import {
  LENGTH, STORE_KEY, TRIES, answerFor, dateOf, dayOf, findDayBlock, keyMarks, liveStreak, newGame, play, readRecord, record, score, shareLine, winCounts,
} from '../lib/tools/word-of-the-block/src/word-of-the-block.js';
import { plainError } from '../assets/errors.js';
import { bringUp, confetti, pop, saveResult, showAfter, sound, soundButton, todaysResult } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}
const ROWS = ['qwertyuiop', 'asdfghjkl', '>zxcvbnm<']; // > is Enter, < is Backspace
const FLIP_MS = 1100; // the last tile has turned
const state = { day: null, answer: null, game: null, rec: null, typed: '', ticket: 0, early: false, waiting: false };
// early: the word is still being read, and the first guess can be typed already; waiting: Enter was pressed on it
let retryTimer = 0;

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind ? `result ${kind}` : 'result';
}
function load() {
  try { return readRecord(localStorage.getItem(STORE_KEY)); } catch { return readRecord(null); }
}
function save(rec) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(rec)); } catch { /* private mode: nothing kept */ }
}

// fresh: the row just guessed (its tiles flip), -2 for a letter just typed (it pops), -1 for neither.
function drawBoard(fresh = -1) {
  const board = $('board');
  board.replaceChildren();
  const now = state.game?.done ? -1 : state.game?.guesses.length ?? (state.early ? 0 : -1);
  for (let i = 0; i < TRIES; i += 1) {
    const row = document.createElement('li');
    row.className = `word-row${i === fresh ? ' is-new' : ''}`;
    const g = state.game?.guesses[i];
    const marks = g ? score(g, state.answer) : null;
    const letters = g ?? (i === now ? state.typed : '');
    for (let j = 0; j < LENGTH; j += 1) {
      const cell = document.createElement('span');
      cell.className = `word-cell${marks ? ` is-${marks[j]}` : letters[j] ? ` is-typed${fresh === -2 && j === letters.length - 1 ? ' is-last' : ''}` : ''}`;
      cell.textContent = (letters[j] ?? '').toUpperCase();
      row.append(cell);
    }
    if (g) row.setAttribute('aria-label', `${g.toUpperCase()}: ${g.split('').map((l, j) => `${l.toUpperCase()} ${{ right: 'right place', near: 'other place', no: 'not in it' }[marks[j]]}`).join(', ')}`);
    board.append(row);
  }
}

function drawKeys() {
  const marks = keyMarks(state.game?.guesses ?? [], state.answer);
  $('keys').replaceChildren(...ROWS.map((row) => {
    const div = document.createElement('div');
    for (const k of row) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.key = k === '>' ? 'Enter' : k === '<' ? 'Backspace' : k;
      b.textContent = k === '>' ? 'Enter' : k === '<' ? '⌫' : k.toUpperCase();
      if (k === '<') b.setAttribute('aria-label', 'Delete a letter');
      b.className = `${k === '>' || k === '<' ? 'is-wide' : ''}${marks[k] ? ` is-${marks[k]}` : ''}`.trim();
      div.append(b);
    }
    return div;
  }));
}

function drawEnd() {
  const g = state.game;
  const live = liveStreak(state.rec, state.day);
  $('streak').textContent = state.rec.best ? `🔥 Streak: ${live} day${live === 1 ? '' : 's'} · best ${state.rec.best}` : '';
  $('keys').hidden = g.done;
  $('legend').hidden = g.done;
  if (!g.done) return;
  $('final').textContent = g.won
    ? `You got it in ${g.guesses.length}! The word was ${state.answer.toUpperCase()}.`
    : `So close. The word was ${state.answer.toUpperCase()}. Try again tomorrow.`;
  $('share').textContent = shareLine(g, state.answer);
  const counts = winCounts(state.rec);
  const most = Math.max(1, ...counts);
  $('bars').hidden = !counts.some(Boolean);
  $('bars').replaceChildren(...counts.map((n, i) => {
    const li = document.createElement('li');
    if (g.won && g.guesses.length === i + 1) li.className = 'is-now';
    const bar = document.createElement('span');
    bar.style.width = `${(n / most) * 85}%`;
    bar.textContent = String(n);
    li.append(String(i + 1), bar);
    return li;
  }));
  if (todaysResult('word-of-the-block') === undefined && state.day === dayOf(Date.now())) saveResult('word-of-the-block', g.won ? g.guesses.length : 0);
  showAfter($('after'), { game: 'word-of-the-block', next: 'A new word', share: () => $('share').textContent });
  $('end').hidden = false;
}

async function start() {
  clearTimeout(retryTimer);
  const my = ++state.ticket;
  state.day = dayOf(Date.now());
  state.rec = load();
  state.game = null;
  state.typed = '';
  state.waiting = false;
  state.early = !state.rec.games[state.day]; // a game already begun waits for its colours
  $('day').textContent = `Today: ${dateOf(state.day)} (UTC)`;
  $('end').hidden = true;
  $('keys').hidden = !state.early;
  $('legend').hidden = !state.early;
  $('retry').hidden = true;
  drawBoard();
  if (state.early) drawKeys();
  say(state.early ? 'Type your first guess. Today\'s word is on its way from the chain…' : 'Reading today\'s word from the chain…');
  try {
    const found = await findDayBlock(createReader({ network: $('network').value }), state.day);
    if (my !== state.ticket) return;
    if (!found.ready) {
      stopEarly();
      say(`${found.why === 'locking'
        ? 'Today\'s word is being locked on chain (a few minutes after midnight UTC).'
        : 'The chain has not reached today yet.'} This checks again by itself.`, 'warn');
      retryTimer = setTimeout(start, 30_000);
      return;
    }
    const answer = await answerFor(found.seed.id);
    if (my !== state.ticket) return;
    state.answer = answer;
    $('proof').textContent = `Picked by block ${found.seed.height.toLocaleString('en-US')} (${found.seed.id}), the last block of ${dateOf(state.day - 1)}.`;
    state.game = state.rec.games[state.day] ?? newGame(state.day);
    state.early = false;
    if (state.game.guesses.length) state.typed = '';
    drawBoard();
    drawKeys();
    drawEnd();
    say(state.game.done ? '' : `Guess ${state.game.guesses.length + 1} of ${TRIES}. Try any five-letter word.`);
    if (state.waiting) { state.waiting = false; guess(); }
  } catch (e) {
    if (my !== state.ticket) return;
    stopEarly();
    say(`The word did not load: ${plainError(e, '')}`, 'bad');
    $('retry').hidden = false;
  }
}

// The word can't be read now: put the keys away, so nobody types into a game that can't answer.
function stopEarly() {
  state.early = false;
  state.waiting = false;
  state.typed = '';
  $('keys').hidden = true;
  $('legend').hidden = true;
  drawBoard();
}

function guess() {
  if (!state.game) { // Enter before the word is here
    if (state.typed.length < LENGTH) {
      say('Five letters, please.', 'bad');
      pop($('board').children[0], 'is-shake');
      return undefined;
    }
    state.waiting = true;
    say(`${state.typed.toUpperCase()} is in. It gets its colours as soon as today's word is here…`);
    return undefined;
  }
  if (dayOf(Date.now()) !== state.day && !state.game.guesses.length) return start(); // the day changed before the first guess
  const r = play(state.game, state.typed, state.answer);
  if (r.error) {
    say(r.error, 'bad');
    pop($('board').children[state.game.guesses.length], 'is-shake');
    sound('no');
    return undefined;
  }
  state.game = r.game;
  state.rec = record(state.rec, state.game);
  save(state.rec);
  state.typed = '';
  drawBoard(state.game.guesses.length - 1);
  drawKeys();
  drawEnd();
  const last = state.game.guesses.at(-1);
  const marks = score(last, state.answer);
  const count = (m) => marks.filter((x) => x === m).length;
  say(state.game.done ? '' : `Guess ${state.game.guesses.length + 1} of ${TRIES}. ${last.toUpperCase()}: ${count('right')} green, ${count('near')} yellow.`);
  if (state.game.won) setTimeout(() => { confetti(80); sound('win'); }, FLIP_MS);
  else sound(state.game.done ? 'wrong' : 'tap');
  return undefined;
}

function press(key) {
  if (state.game ? state.game.done : !state.early || state.waiting) return;
  if (key === 'Enter') return void guess();
  const before = state.typed;
  if (key === 'Backspace') state.typed = state.typed.slice(0, -1);
  else if (/^[a-z]$/i.test(key) && state.typed.length < LENGTH) state.typed += key.toLowerCase();
  if (state.typed === before) return;
  drawBoard(state.typed.length > before.length ? -2 : -1);
  sound('key');
}

$('game').prepend(soundButton());
$('keys').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (!state.typed) bringUp($('game'));
  press(b.dataset.key);
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  // Enter on a focused button or link presses that one, except on the game's own letter keys.
  if (e.key === 'Enter' && e.target.closest?.('button, a, summary') && !e.target.closest('#keys')) return;
  if (e.key === 'Enter' || (e.key === 'Backspace' && state.typed)) e.preventDefault();
  press(e.key);
});
$('retry').addEventListener('click', start);
$('network').addEventListener('change', start);
start();
