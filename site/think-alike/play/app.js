// Think Alike, full screen. The questions and rules are in tools/think-alike/src; the frame, sounds and dare link in
// assets/dare.js. No wallet, nothing read from or sent to anywhere; every word is shown as text.
import { boom, calm, dareLink, newBoard, note, readDare, rng, stage } from '../../assets/dare.js';
import { ROUNDS, SECONDS, MISSED, gameCode, questionsOf, freshest, readFields, fieldsOf, matches, count, levelOf, cardOf, inviteWords, resultWords } from '../../lib/tools/think-alike/src/think-alike.js';

const $ = (id) => document.getElementById(id);
const frame = stage();
// One pair of colours for each question. Dark words read well on all of them.
const PAIRS = [['#ff9180', '#7fe3d2'], ['#ffd23f', '#b9a2ff'], ['#8fd3ff', '#ffab5c'], ['#ff9ecb', '#a5e66f'], ['#7fe3d2', '#ffb4a2'], ['#b9a2ff', '#ffe066'], ['#ffab5c', '#8fd3ff'], ['#a5e66f', '#ff9ecb'], ['#ffb4a2', '#8fd3ff'], ['#ffe066', '#ff9180']];

// Kept in this browser only: questions seen lately, and which links this person sent or answered.
const KEY = 'koinos-tools.think-alike.v1';
const KEEP = 40;
const kept = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const list = (name) => { const v = kept()[name]; return Array.isArray(v) ? v : []; };
function remember(name, items) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), [name]: [...new Set([...items, ...list(name)])].slice(0, KEEP) })); } catch { /* private mode: nothing kept */ }
}
const linkId = (...picks) => fieldsOf(game, ...picks).join('.');

const chord = (step) => [0, 2, 4, 5].forEach((n, i) => note(step + n, { late: i * 0.07, seconds: 0.35 }));
const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch { /* not on this phone */ } };

function confetti(n) {
  if (calm()) return;
  const colours = ['#ff9180', '#ffd23f', '#4be08a', '#b9a2ff', '#fff', '#1d1038'];
  for (let i = 0; i < n; i += 1) {
    const bit = document.createElement('i');
    bit.className = 'bit';
    bit.style.background = colours[i % colours.length];
    bit.style.left = '50%'; bit.style.top = '45%';
    document.body.append(bit);
    const angle = Math.random() * 6.28, far = 120 + Math.random() * Math.max(innerWidth, innerHeight) * 0.5;
    bit.animate([{ transform: 'translate(-50%,-50%)' }, { transform: `translate(${Math.cos(angle) * far}px, ${Math.sin(angle) * far + 160}px) rotate(${Math.random() * 900}deg)`, opacity: 0 }],
      { duration: 700 + Math.random() * 600, easing: 'cubic-bezier(.1,.7,.4,1)' }).onfinish = () => bit.remove();
  }
}

// ---------- one game ----------
// first: the friend's picks when answering somebody, or null when playing first.
let game, questions, first, picks, near, live = false, timers = [], next = null;
const later = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
const newGame = () => {
  const codes = Array.from({ length: 24 }, () => gameCode(newBoard()));
  return codes[freshest(codes.map((c) => questionsOf(c, rng)), list('seen'))];
};

function start(code, friend = null, isNear = false) {
  clearTimers();
  game = code; questions = questionsOf(code, rng); first = friend; near = isNear; picks = [];
  remember('seen', questions.map((q) => q.id), 40);
  frame.close();
  $('game').inert = false;
  $('dots').replaceChildren(...questions.map(() => document.createElement('li')));
  $('how').textContent = friend ? (near ? 'Your turn! Tap the one you like' : 'A friend picked. Do you match?') : 'Tap the one you like';
  ask();
}

