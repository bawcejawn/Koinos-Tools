// Gem Minute, full screen. The rules are in tools/gem-minute/src/gem-minute.js; the frame, sounds and dare link in
// assets/dare.js. No wallet, nothing read from or sent to anywhere; every word is shown as text.
import { best, boardOfDay, boom, buzz, calm, cheer, dareLink, fit, keepBest, loop, newBoard, note, readDare, readScoreDare, rng, sounds, squares, stage, verdict } from '../../assets/dare.js';
import * as E from '../../lib/tools/gem-minute/src/gem-minute.js';
import { colour, drawGem, sprites } from './gems.js';

const GAME = 'gem-minute';
const INK = '#2a1533';
const HOT = '#c9302a';
// Every board has a table of its own: [table, rim]. It changes the look, never the rules.
const TABLES = [['#ffc21f', '#e08c00'], ['#5fd6c3', '#1f9a88'], ['#ff9f7d', '#d8623c'], ['#b9a8ff', '#7d66dd'], ['#8fd0ff', '#3f93d1']];
const $ = (id) => document.getElementById(id);
const canvas = $('board');
const c = canvas.getContext('2d');
const frame = stage();
const { view, at } = fit(canvas, E.W, E.H);

let board, dare, g, started, art;
let drawnAt = 0; // the size the gem pictures were made for
let handX = E.W / 2, shownX = handX, handAge = 0;
let bits = [], words = [], rings = [], pops = new Map(), shake = 0, flash = 0, heat = 0;
let shown = 0, second = 0, ending = null, clock = 0;
let table = TABLES[0], slow = 0, pull = 0, lead = 0, leadSaid = 0;

const show = (n) => Math.round(n).toLocaleString('en-US');

function start(name, friend = null) {
  board = name; dare = friend; g = E.newGame(board, rng);
  asked = false; started = false; ending = null; shown = 0; second = 60; handX = E.W / 2; handAge = 0;
  bits = []; words = []; rings = []; pops = new Map(); shake = 0; flash = 0; heat = 0;
  slow = 0; pull = 0; lead = 0; leadSaid = 0;
  table = TABLES[Math.floor(rng(`gem-minute:${board}:table`)() * TABLES.length)];
  document.body.style.setProperty('--field', table[0]);
  document.body.classList.remove('is-hot');
  frame.close();
  if (dare) frame.say(`Beat ${show(dare.score)}`, dare.pace ? 'Same gems. Race their score live. Slide, then let go' : 'You get the same gems. Slide, then let go');
  else frame.say('Gem Minute', 'Join gems that match. Slide, then let go');
  canvas.focus({ preventScroll: true });
}

// ---------- hands ----------
let held = false;
let asked = false; // let go a moment too soon: the gem drops as soon as it can
function letGo() {
  if (ending || g.done) return;
  if (!E.drop(g, handX)) { asked = true; return; }
  asked = false;
  if (!started) { started = true; frame.hush(); }
  handAge = 0;
  note(0, { volume: .07, seconds: .08, type: 'sine' });
}
canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); held = true; try { canvas.setPointerCapture(e.pointerId); } catch { /* already gone */ } handX = at(e).x; });
canvas.addEventListener('pointermove', (e) => { if (held || e.pointerType === 'mouse') handX = at(e).x; });
canvas.addEventListener('pointerup', (e) => { if (!held) return; held = false; handX = at(e).x; letGo(); });
canvas.addEventListener('pointercancel', () => { held = false; });
const keys = new Set();
addEventListener('keydown', (e) => {
  if (!$('dare-over').hidden || e.target.closest?.('button')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); keys.add(e.key); }
  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); letGo(); }
});
addEventListener('keyup', (e) => keys.delete(e.key));
addEventListener('blur', () => { keys.clear(); held = false; });

// ---------- what happens ----------
function burst(x, y, col, n, speed) {
  for (let i = 0; i < (calm() ? n / 4 : n); i += 1) {
    const a = Math.random() * 6.283, s = speed * (.35 + Math.random());
    bits.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1, life: 1, col, size: 3 + Math.random() * 5, turn: Math.random() * 6 });
  }
}
function confetti(n) { if (!calm()) for (let i = 0; i < n; i += 1) bits.push({ x: Math.random() * E.W, y: -20 - Math.random() * 120, vx: Math.random() * 2 - 1, vy: 2 + Math.random() * 3, life: 1.8, col: colour(i % 8), size: 6 + Math.random() * 5, turn: Math.random() * 6 }); }
const say = (text, x, y, big, col = '#fff') => { words = words.filter((w) => w.y > y + 30 || w.y < y - 45 || w.x !== x); words.push({ text, x, y, big, col, life: 1 }); };

