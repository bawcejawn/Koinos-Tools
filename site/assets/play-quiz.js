// The parts Koinos trivia and Spot the fake share: progress dots, number keys, the end screen with squares, the
// streak, the last week and the rounds that were missed. Text only (textContent); results stay in this browser
// (play.js).

import { beatOf, beatWords, confetti, dayKey, gameStreak, loadResults, pop, saveResult, showAfter, sound, weekStrip, withBeat } from './play.js';

const $ = (id) => document.getElementById(id);

/** One dot a round: green right, red wrong, a ring on the round now. */
export function drawDots(total, answers) {
  $('dots').replaceChildren(...Array.from({ length: total }, (_, i) => {
    const d = document.createElement('i');
    d.className = i < answers.length ? (answers[i] ? 'is-right' : 'is-wrong') : i === answers.length ? 'is-now' : '';
    return d;
  }));
}

/** Keys 1, 2, 3 ... pick an answer. The button's own small number shows it. */
export function numberKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select') || $('play').hidden) return;
    const b = /^[1-9]$/.test(e.key) && $('options').querySelectorAll('button')[Number(e.key) - 1];
    if (b && !b.disabled) b.click();
  });
}

/** After a pick: the sound and a small move. */
export function feel(right, button) {
  sound(right ? 'right' : 'wrong');
  pop(button, right ? 'is-pop' : 'is-shake');
}

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

/** "🔥 4 days in a row", or a nudge before today's game is played. */
export function streakWords(game) {
  const results = loadResults();
  const today = dayKey(Date.now());
  const n = gameStreak(results, game, today);
  if (!n) return '';
  return results[game]?.[today] === undefined ? `🔥 ${days(n)} in a row. Play today to keep it.` : `🔥 ${days(n)} in a row`;
}

/** Opened from a friend's "beat my score" link: says what to beat above the Start buttons. */
export function showBeat(total) {
  const beat = beatOf(location.search, total);
  if (beat === null) return;
  const p = document.createElement('p');
  p.className = 'play-beat';
  p.id = 'beat';
  p.textContent = `🤝 A friend got ${beat} of ${total}. Can you beat it?`;
  $('start-box').prepend(p);
}

/**
 * The end screen. game: the key results are kept under; daily: this was today's set (kept once a day); replay: it is
 * only being shown again; startedAt: when the set was started (ms), so one finished after midnight UTC counts for its
 * own day, not the new one; r: { right, total, words, share }; missed: [{ title, why }]; next: words for the countdown;
 * dared: a friend's score in the link is for this set.
 */
export function showEnd({ game, ticksAs = game, daily, replay = false, startedAt, answers, r, missed = [], next, dared = true }) {
  if (daily && !replay) {
    saveResult(game, answers, { now: startedAt });
    if (ticksAs !== game) saveResult(ticksAs, answers, { now: startedAt });
  }
  $('start-box').hidden = true;
  $('play').hidden = true;
  $('final').textContent = `${r.right} of ${r.total}`;
  $('squares').textContent = answers.map((a) => (a ? '🟩' : '🟥')).join('');
  const against = beatWords(r.right, daily && dared ? beatOf(location.search, r.total) : null);
  $('final-words').textContent = `${against ? `${against} ` : ''}${replay ? `You played today. ${r.words}` : r.words}`;
  // Only today's set is the same for a friend, so only that one dares them.
  const share = daily ? withBeat(r.share, r.right) : r.share;
  $('share').textContent = share;
  $('end-streak').textContent = daily ? streakWords(game) : '';
  $('week').replaceChildren(weekStrip(game, (x) => (Array.isArray(x) ? `${x.filter(Boolean).length}/${x.length}` : String(x))));
  const box = $('missed');
  box.hidden = !missed.length;
  box.querySelector('summary').textContent = `Worth another look (${missed.length})`;
  box.querySelector('ul').replaceChildren(...missed.map(({ title, why }) => {
    const li = document.createElement('li');
    const b = document.createElement('strong');
    b.textContent = title;
    li.append(b, ` ${why}`);
    return li;
  }));
  $('end').hidden = false;
  showAfter($('after'), { game: ticksAs, next, share: () => share });
  if (replay) return;
  pop($('end'), 'is-pop');
  $('final').tabIndex = -1;
  $('final').focus({ preventScroll: true });
  if (r.right === r.total) { confetti(90); sound('win'); } else sound('right');
}