function ask() {
  const i = picks.length, board = $('board');
  clearTimers();
  board.className = i ? '' : 'opening';
  [$('a'), $('b')].forEach((el, s) => {
    const side = questions[i].sides[s];
    el.className = 'side';
    el.style.background = PAIRS[i][s];
    el.querySelector('.pic').textContent = side.pic;
    el.querySelector('.name').textContent = side.name;
    el.querySelector('.tag').hidden = true;
  });
  $('shout').hidden = true;
  $('hello').hidden = i > 0;
  $('ring').toggleAttribute('hidden', i === 0);
  $('ring').classList.remove('hurry');
  $('dots').children[i].className = 'now';
  if (i) { void board.offsetWidth; board.classList.add('in'); }
  $('aloud').textContent = `Question ${i + 1} of ${ROUNDS}: ${questions[i].sides[0].name} or ${questions[i].sides[1].name}?`;
  live = true; next = null;
  if (!i) return;
  $('left').getAnimations().forEach((a) => a.cancel());
  $('left').animate([{ strokeDashoffset: 0 }, { strokeDashoffset: 100 }], { duration: SECONDS * 1000, fill: 'forwards' });
  later(() => { $('ring').classList.add('hurry'); note(12, { seconds: 0.06 }); }, (SECONDS - 1.5) * 1000);
  later(() => note(12, { seconds: 0.06 }), (SECONDS - 0.8) * 1000);
  later(() => choose(MISSED), SECONDS * 1000);
}

function shout(text, kind) {
  $('shout').textContent = text; $('shout').className = kind; $('shout').hidden = false;
}

function choose(pick) {
  if (!live) return;
  live = false; clearTimers();
  const i = picks.length, sides = [$('a'), $('b')], dot = $('dots').children[i];
  picks.push(pick);
  $('board').className = 'picked';
  const mine = questions[i].sides[pick];
  if (mine) { sides[pick].classList.add('won'); sides[1 - pick].classList.add('lost'); buzz(12); }
  if (!first) {
    dot.className = 'done';
    if (mine) { note(i, { volume: 0.2 }); note(i + 2, { late: 0.07 }); } else boom(0.25);
    shout(mine ? mine.says : 'Too slow!', 'solo');
    return goOn(mine ? 850 : 1000);
  }
  if (mine) note(2);
  // The friend's pick lands a moment later: that wait is the fun part.
  later(() => {
    const theirs = first[i], same = mine && theirs === pick;
    dot.className = same ? 'yes' : 'no';
    if (same) {
      const run = matches(first.slice(0, i + 1), picks).reverse().findIndex((m) => !m);
      const streak = run < 0 ? i + 1 : run;
      shout(streak >= 3 ? `${streak} in a row!` : 'Match!', 'yes');
      chord(Math.min(streak, 6)); confetti(20 + streak * 8); buzz(30);
    } else {
      boom(0.25);
      if (theirs !== MISSED) {
        sides.forEach((el) => el.classList.remove('lost', 'won'));
        const tag = sides[theirs].querySelector('.tag');
        tag.textContent = near ? 'Their pick' : 'Your friend’s pick'; tag.hidden = false;
      }
      shout(!mine ? 'Too slow!' : theirs === MISSED ? 'They were too slow!' : 'Nope!', 'no');
    }
    $('aloud').textContent = $('shout').textContent;
    goOn(same ? 950 : 1250);
  }, mine ? 380 : 0);
}

function goOn(ms) {
  const after = () => { if (next !== after) return; next = null; clearTimers(); if (picks.length < ROUNDS) ask(); else finish(); };
  // A tap skips the rest, but not one that was meant for the question before.
  later(() => { next = after; }, 300);
  later(() => { next = after; after(); }, ms);
}
[$('a'), $('b')].forEach((el, s) => el.addEventListener('click', () => { if (live) choose(s); else next?.(); }));
addEventListener('keydown', (e) => {
  if ($('game').inert || e.repeat) return;
  const s = { ArrowLeft: 0, ArrowUp: 0, 1: 0, ArrowRight: 1, ArrowDown: 1, 2: 1 }[e.key];
  if (s === undefined) return;
  e.preventDefault();
  if (live) choose(s); else next?.();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && live && picks.length) clearTimers(); else if (!document.hidden && live && picks.length) ask(); });

// ---------- the end ----------

