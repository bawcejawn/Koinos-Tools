// Think Alike, full screen. The questions and rules are in tools/think-alike/src; the frame, sounds and dare link in
// assets/dare.js. No wallet, nothing read from or sent to anywhere; every word is shown as text.
import { boom, calm, dareLink, newBoard, note, readDare, rng, stage } from '../../assets/dare.js';
import { ANIMALS, ROUNDS, MISSED, gameCode, kindOf, nextKind, questionsOf, freshest, readFields, fieldsOf, matches, count, runOf, secondsFor, levelOf, cardOf, inviteWords, resultWords } from '../../lib/tools/think-alike/src/think-alike.js';

const $ = (id) => document.getElementById(id);
const frame = stage();
// One pair of colours for each question. Dark words read well on all of them.
const PAIRS = [['#ff9180', '#7fe3d2'], ['#ffd23f', '#b9a2ff'], ['#8fd3ff', '#ffab5c'], ['#ff9ecb', '#a5e66f'], ['#7fe3d2', '#ffb4a2'], ['#b9a2ff', '#ffe066'], ['#ffab5c', '#8fd3ff'], ['#a5e66f', '#ff9ecb'], ['#ffb4a2', '#8fd3ff'], ['#ffe066', '#ff9180']];

// Kept in this browser only: questions seen lately, which links this person sent or answered, and their matches.
const KEY = 'koinos-tools.think-alike.v1';
const KEEP = 60;
const kept = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const list = (name) => { const v = kept()[name]; return Array.isArray(v) ? v : []; };
function remember(name, items) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), [name]: [...new Set([...items, ...list(name)])].slice(0, KEEP) })); } catch { /* private mode: nothing kept */ }
}
const linkId = (...picks) => fieldsOf(game, ...picks).join('.');

const chord = (step) => [0, 2, 4, 5].forEach((n, i) => note(step + n, { late: i * 0.07, seconds: 0.35 }));
const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch { /* not on this phone */ } };

/** A burst of paper from the middle; with `pic`, of small copies of that picture. */
function confetti(n, pic) {
  if (calm()) return;
  const colours = ['#ff9180', '#ffd23f', '#4be08a', '#b9a2ff', '#fff', '#1d1038'];
  for (let i = 0; i < n; i += 1) {
    const bit = document.createElement('i');
    bit.className = 'bit';
    if (pic && i % 2 === 0) { bit.className = 'bit pic-bit'; bit.textContent = pic; } else bit.style.background = colours[i % colours.length];
    bit.style.left = '50%'; bit.style.top = '45%';
    document.body.append(bit);
    const angle = Math.random() * 6.28, far = 120 + Math.random() * Math.max(innerWidth, innerHeight) * 0.5;
    bit.animate([{ transform: 'translate(-50%,-50%)' }, { transform: `translate(${Math.cos(angle) * far}px, ${Math.sin(angle) * far + 160}px) rotate(${Math.random() * 900}deg)`, opacity: 0 }],
      { duration: 700 + Math.random() * 600, easing: 'cubic-bezier(.1,.7,.4,1)' }).onfinish = () => bit.remove();
  }
}

// ---------- one game ----------
// first: the friend's picks when answering somebody, or null when playing first.
let game, questions, first, picks, near, live = false, timers = [], next = null, asked = 0;
const later = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
const newGame = (kind = 'mix') => {
  const codes = Array.from({ length: 24 }, () => gameCode(newBoard(), kind));
  return codes[freshest(codes.map((c) => questionsOf(c, rng)), list('seen'))];
};

const HELLO = { mix: 'Tap the one you like', food: 'All food! Tap the tastier one', dream: 'Dream big! Tap your favourite', silly: 'Very silly. You must pick one!', duo: 'Things people argue about!' };
const OFFER = { mix: 'Ten of everything 🎲', food: 'Ten tasty ones 🍕', dream: 'Ten big dreams 🚀', silly: 'Ten silly ones 🤪', duo: 'Ten to argue about 💞' };

