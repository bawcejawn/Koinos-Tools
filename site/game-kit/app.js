// Game kit: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js), decoded with fixed code.

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import {
  BOARD_SIZE, STREAK_MARKS, badgeIds, dayOf, describePlayer, plain, readBadges, readBoard, readGame, readPlayer, scoreRule, weekBoard,
} from '../lib/tools/game-kit/src/game-kit.js';
import { board as practiceBoard, checkIn, newPractice, postScore, sleep } from '../lib/tools/game-kit/src/practice.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = {
  game: $('game'), address: $('address'), board: $('board'), check: $('check'), network: $('network'), status: $('status'),
  result: $('result'), boardBox: $('board-box'), boardTitle: $('board-title'), boardList: $('board-list'), boardRule: $('board-rule'),
};

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('game')) ui.game.value = params.get('game').slice(0, 40);
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);
ui.board.value = /^\d{1,20}$/.test(params.get('board') ?? '') ? params.get('board') : String(weekBoard(Date.now()));

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

const short = (a) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const when = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '');

function showBoard(board, me) {
  ui.boardList.replaceChildren();
  ui.boardTitle.textContent = `Top ${BOARD_SIZE} on board ${board.board}`;
  if (!board.entries.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No scores on this board yet.';
    ui.boardList.append(li);
  }
  for (const e of board.entries) {
    const li = document.createElement('li');
    if (e.player === me) li.className = 'me';
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = e.player === me ? `${short(e.player)} (you)` : short(e.player);
    who.title = e.player;
    const score = document.createElement('strong');
    score.textContent = nice(String(e.score));
    const at = document.createElement('span');
    at.className = 'when';
    at.textContent = when(e.at);
    li.append(who, score, at);
    ui.boardList.append(li);
  }
  ui.boardBox.hidden = false;
}

async function check() {
  const game = ui.game.value.trim();
  const me = ui.address.value.trim();
  const boardText = ui.board.value.trim();
  ui.result.hidden = true;
  ui.boardBox.hidden = true;
  if (!game) return say('Paste the game\'s address first.', 'bad');
  if (!/^\d{1,20}$/.test(boardText) || BigInt(boardText) >= 2n ** 64n) return say('Board: a whole number (this week\'s is filled in for you).', 'bad');
  ui.check.disabled = true;
  say('Reading the game…');
  try {
    const reader = createReader({ network: ui.network.value });
    const g = await readGame(reader, game);
    if (!g.ok) return say(g.reason, 'bad');
    const board = await readBoard(reader, game, BigInt(boardText));
    const items = [
      { value: plain(g.settings.name, 40), label: 'Game' },
      { value: nice(String(g.settings.players)), label: 'Players who checked in' },
    ];
    let says = scoreRule(g.settings);
    let mood = 'info';
    if (me) {
      const [p, head, badges] = await Promise.all([readPlayer(reader, game, me), reader.headInfo(), readBadges(reader, game)]);
      const d = describePlayer(p, dayOf(head.time || Date.now()));
      const names = new Map(badges.map((b) => [b.id, plain(b.name, 30)]));
      const mine = badgeIds(p.badges).map((id) => names.get(id) ?? `Badge ${id}`);
      items.push(
        { value: d.streakAlive ? `${p.streak} day${p.streak === 1 ? '' : 's'}` : '0 days', label: 'Streak now', tone: d.streakAlive ? 'good' : 'warn' },
        { value: `${p.bestStreak}`, label: 'Best streak' },
        { value: nice(String(p.checkins)), label: 'Check-ins' },
        { value: mine.length ? mine.join(', ') : 'None yet', label: 'Badges' },
      );
      says = `${d.says} ${says}`;
      mood = d.streakAlive || p.checkins === 0n ? 'good' : 'warn';
    }
    report(ui.result, { items, says, mood, next: [] });
    ui.result.hidden = false;
    showBoard(board, me);
    ui.boardRule.textContent = `Owner: ${g.settings.owner}. Board numbers are the game's choice; this week's is ${weekBoard(Date.now())}.`;
    say('');
  } catch (e) {
    say(plainError(e, 'Could not read the game: '), 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', check);
for (const el of [ui.game, ui.address, ui.board]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
if (params.get('game')) check();

// ---------- the example game: the contract's rules, played in the page only ----------

let game = newPractice([{ name: 'Ava', score: 940 }, { name: 'Ben', score: 720 }, { name: 'Cleo', score: 510 }, { name: 'Dev', score: 280 }]);

function drawPractice() {
  if (game.says) $('practice-says').textContent = game.says;
  $('practice-badges').replaceChildren(...STREAK_MARKS.map((m) => {
    const li = document.createElement('li');
    const won = game.badges.includes(m);
    li.textContent = won ? `🏅 ${m}-day streak` : `${m}-day streak`;
    if (won) li.className = 'won';
    return li;
  }));
  $('practice-board').replaceChildren(...practiceBoard(game).map((e) => {
    const li = document.createElement('li');
    if (e.me) li.className = 'me';
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = e.name;
    const score = document.createElement('strong');
    score.textContent = String(e.score);
    li.append(who, score);
    return li;
  }));
}
const play = (next) => { game = next; drawPractice(); };
$('practice-check').addEventListener('click', () => play(checkIn(game)));
$('practice-sleep').addEventListener('click', () => play(sleep(game)));
$('practice-skip').addEventListener('click', () => play(sleep(game, 2)));
$('practice-score').addEventListener('click', () => play(postScore(game, 100 + Math.floor(Math.random() * 900))));
drawPractice();
