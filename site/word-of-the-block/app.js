// Word of the block: the page. READ ONLY: it reads blocks through the starter kit's read-only client and never signs
// or sends anything. Guesses and the streak are saved only in this browser (STORE_KEY). Everything is shown as text
// (textContent), never as HTML.

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import {
  STORE_KEY, TRIES, answerFor, dateOf, dayOf, findDayBlock, liveStreak, newGame, play, readRecord, record, score, shareLine,
} from '../lib/tools/word-of-the-block/src/word-of-the-block.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}
const state = { day: null, answer: null, game: null, rec: null };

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

function drawBoard() {
  const board = $('board');
  board.replaceChildren();
  for (let i = 0; i < TRIES; i += 1) {
    const row = document.createElement('li');
    row.className = 'word-row';
    const g = state.game?.guesses[i];
    const marks = g ? score(g, state.answer) : null;
    for (let j = 0; j < 5; j += 1) {
      const cell = document.createElement('span');
      cell.className = `word-cell${marks ? ` is-${marks[j]}` : ''}`;
      cell.textContent = g ? g[j].toUpperCase() : '';
      row.append(cell);
    }
    if (g) row.setAttribute('aria-label', `${g.toUpperCase()}: ${marks.join(', ')}`);
    board.append(row);
  }
}

function drawEnd() {
  const g = state.game;
  const live = liveStreak(state.rec, state.day);
  $('streak').textContent = `Streak: ${live} day${live === 1 ? '' : 's'} · best ${state.rec.best}`;
  $('guess').disabled = g.done;
  $('go').disabled = g.done;
  if (!g.done) return;
  $('final').textContent = g.won
    ? `You got it in ${g.guesses.length}! The word was ${state.answer.toUpperCase()}.`
    : `So close. The word was ${state.answer.toUpperCase()}. Try again tomorrow.`;
  $('share').textContent = shareLine(g, state.answer);
  $('end').hidden = false;
}

async function start() {
  state.day = dayOf(Date.now());
  state.rec = load();
  $('day').textContent = `Today: ${dateOf(state.day)} (UTC)`;
  $('end').hidden = true;
  $('guess').disabled = true;
  $('go').disabled = true;
  say('Reading the chain…');
  try {
    const found = await findDayBlock(createReader({ network: $('network').value }), state.day);
    if (!found.ready) {
      say(found.why === 'locking'
        ? 'Today\'s word is being locked on chain (a few minutes after midnight UTC). Try again in a minute.'
        : 'The chain has not reached today yet. Try again in a minute.', 'warn');
      return;
    }
    state.answer = await answerFor(found.seed.id);
    $('proof').textContent = `Picked by block ${found.seed.height.toLocaleString('en-US')} (${found.seed.id}), the last block of ${dateOf(state.day - 1)}.`;
    const saved = state.rec.games[state.day];
    state.game = saved ?? newGame(state.day);
    drawBoard();
    drawEnd();
    say(state.game.done ? '' : `Guess ${state.game.guesses.length + 1} of ${TRIES}.`);
    if (!state.game.done) $('guess').focus();
  } catch (e) {
    say(`The word did not load: ${plainError(e, '')} Reload to try again.`, 'bad');
  }
}

function guess() {
  if (!state.game || state.game.done) return;
  const r = play(state.game, $('guess').value, state.answer);
  if (r.error) return say(r.error, 'bad');
  state.game = r.game;
  state.rec = record(state.rec, state.game);
  save(state.rec);
  $('guess').value = '';
  drawBoard();
  drawEnd();
  say(state.game.done ? '' : `Guess ${state.game.guesses.length + 1} of ${TRIES}.`);
}

$('go').addEventListener('click', guess);
$('guess').addEventListener('keydown', (e) => { if (e.key === 'Enter') guess(); });
$('network').addEventListener('change', start);
start();
