// Koinos trivia daily: the quiz. Nothing is read from a node, signed or sent; the questions are built in, today's
// result is kept only in this browser (assets/play.js), and everything is shown as text (textContent), never as HTML.

import { dayQuestions, daySeed, result, sourceUrl, todaysQuestions } from '../lib/tools/trivia-daily/src/trivia-daily.js';
import { bringUp, calm, soundButton, todaysResult } from '../assets/play.js';
import { drawDots, feel, numberKeys, showBeat, showEnd, streakWords } from '../assets/play-quiz.js';

const $ = (id) => document.getElementById(id);
const ID = 'trivia-daily';
const params = new URLSearchParams(location.search);
const game = { questions: [], at: 0, answers: [], seed: 0, daily: false, startedAt: 0 };

function start(questions, seed, daily = false) {
  Object.assign(game, { questions, seed, daily, at: 0, answers: [], startedAt: Date.now() });
  $('start-box').hidden = true;
  $('end').hidden = true;
  $('play').hidden = false;
  show();
}

function show() {
  const q = game.questions[game.at];
  $('round-no').textContent = `Question ${game.at + 1} of ${game.questions.length}`;
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  drawDots(game.questions.length, game.answers);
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
  box.querySelector('button')?.focus({ preventScroll: true });
  bringUp($('game'));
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
    if (index === i) feel(right, b);
  }
  drawDots(game.questions.length, game.answers);
  $('verdict').textContent = right ? '✓ Right!' : '✗ Not quite.';
  $('verdict').className = `fake-verdict ${right ? 'good' : 'bad'}`;
  $('why').textContent = q.why;
  $('source').href = sourceUrl(q.source);
  $('score').textContent = `${game.answers.filter(Boolean).length} right`;
  $('next').textContent = game.at + 1 < game.questions.length ? 'Next' : 'See my score';
  $('answer').hidden = false;
  $('next').focus({ preventScroll: true });
  $('next').scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
}

function finish(replay = false) {
  showEnd({
    game: ID,
    daily: game.daily,
    startedAt: game.startedAt,
    replay,
    answers: game.answers,
    r: result(game.answers, { seed: game.seed }),
    missed: game.questions.filter((_, i) => !game.answers[i]).map((q) => ({ title: q.question, why: `${q.options.find((o) => o.right).text}. ${q.why}` })),
    next: 'Five new questions',
  });
}

function next() {
  game.at += 1;
  if (game.at < game.questions.length) show();
  else finish();
}

const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % 10_000_000; // below 20,000,000: never looks like a date
const playRandom = () => { const seed = randomSeed(); start(dayQuestions(seed), seed); };

$('game').prepend(soundButton());
numberKeys();
showBeat(5);
$('streak').textContent = streakWords(ID);
$('start').addEventListener('click', () => start(todaysQuestions(Date.now()), daySeed(), true));
$('random').addEventListener('click', playRandom);
$('again').addEventListener('click', playRandom);
$('next').addEventListener('click', next);

const done = todaysResult(ID);
if (/^\d{1,9}$/.test(params.get('seed') ?? '')) {
  // ?seed=N replays a set (tests, or sharing a random five).
  const seed = Number(params.get('seed'));
  start(dayQuestions(seed), seed);
} else if (Array.isArray(done)) {
  // Today's five are played once a day: coming back shows how it went and when the next five come.
  Object.assign(game, { questions: todaysQuestions(Date.now()), seed: daySeed(), daily: true, answers: done });
  finish(true);
}