function start(code, friend = null, isNear = false) {
  clearTimers();
  game = code; questions = questionsOf(code, rng); first = friend; near = isNear; picks = [];
  remember('seen', questions.map((q) => q.id));
  frame.close();
  $('game').inert = false;
  $('dots').replaceChildren(...questions.map(() => document.createElement('li')));
  $('how').textContent = friend ? (near ? 'Your turn! Tap the one you like' : 'A friend picked. Do you match?') : HELLO[kindOf(code)];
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
  live = true; next = null; asked = performance.now();
  if (!i) return;
  const ms = secondsFor(i) * 1000;
  $('left').getAnimations().forEach((a) => a.cancel());
  $('left').animate([{ strokeDashoffset: 0 }, { strokeDashoffset: 100 }], { duration: ms, fill: 'forwards' });
  later(() => { $('ring').classList.add('hurry'); note(12, { seconds: 0.06 }); }, ms - 1500);
  later(() => note(12, { seconds: 0.06 }), ms - 800);
  later(() => choose(MISSED), ms);
}

function shout(text, kind) {
  $('shout').textContent = text; $('shout').className = kind; $('shout').hidden = false;
}

const SAME = ['Match!', 'Snap!', 'Same!', 'Yes!'];
const OTHER = ['Nope!', 'Really?', 'Oh no!', 'Uh-oh!'];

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
    if (mine) confetti(i && performance.now() - asked < 1000 ? 24 : 12, mine.pic);
    if (mine && i && performance.now() - asked < 1000) { note(i + 6, { late: 0.14 }); dot.textContent = '⚡'; }
    shout(mine ? mine.says : 'Too slow!', 'solo');
    return goOn(mine ? 850 : 1000);
  }
  if (mine) note(2);
  // The friend's pick lands a moment later: that wait is the fun part. With both people in the room it is longer, so
  // there is time to look at each other (and for whoever is filming).
  later(() => {
    const theirs = first[i], same = mine && theirs === pick;
    dot.className = same ? 'yes' : 'no';
    if (same) {
      const streak = runOf(matches(first.slice(0, i + 1), picks));
      shout(streak >= 3 ? `${streak} in a row!` : SAME[i % SAME.length], 'yes');
      chord(Math.min(streak, 6)); confetti(20 + streak * 8, mine.pic); buzz(30);
    } else {
      boom(0.25);
      if (theirs !== MISSED) {
        sides.forEach((el) => el.classList.remove('lost', 'won'));
        const tag = sides[theirs].querySelector('.tag');
        tag.textContent = near ? 'Their pick' : 'Your friend’s pick'; tag.hidden = false;
      }
      shout(!mine ? 'Too slow!' : theirs === MISSED ? 'They were too slow!' : OTHER[i % OTHER.length], 'no');
    }
    $('aloud').textContent = $('shout').textContent;
    goOn((same ? 950 : 1250) + (near ? 700 : 0));
  }, mine ? (near ? 750 : 380) : 0);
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
  const kind = nextKind(kindOf(game));
  history.replaceState(null, '', location.pathname); // a friend's link is done: a reload starts something new
  start(newGame(kind));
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
    title: `You think like a ${card.name}`,
    score: card.pic,
    under: card.line,
    picture: tiles('solo', mine.map((p, i) => picOf(i, p))),
    dare: { label: 'Send it to a friend', text: inviteWords(card), link: dareLink(...fieldsOf(code, mine)), sent: 'Sent? They answer with a link of their own.' },
    buttons: [{ label: 'Pass the phone', press: () => start(code, mine, true) }, { label: OFFER[nextKind(kindOf(code))], press: fresh }],
  });
  // The animals roll by, and one of them is you.
  const [heading, animal, under] = [$('dare-result'), $('dare-number'), document.querySelector('.dare-under')];
  const land = () => {
    [heading.textContent, animal.textContent, under.style.visibility] = [`You think like a ${card.name}`, card.pic, ''];
    animal.classList.add('landed');
    chord(5);
    confetti(50, card.pic);
  };
  if (calm()) { land(); return; }
  heading.style.minHeight = `${heading.offsetHeight}px`; // the buttons stay where they are
  heading.textContent = 'You think like a...';
  under.style.visibility = 'hidden';
  let at = 0;
  for (let i = 0; i < 12; i += 1) {
    later(() => { animal.textContent = ANIMALS[(i * 5) % ANIMALS.length]; note(i, { seconds: 0.07, volume: 0.09 }); }, at);
    at += 60 + i * 10;
  }
  later(land, at + 80);
}