/** The beat under the game: a soft drum, faster at the end, and a climbing run while the magnet is on. */
function beat() {
  if (E.pulling(g) && g.tick % 6 === 0) note(6 + (g.tick / 6) % 10, { volume: .05, seconds: .1, type: 'square' });
  const every = E.rushing(g) ? 15 : 30;
  if (g.tick % every === 0) drum(110, .16, .13);
  else if (g.tick % 15 === 0) drum(1900, .012, .04, 'square');
  // The bass walks up a step every fifteen seconds.
  if (g.tick % 60 === 30) { const n = [0, 3, 4, 2][(g.tick - 30) / 60 % 4]; drum(65.4 * [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3][n] * (1 + Math.floor(g.tick / 900) / 8), .1, .3, 'triangle', 1); }
}
function drum(hz, volume, seconds, type = 'sine', end = .4) {
  const s = sounds();
  if (!s) return;
  const t = s.audio.currentTime, osc = s.audio.createOscillator(), vol = s.audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(hz, t); osc.frequency.exponentialRampToValueAtTime(hz * end, t + seconds);
  vol.gain.setValueAtTime(volume, t); vol.gain.exponentialRampToValueAtTime(.001, t + seconds);
  osc.connect(vol).connect(s.out); osc.start(t); osc.stop(t + seconds);
}

function happened(ev) {
  if (ev.type === 'magnet') {
    say('Magnet!', E.W / 2, 290, 62, '#ffd84a'); flash = .6; shake = 10; boom(.35); buzz(40);
    [2, 4, 6, 8, 10].forEach((n, i) => note(n, { late: i * .05, volume: .13 }));
  } else if (ev.type === 'join' || ev.type === 'burst') {
    const top = ev.type === 'burst';
    const up = ev.kind + (ev.chain - 1) * 2;
    note(up, { volume: .17, seconds: .28 + ev.kind * .04 });
    note(up + 2, { volume: .1, seconds: .3, late: .06 });
    if (ev.chain > 1) note(up + 4, { volume: .1, seconds: .35, late: .12 });
    if (ev.kind >= 4 || top) boom(.12 + ev.kind * .035);
    pops.set(g.id, 0);
    rings.push({ x: ev.x, y: ev.y, r: E.GEMS[ev.kind].r, col: colour(ev.kind), life: 1 });
    burst(ev.x, ev.y, colour(ev.kind), top ? 90 : 8 + ev.kind * 5, top ? 9 : 2.5 + ev.kind * .7);
    shake = Math.min(16, shake + (top ? 16 : ev.kind * 1.1 + ev.chain));
    flash = Math.max(flash, top ? 1 : ev.kind >= 5 ? .5 : 0);
    say(`+${show(ev.points)}`, ev.x, ev.y, 18 + ev.kind * 2.5 + ev.chain * 2);
    if (ev.chain > 1) say(`Chain ×${ev.chain}`, E.W / 2, 170, 34 + Math.min(6, ev.chain) * 5, '#ffd84a');
    if (ev.kind >= 6 && !calm()) slow = 26; // a moment to enjoy it
    if (top) { say('Diamond burst!', E.W / 2, 230, 44); confetti(80); } else if (ev.kind === 7) { say('Diamond!', E.W / 2, 230, 50); confetti(60); }
    if (ev.kind > 3) buzz(12 + ev.kind * 3);
  } else if (ev.type === 'spill') {
    for (const o of ev.gems) burst(o.x, o.y, colour(o.kind), 8, 5);
    shake = 18; boom(.4); buzz(60); note(0, { volume: .15, seconds: .5, type: 'sawtooth' });
    say('Too full!', E.W / 2, 200, 46);
    if (ev.cost) say(`−${show(ev.cost)}`, E.W / 2, 245, 30, '#ff9d8f');
  } else if (ev.type === 'end') {
    // Every gem left pays once more, small to large, with a rising run of notes.
    const left = [...g.gems].sort((a, b) => a.kind - b.kind);
    ending = { left, wait: 34, gap: Math.max(2, Math.min(8, 90 / (left.length || 1))), n: 0, total: g.score - g.bonus };
    say('Time!', E.W / 2, 220, 64);
    note(7, { seconds: .5 }); note(9, { seconds: .6, late: .1 });
  }
}

