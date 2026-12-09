// Koinos trivia daily: the quiz. Nothing is read from a node, signed, sent or saved; the questions are built in,
// and everything is shown as text (textContent), never as HTML.

import { dayQuestions, daySeed, result, sourceUrl } from '../lib/tools/trivia-daily/src/trivia-daily.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const game = { questions: [], at: 0, answers: [], seed: 0 };

function start(seed) {
  game.questions = dayQuestions(seed);
  game.seed = seed;
  game.at = 0;
  game.answers = [];
  $('start-box').hidden = true;
  $('end').hidden = true;
  $('play').hidden = false;
  show();
}

function show() {
  const q = game.questions[game.at];
  $('round-no').textContent = `Question ${game.at + 1} of ${game.questions.length}`;
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  $('bar').style.width = `${(game.at / game.questions.length) * 100}%`;
  $('clue').textContent = q.question;
  $('answer').hidden = true;
  const box = $('options');
  box.replaceChildren();
  q.options.forEach((o, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fake-option';
    b.dataset.index = String(i);
    const text = document.createElement('span');
    text.className = 'fake-option-text';
    text.textContent = o.text;
    b.append(text);
    b.addEventListener('click', () => answer(i));
    box.append(b);
  });
  box.querySelector('button')?.focus();
}

function answer(i) {
  const q = game.questions[game.at];
  if (!$('answer').hidden) return;
  const right = q.options[i].right;
  game.answers.push(right);
  for (const b of $('options').querySelectorAll('button')) {
    b.disabled = true;
    const index = Number(b.dataset.index);
    const o = q.options[index];
    if (o.right) b.classList.add('is-real');
    else if (index === i) b.classList.add('is-fake');
    if (o.right || index === i) {
      const tag = document.createElement('span');
      tag.className = 'fake-tag';
      tag.textContent = o.right ? 'Right' : 'Your pick';
      b.append(tag);
    }
  }
  $('verdict').textContent = right ? '✓ Right!' : '✗ Not quite.';
  $('verdict').className = `fake-verdict ${right ? 'good' : 'bad'}`;
  $('why').textContent = q.why;
  $('source').href = sourceUrl(q.source);
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  $('next').textContent = game.at + 1 < game.questions.length ? 'Next' : 'See my score';
  $('answer').hidden = false;
  $('next').focus();
}

function next() {
  game.at += 1;
  if (game.at < game.questions.length) return show();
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
// ?seed=N replays a set (tests, or sharing a random five).
if (/^\d{1,9}$/.test(params.get('seed') ?? '')) start(Number(params.get('seed')));