const picOf = (i, pick) => questions[i].sides[pick]?.pic ?? '💤';
function tiles(kind, texts) {
  const ol = document.createElement('ol');
  ol.id = 'rows';
  ol.className = kind;
  ol.setAttribute('aria-hidden', 'true'); // the score and the headline say it in words
  ol.append(...texts.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  return ol;
}
function fresh() {
  history.replaceState(null, '', location.pathname); // a friend's link is done: a reload starts something new
  start(newGame());
}
function stop() {
  clearTimers();
  live = false;
  next = null;
  $('game').inert = true;
}

function finish() {
  if (first) { result(first, picks, near ? 'near' : 'second'); return; }
  const [mine, code] = [picks, game];
  const card = cardOf(questions, mine);
  remember('sent', [linkId(mine)]);
  stop();
  frame.result({
    title: `You think like a ${card?.name ?? 'Sleepy Snail'}`,
    score: card?.pic ?? '🐌',
    under: card?.line ?? 'Ten questions, no hurry at all.',
    picture: tiles('solo', mine.map((p, i) => picOf(i, p))),
    dare: { label: 'Send it to a friend', text: inviteWords(), link: dareLink(...fieldsOf(code, mine)), sent: 'Sent? They answer with a link of their own.' },
    buttons: [{ label: 'Pass the phone', press: () => start(code, mine, true) }, { label: 'Ten new ones', press: fresh }],
  });
  chord(5);
  confetti(50);
}

/** Who is looking: 'second' just answered, 'near' shares this phone, 'first' gets the answer back, 'other' is anybody else. */
function result(one, two, who) {
  const same = matches(one, two);
  const n = count(same);
  const { title, line } = levelOf(n);
  if (who === 'second') remember('answered', [linkId(one, two)]);
  stop();
  // Each tile shows the pick of the person looking first.
  const [left, right] = who === 'second' ? [two, one] : [one, two];
  const picture = tiles('pair', same.map((_, i) => picOf(i, left[i]) + picOf(i, right[i])));
  const send = { label: who === 'second' ? 'Show them' : 'Send the result', text: resultWords(same), link: dareLink(...fieldsOf(game, one, two)), sent: 'Sent? Now they can see it too.' };
  frame.result({
    title: { first: 'Your friend played!', other: 'Do these two match?' }[who] ?? 'Do you two match?',
    score: 0,
    under: 'of 10 the same',
    picture,
    dare: send,
    buttons: [{ label: { second: 'Your turn to go first', near: 'Another ten', first: 'Pick ten more for them', other: 'Play it yourself' }[who], press: fresh, main: who !== 'second' }],
  });
  const [heading, number, under] = [$('dare-result'), $('dare-number'), document.querySelector('.dare-under')];
  const step = calm() ? 0 : 230;
  let so = 0;
  [...picture.children].forEach((li, i) => {
    li.className = 'wait';
    later(() => {
      li.className = `show ${same[i] ? 'yes' : 'no'}`;
      if (!same[i]) { note(0, { seconds: 0.08, volume: 0.08 }); return; }
      so += 1;
      number.textContent = String(so);
      note(so + 2, { volume: 0.2 });
    }, 400 + i * step);
  });
  later(() => {
    heading.textContent = title;
    under.textContent = `of 10 the same. ${line}`;
    $('aloud').textContent = `${n} of 10 the same. ${title}. ${line}`;
    chord(n >= 6 || n === 0 ? 6 : 1);
    if (n >= 6 || n === 0) confetti(40 + n * 8);
  }, 550 + ROUNDS * step);
}

function open() {
  const link = readFields(readDare(location.hash));
  if (!link) { start(newGame()); return; }
  if (!link.second) { start(link.game, link.first); return; }
  clearTimers();
  game = link.game;
  questions = questionsOf(game, rng);
  first = null;
  picks = [];
  const { first: one, second: two } = link;
  result(one, two, list('answered').includes(linkId(one, two)) ? 'second' : list('sent').includes(linkId(one)) ? 'first' : 'other');
}
addEventListener('hashchange', open);
open();