/** Says it when you pass your friend, or they pass you: at the same moment of the game when the link holds their pace. */
function race() {
  if (!dare) return;
  const now = Math.sign(g.score - (dare.pace ? E.friendAt(dare.pace, g.tick) : dare.score));
  if (now === lead || !now) return;
  lead = now;
  if ((!dare.pace && now < 0) || g.tick < 3 * E.TICKS || (leadSaid && g.tick - leadSaid < 4 * E.TICKS)) return;
  leadSaid = g.tick;
  if (now > 0) { say('You take the lead!', E.W / 2, 140, 32, '#ffd84a'); confetti(50); cheer(); } else say('They passed you!', E.W / 2, 140, 28, '#ff9d8f');
}

function tick() {
  clock += 1; handAge += 1;
  for (const k of keys) handX += k === 'ArrowLeft' ? -6 : 6;
  handX = Math.min(E.W, Math.max(0, handX));
  shownX += (E.aim(g.hand, handX) - shownX) * (held ? .6 : .35);
  if (asked && E.canDrop(g)) letGo();
  slow = Math.max(0, slow - 1); pull += ((E.pulling(g) ? 1 : 0) - pull) * .15;
  if (started && !g.done && slow % 2 === 0) {
    E.step(g).forEach(happened);
    if (!g.done) beat();
    const left = Math.ceil((E.LENGTH - g.tick) / E.TICKS);
    if (left !== second) {
      second = left;
      if (left === 10) { document.body.classList.add('is-hot'); say('Double points!', E.W / 2, 180, 42, '#ffd84a'); [4, 6, 8].forEach((n, i) => note(n, { late: i * .08, volume: .14 })); shake = 8; }
      if (left <= 10 && left > 0) note(left <= 3 ? 7 : 5, { volume: .06, seconds: .06, type: 'square' });
    }
    race();
  } else if (ending && !slow) {
    ending.wait -= 1;
    if (ending.wait <= 0 && ending.left.length) {
      const o = ending.left.shift();
      const worth = o.kind === E.STAR ? 0 : E.GEMS[o.kind].points;
      g.gems = g.gems.filter((x) => x !== o);
      ending.total += worth; ending.wait = ending.gap; ending.n += 1;
      burst(o.x, o.y, colour(o.kind), 10 + Math.max(0, o.kind) * 5, 4);
      if (worth) say(`+${worth}`, o.x, o.y, 20 + o.kind * 2);
      note(Math.min(16, ending.n), { volume: .13 }); shake = Math.min(12, shake + 2);
      if (!ending.left.length) ending.wait = 40;
    } else if (ending.wait <= 0) finish();
  }
  const target = ending ? ending.total : g.score;
  shown += (target - shown) * .2;
  if (Math.abs(target - shown) < 1) shown = target;
  heat += ((E.rushing(g) && started ? 1 : 0) - heat) * .08;
  shake *= .86; flash *= .88;
  for (const b of bits) { b.x += b.vx; b.y += b.vy; b.vx *= .97; b.vy = b.vy * .97 + .13; b.turn += .15; b.life -= .022; }
  bits = bits.filter((b) => b.life > 0).slice(-500);
  for (const w of words) { w.life -= .018; w.y -= .7; }
  words = words.filter((w) => w.life > 0).slice(-14);
  for (const r of rings) r.life -= .05;
  rings = rings.filter((r) => r.life > 0);
  for (const [id, age] of pops) if (age > 16) pops.delete(id); else pops.set(id, age + 1);
}

// ---------- drawing ----------
const picture = (kind, x, y, turn = 0, scale = 1) => {
  const a = art.get(kind), q = a.half * scale;
  c.save(); c.translate(x, y); c.rotate(turn); c.drawImage(a.cv, -q, -q, q * 2, q * 2); c.restore();
};
const blend = (a, b, t) => `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)).join(' ')})`;
/** A box with round corners, or a plain one in browsers without them. */
const round = (...at) => { c.beginPath(); if (c.roundRect) c.roundRect(...at); else c.rect(...at.slice(0, 4)); };
const sparkle = (x, y, r) => { c.fillStyle = '#fff'; c.beginPath(); for (let i = 0; i < 8; i += 1) { const a = i * Math.PI / 4, q = i % 2 ? r * .22 : r; c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } c.fill(); };
const box = (x, y, w, h, r, col) => { c.fillStyle = col; round(x, y, w, h, r); c.fill(); };

