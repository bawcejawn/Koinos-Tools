// Spot the fake: the game. It reads only this site's own token list files, signs and sends nothing,
// and shows everything as text (textContent), never as HTML. Today's results are kept only in this browser
// (assets/play.js), one for each edition.

import { makeRounds, daySeed, result } from '../lib/tools/spot-the-fake/src/spot-the-fake.js';
import { everydayResult, makeEverydayRounds } from '../lib/tools/spot-the-fake/src/everyday.js';
import { bringUp, calm, soundButton, todaysResult } from '../assets/play.js';
import { drawDots, feel, numberKeys, showBeat, showEnd, streakWords } from '../assets/play-quiz.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const game = { rounds: [], at: 0, answers: [], seed: 0, lists: null, mode: 'koinos', daily: false, startedAt: 0 };
// Each edition keeps its own result and streak; either one ticks "Fakes" in the bar of daily games.
const linkMode = new URLSearchParams(location.search).get('mode') === 'everyday' ? 'everyday' : 'koinos'; // a friend's score is for the set their link opens
const KEYS = { koinos: 'spot-the-fake-koinos', everyday: 'spot-the-fake-everyday' };

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind ? `result ${kind}` : 'result';
}

async function lists() {
  if (game.lists) return game.lists;
  const get = async (path) => {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const [tokenList, sameNames] = await Promise.all([get('../token-list/mainnet.json'), get('../token-list/same-names.json').catch(() => ({ names: [] }))]);
  game.lists = { tokenList, sameNames };
  return game.lists;
}

// mode 'koinos': tokens, addresses, @names and sites. mode 'everyday': the scam text quiz (texts, emails, DMs),
// built into the page, nothing loaded.
async function start(seed, mode = game.mode, daily = false) {
  game.daily = daily;
  game.startedAt = Date.now();
  if (mode === 'everyday') {
    game.rounds = makeEverydayRounds({ seed });
  } else {
    say('Loading the real tokens…');
    try {
      const { tokenList, sameNames } = await lists();
      game.rounds = makeRounds({ tokenList, sameNames, seed });
    } catch {
      return say('The token list did not load, so the game cannot start. Try again in a minute.', 'bad');
    }
  }
  say('');
  game.mode = mode;
  $('game').dataset.mode = mode;
  game.seed = seed;
  game.at = 0;
  game.answers = [];
  $('start-box').hidden = true;
  $('end').hidden = true;
  $('play').hidden = false;
  show();
}

function show() {
  const r = game.rounds[game.at];
  $('round-no').textContent = `Round ${game.at + 1} of ${game.rounds.length}`;
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  drawDots(game.rounds.length, game.answers);
  $('clue').textContent = r.clue;
  const msg = $('message');
  msg.hidden = !r.message;
  if (r.message) {
    msg.dataset.channel = r.message.channel;
    $('message-from').textContent = `${r.message.label} · ${r.message.from}`;
    $('message-body').textContent = r.message.body;
  }
  $('answer').hidden = true;
  const box = $('options');
  box.replaceChildren();
  r.options.forEach((o, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fake-option';
    b.dataset.index = String(i);
    const big = document.createElement('span');
    big.className = 'fake-option-text';
    big.textContent = o.text;
    b.append(big);
    if (!r.hideSub) {
      const small = document.createElement('span');
      small.className = 'fake-option-sub';
      small.textContent = o.sub;
      b.append(small);
    }
    b.addEventListener('click', () => answer(i));
    box.append(b);
  });
  box.querySelector('button')?.focus({ preventScroll: true });
  bringUp($('game'));
}

function answer(i) {
  const r = game.rounds[game.at];
  if (!$('answer').hidden) return;
  const right = r.options[i].real;
  game.answers.push(right);
  for (const b of $('options').querySelectorAll('button')) {
    b.disabled = true;
    const o = r.options[Number(b.dataset.index)];
    b.classList.add(o.real ? 'is-real' : 'is-fake');
    if (!r.message) {
      const tag = document.createElement('span');
      tag.className = 'fake-tag';
      tag.textContent = o.real ? 'Real' : 'Fake';
      b.append(tag);
    }
    if (Number(b.dataset.index) === i) feel(right, b);
  }
  drawDots(game.rounds.length, game.answers);
  $('verdict').textContent = right ? (r.right ?? '✓ Right! That is the real one.') : (r.wrong ?? '✗ That was the fake.');
  $('verdict').className = `fake-verdict ${right ? 'good' : 'bad'}`;
  $('why').textContent = r.why;
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  $('next').textContent = game.at + 1 < game.rounds.length ? 'Next' : 'See my score';
  $('answer').hidden = false;
  $('next').focus({ preventScroll: true });
  $('next').scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
}

function next() {
  game.at += 1;
  if (game.at < game.rounds.length) return show();
  finish();
}

function finish() {
  showEnd({
    game: KEYS[game.mode],
    ticksAs: 'spot-the-fake',
    daily: game.daily,
    startedAt: game.startedAt,
    answers: game.answers,
    r: (game.mode === 'everyday' ? everydayResult : result)(game.answers, { seed: game.seed }),
    missed: game.rounds.filter((_, i) => !game.answers[i]).map((x) => ({ title: x.message ? `"${x.message.body}"` : x.clue, why: x.why })),
    next: 'Ten new rounds',
    dared: game.mode === linkMode,
  });
  const other = game.mode === 'everyday' ? 'koinos' : 'everyday';
  $('other').textContent = other === 'everyday' ? '📱 Now the Scam text quiz' : '🕵️ Now the Koinos fakes';
  $('other').onclick = () => playToday(other);
  $('other').hidden = Array.isArray(todaysResult(KEYS[other]));
}

// Today's ten count once a day; playing them again is just practice.
const playToday = (mode) => start(daySeed(), mode, !Array.isArray(todaysResult(KEYS[mode])));

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % 10_000_000; // below 20,000,000: never looks like a date

function showDone(id, mode) {
  const r = todaysResult(KEYS[mode]);
  $(id).textContent = Array.isArray(r) ? `✓ Today: ${r.filter(Boolean).length} of ${r.length}` : streakWords(KEYS[mode]);
}
showDone('koinos-done', 'koinos');
showDone('everyday-done', 'everyday');
$('game').prepend(soundButton());
numberKeys();
showBeat(10);
$('start').addEventListener('click', () => playToday('koinos'));
$('random').addEventListener('click', () => start(randomSeed(), 'koinos'));
$('everyday').addEventListener('click', () => playToday('everyday'));
$('again').addEventListener('click', () => start(randomSeed()));
$('next').addEventListener('click', next);
// ?mode=everyday opens the scam text quiz; ?seed=N replays a set (tests, or sharing a random ten).
if (params.get('mode') === 'everyday') game.mode = 'everyday';
if (/^\d{1,9}$/.test(params.get('seed') ?? '')) start(Number(params.get('seed')));
else if (game.mode === 'everyday') {
  $('everyday-box').classList.add('picked');
  // Wait until the site's shell has moved the page around, or the page opens far below the game.
  const show = () => { $('everyday').focus({ preventScroll: true }); bringUp($('game')); };
  if (document.body.classList.contains('shell-ready')) show();
  else {
    const wait = new MutationObserver(() => {
      if (!document.body.classList.contains('shell-ready')) return;
      wait.disconnect();
      show();
    });
    wait.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
}
