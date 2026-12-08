// Spot the fake: the game. It reads only this site's own token list files, signs and sends nothing,
// and shows everything as text (textContent), never as HTML.

import { makeRounds, daySeed, result } from '../lib/tools/spot-the-fake/src/spot-the-fake.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const game = { rounds: [], at: 0, answers: [], seed: 0, lists: null };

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

async function start(seed) {
  say('Loading the real tokens…');
  try {
    const { tokenList, sameNames } = await lists();
    game.rounds = makeRounds({ tokenList, sameNames, seed });
  } catch {
    return say('The token list did not load, so the game cannot start. Try again in a minute.', 'bad');
  }
  say('');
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
  $('bar').style.width = `${(game.at / game.rounds.length) * 100}%`;
  $('clue').textContent = r.clue;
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
  box.querySelector('button')?.focus();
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
    const tag = document.createElement('span');
    tag.className = 'fake-tag';
    tag.textContent = o.real ? 'Real' : 'Fake';
    b.append(tag);
  }
  $('verdict').textContent = right ? '✓ Right! That is the real one.' : '✗ That was the fake.';
  $('verdict').className = `fake-verdict ${right ? 'good' : 'bad'}`;
  $('why').textContent = r.why;
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  $('next').textContent = game.at + 1 < game.rounds.length ? 'Next' : 'See my score';
  $('answer').hidden = false;
  $('next').focus();
}

function next() {
  game.at += 1;
  if (game.at < game.rounds.length) return show();
  const r = result(game.answers, { seed: game.seed });
  $('play').hidden = true;
  $('final').textContent = `${r.right} of ${r.total}`;
  $('final-words').textContent = r.words;
  $('share').textContent = r.share;
  $('end').hidden = false;
}

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % 10_000_000; // below 20,000,000: never looks like a date

$('start').addEventListener('click', () => start(daySeed()));
$('random').addEventListener('click', () => start(randomSeed()));
$('again').addEventListener('click', () => start(randomSeed()));
$('next').addEventListener('click', next);
// ?seed=N replays a set (tests, or sharing a random ten).
if (/^\d{1,9}$/.test(params.get('seed') ?? '')) start(Number(params.get('seed')));