/** The two animals of a pair, one at each end. Every match brings them closer. */
function pairOf(mine, theirs) {
  const track = document.createElement('div');
  track.id = 'meet';
  track.setAttribute('aria-hidden', 'true');
  const [a, heart, b] = [mine.pic, '💛', theirs.pic].map((text) => Object.assign(document.createElement('span'), { textContent: text }));
  heart.className = 'heart';
  track.append(a, heart, b);
  return { track, closer(n) { a.style.left = `${n * 3.4}%`; b.style.right = `${n * 3.4}%`; }, done(n) { track.className = n >= 6 ? 'love' : n <= 3 ? 'apart' : 'fine'; } };
}

/** Keeps a match with a friend in this browser. Says who was closest before it, or null. */
function keepMatch(id, n, animal) {
  const matched = list('matched').filter((m) => m && typeof m.id === 'string' && Number.isInteger(m.n) && typeof m.animal === 'string');
  const others = matched.filter((m) => m.id !== id);
  try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), matched: [{ id, n, animal }, ...others].slice(0, KEEP) })); } catch { /* private mode: nothing kept */ }
  return others.reduce((best, m) => (best && best.n >= m.n ? best : m), null);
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
  const rows = tiles('pair', same.map((_, i) => picOf(i, left[i]) + picOf(i, right[i])));
  const [me, them] = [cardOf(questions, left), cardOf(questions, right)];
  const pair = pairOf(me, them);
  const picture = document.createElement('div');
  const before = who === 'first' || who === 'second' ? keepMatch(linkId(one, two), n, `${them.name} ${them.pic}`) : null;
  // Everything has its place from the start, so no button moves while the matches come in.
  const words = Object.assign(document.createElement('p'), { id: 'words', className: 'wait', textContent: line });
  const record = Object.assign(document.createElement('p'), { id: 'record', className: 'wait', hidden: !before });
  if (before) record.textContent = n > before.n ? 'Your closest match so far! 🏆' : `Your closest so far: ${before.animal}, ${before.n} of 10`;
  picture.append(words, pair.track, rows, record);
  const send = { label: who === 'second' ? 'Show them' : 'Send the result', text: resultWords(same), link: dareLink(...fieldsOf(game, one, two)), sent: 'Sent? Now they can see it too.' };
  frame.result({
    title: { first: 'Your friend played!', other: 'Do they match?' }[who] ?? 'Do you two match?',
    score: 0,
    under: 'of 10 the same',
    picture,
    dare: send,
    buttons: [{ label: { second: 'Your turn to go first', near: 'Another ten', first: 'Pick ten more for them', other: 'Play it yourself' }[who], press: fresh, main: who !== 'second' }],
  });
  const [heading, number] = [$('dare-result'), $('dare-number')];
  const step = calm() ? 0 : 230;
  let so = 0;
  [...rows.children].forEach((li, i) => {
    li.className = 'wait';
    later(() => {
      li.className = `show ${same[i] ? 'yes' : 'no'}`;
      if (!same[i]) { note(0, { seconds: 0.08, volume: 0.08 }); return; }
      so += 1;
      number.textContent = String(so);
      pair.closer(so);
      note(so + 2, { volume: 0.2 });
    }, 400 + i * step);
  });
  later(() => {
    heading.textContent = title;
    words.className = '';
    record.className = '';
    pair.done(n);
    $('aloud').textContent = `${n} of 10 the same. ${title}. ${line}`;
    chord(n >= 6 || n === 0 ? 6 : 1);
    if (n >= 6 || n === 0) confetti(40 + n * 8, n >= 6 ? '💛' : them.pic);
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