function draw() {
  const { ratio: dpr, k, width: w, height: h } = view;
  if (drawnAt !== k * dpr) { drawnAt = k * dpr; art = sprites(drawnAt); }
  const j = calm() ? 0 : shake;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = blend(table[0], HOT, heat); c.fillRect(0, 0, w, h);
  c.setTransform(dpr * k, 0, 0, dpr * k, dpr * (view.x + (Math.random() - .5) * j), dpr * (view.y + (Math.random() - .5) * j));
  // The tray, and the time left as its rim.
  box(-8, -8, E.W + 16, E.H + 16, 26, blend(table[1], '#8a130b', heat));
  box(-3, -3, E.W + 6, E.H + 6, 21, INK);
  c.save(); round(-3, -3, E.W + 6, E.H + 6, 21); c.clip();
  if (started && !g.done) { const part = 1 - g.tick / E.LENGTH; c.fillStyle = '#3d2349'; c.fillRect(-3, E.H + 3 - (E.H + 6) * part, E.W + 6, (E.H + 6) * part); }
  if (heat > .5 && !g.done) { c.fillStyle = '#ffffff24'; c.font = '700 260px Rubik, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(second, E.W / 2, E.H / 2 + 30); }
  if (pull > .02) { c.fillStyle = `rgb(140 70 255 / ${pull * .3})`; c.fillRect(-3, -3, E.W + 6, E.H + 6); }
  // The rush meter runs along the top of the tray; while the magnet is on it runs out again.
  const full = E.pulling(g) ? (g.pullEnds - g.tick) / E.PULL : Math.min(1, g.meter / g.need);
  box(14, 9, E.W - 28, 9, 5, '#ffffff24');
  if (full > .02) box(14, 9, Math.max(9, (E.W - 28) * full), 9, 5, E.pulling(g) && clock % 10 < 5 ? '#fff' : '#ffd84a');
  const danger = g.gems.some((o) => o.high > 8);
  c.strokeStyle = danger && clock % 16 < 8 ? '#ff6a55' : '#ffffff30'; c.lineWidth = danger ? 4 : 2; c.setLineDash([9, 9]);
  c.beginPath(); c.moveTo(6, E.LINE); c.lineTo(E.W - 6, E.LINE); c.stroke(); c.setLineDash([]);

  for (const o of g.gems) {
    const age = pops.get(o.id);
    const grow = age === undefined || calm() ? 1 : 1 + Math.sin(age / 16 * Math.PI) * .22 * (1 - age / 20) - Math.max(0, .35 - age * .09);
    picture(o.kind, o.x, o.y + (o.high > 8 && !calm() ? Math.sin(clock) * 1.5 : 0), o.turn, grow);
  }
  for (const o of g.gems) {
    // Big gems catch the light now and then.
    const glint = (clock + o.id * 37) % 170;
    if (o.kind >= 3 && glint < 20 && !calm()) sparkle(o.x - o.r * .35, o.y - o.r * .4, o.r * .32 * Math.sin(glint / 20 * Math.PI));
  }
  if (!g.done) {
    const ready = E.canDrop(g);
    const come = Math.min(1, handAge / 12);
    if (ready) { c.strokeStyle = '#ffffff38'; c.lineWidth = 2; c.setLineDash([3, 9]); c.beginPath(); c.moveTo(shownX, E.HANG + E.radius(g.hand) + 4); c.lineTo(shownX, E.H); c.stroke(); c.setLineDash([]); }
    c.globalAlpha = ready ? 1 : .45;
    picture(g.hand, shownX, E.HANG + (started || calm() ? 0 : Math.sin(clock * .08) * 5), g.hand === E.STAR ? clock * .05 : 0, .4 + .6 * come);
    c.globalAlpha = 1;
  }
  for (const r of rings) { c.globalAlpha = r.life; c.strokeStyle = r.col; c.lineWidth = 9 * r.life; c.beginPath(); c.arc(r.x, r.y, r.r + (1 - r.life) * 60, 0, 7); c.stroke(); }
  for (const b of bits) { c.globalAlpha = Math.min(1, b.life); c.fillStyle = b.col; c.save(); c.translate(b.x, b.y); c.rotate(b.turn); c.beginPath(); c.moveTo(0, -b.size); c.lineTo(b.size * .7, 0); c.lineTo(0, b.size); c.lineTo(-b.size * .7, 0); c.fill(); c.restore(); }
  c.globalAlpha = 1;
  if (flash > .02 && !calm()) { c.globalAlpha = flash * .5; c.fillStyle = '#fff'; c.fillRect(-3, -3, E.W + 6, E.H + 6); c.globalAlpha = 1; }
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  for (const t of words) {
    const grow = calm() ? 1 : Math.min(1, (1 - t.life) * 9) * (1 + Math.max(0, t.life - .8));
    c.globalAlpha = Math.min(1, t.life * 2.5); c.font = `700 ${t.big * grow}px Rubik, sans-serif`;
    const half = c.measureText(t.text).width / 2 + 8, x = Math.min(E.W - half, Math.max(half, t.x));
    c.strokeStyle = INK; c.lineWidth = 7; c.strokeText(t.text, x, t.y); c.fillStyle = t.col; c.fillText(t.text, x, t.y);
  }
  c.globalAlpha = 1; c.restore();
  // Above the tray: the seconds left, and the next gem beside them.
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const middle = w / 2, top = Math.max(31, view.y - 34);
  c.fillStyle = heat > .5 ? '#fff' : INK; c.font = `700 ${second <= 10 && !calm() ? 40 + (E.TICKS - g.tick % E.TICKS) / 10 : 40}px Rubik, sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(g.done ? '0' : String(second), middle, top);
  if (!g.done) {
    c.font = '600 14px Rubik, sans-serif'; c.textAlign = 'right'; if (w >= 350) c.fillText('Next', middle + 74, top);
    const z = Math.min(1, 17 / E.radius(g.next)) / k;
    c.setTransform(dpr * k, 0, 0, dpr * k, 0, 0); picture(g.next, (middle + Math.min(98, w / 2 - 80)) / k, top / k, 0, z);
  }
  const mine = show(shown);
  const ahead = dare && shown - (dare.pace && !g.done ? E.friendAt(dare.pace, g.tick) : dare.score);
  frame.score(!dare ? mine : dare.pace ? `${mine}\n${Math.abs(ahead) < 5 ? 'Even' : `${show(Math.abs(ahead))} ${ahead > 0 ? 'ahead' : 'behind'}`}` : g.score > dare.score ? `${mine}\nYou lead!` : `${mine}\nBeat ${show(dare.score)}`);
}

// ---------- the end ----------

/** The biggest gem of the game, as a small picture for the card. */
function trophy() {
  const p = document.createElement('canvas');
  p.className = 'rush-trophy'; p.width = p.height = 192;
  p.setAttribute('role', 'img'); p.setAttribute('aria-label', E.GEMS[g.biggest].name);
  const q = p.getContext('2d');
  q.translate(96, 96); drawGem(q, g.biggest, 82);
  return p;
}

function finish() {
  ending = null;
  const score = g.score;
  const isBest = keepBest(GAME, score);
  const lost = dare && score < dare.score;
  const rank = E.rankOf(score);
  frame.result({
    // Every score ends in 0 or 5, so 5 more than theirs is the least that wins.
    title: lost ? `${show(dare.score - score + 5)} more to win` : dare ? verdict(score, dare).replace(/\d+/, (n) => show(Number(n))) : verdict(score, null, isBest),
    score: show(score),
    under: isBest ? undefined : `Your best is ${show(best(GAME))}`,
    picture: trophy(),
    rows: [{ label: rank.name, text: rank.next ? `${show(rank.next[0] - score)} to ${rank.next[1]}` : 'Top rank!', part: rank.next ? (score - rank.from) / (rank.next[0] - rank.from) : 1 }, { label: 'Biggest gem', text: E.GEMS[g.biggest].name }, { label: 'Longest chain', text: `×${Math.max(1, g.bestChain)}` }],
    dare: { label: dare && !lost ? 'Send it back' : undefined, text: `I made ${/^[AE]/.test(E.GEMS[g.biggest].name) ? 'an' : 'a'} ${E.GEMS[g.biggest].name} and got ${show(score)} on Gem Minute in 60 seconds.\n${squares(rank.place / 5, '💎')} ${rank.name}\nSame gems, your turn:\n`, link: dareLink(board, score, E.paceText(g)) },
    buttons: [{ label: lost ? 'Try again' : 'Same gems again', press: () => start(board, dare), main: Boolean(lost) }, { label: 'New gems', press: () => start(newBoard()) }],
  });
}

/** A dare: the board, the score to beat, and how it grew (older links have only the first two). */
function readFriend(hash) {
  const parts = readDare(hash);
  const pace = parts?.length === 3 ? E.readPace(parts[2]) : null;
  if (!pace) return readScoreDare(hash, E.MOST);
  const [name, score] = parts;
  return /^[a-z0-9]{5}$/.test(name) && /^\d{1,6}$/.test(score) ? { board: name, score: Number(score), pace } : null;
}

function open() {
  const friend = readFriend(location.hash);
  if (friend) start(friend.board, friend);
  else start(boardOfDay());
}
addEventListener('hashchange', open);
open();
loop(tick, draw);
