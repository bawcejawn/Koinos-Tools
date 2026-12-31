// Add a Beat: the game. Everything runs in this browser: the sounds are made here (synth.js) and the whole song fits in
// the link (song.js). The frame, sound button and link are the shared ones (assets/dare.js). Nothing is sent anywhere, and
// everything is shown as text (textContent), never as HTML.

import { calm as wantsCalm, dareHash, dareLink, readDare, soundOn, stage } from '../../assets/dare.js';
import { INSTRUMENTS, MOODS, STEPS, addTap, choices, emptyLayer, isFull, moodOf, newSong, nextInstrument, readSong, snap,
  songName, stepSeconds, stepStart, timing, withLayer, writeSong } from '../../lib/tools/add-a-beat/src/song.js';
import { makeBand } from '../../lib/tools/add-a-beat/src/synth.js';

const $ = (id) => document.getElementById(id);
const calm = wantsCalm();
const frame = stage();

let song; // the finished layers
let before; // the song before my newest layer, for "Redo mine"
let mine = null; // the layer being tapped now
let phase = 'ready'; // ready, play, end
let ac = null;
let band = null;
let zero = 0; // when step 0 of the song started, on the audio clock
let next = 0; // the next step to hand to the sound card
let stopAt = Infinity; // the step my turn ends on
let firstTap = null;
let skip = new Set(); // "pad:step" already heard live, so not played a second time
let due = []; // drawn when it is heard: { t, inst, pad, step } or { t, run }
let good = 0;

const random = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const mood = () => moodOf(song);
const names = (layers) => layers.map((l) => INSTRUMENTS[l.inst].name)
  .reduce((text, name, i, all) => (i === 0 ? name : `${text}${i === all.length - 1 ? ' and ' : ', '}${name}`), '');

// ---------- the clock ----------

/** The moment being heard now: the audio clock, less the time sound takes to reach the ear (long with some earphones). */
const late = () => Math.min(0.35, ac?.outputLatency || ac?.baseLatency || 0);
const heard = () => (ac ? ac.currentTime - late() : 0);
const place = (t = heard()) => (t - zero) / stepSeconds(mood());
const timeOf = (step) => zero + stepStart(mood(), step);

function wake() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older phones */ }
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    band = makeBand(ac);
    band.volume(soundOn() ? 1 : 0);
    setInterval(schedule, 25);
  }
  if (ac.state !== 'running') ac.resume().catch(() => {});
}
function rewind() {
  band.setMood(mood());
  zero = ac.currentTime + 0.12;
  next = 0; stopAt = Infinity; firstTap = null; good = 0;
  skip = new Set(); due = [];
}

function schedule() {
  if (!ac || ac.state !== 'running' || phase === 'ready') return;
  // After a long stall (the phone was busy), carry on from now instead of playing everything missed at once.
  // The step my turn ends on is never jumped over, or the turn would never end.
  if (timeOf(next) < ac.currentTime - 0.3) next = Math.min(Math.ceil(place(ac.currentTime)), next <= stopAt ? stopAt : Infinity);
  while (timeOf(next) < ac.currentTime + 0.12) { step(next, Math.max(timeOf(next), ac.currentTime)); next += 1; }
}
function step(n, t) {
  if (n === stopAt) finish(t);
  if (n === stopAt - 8) band.rise(t, timeOf(stopAt) - t);
  const s = n % STEPS;
  const layers = mine ? [...song.layers, mine] : song.layers;
  const has = (inst, pads) => layers.some((l) => l.inst === inst && l.taps.some((x) => pads.includes(x.pad)));
  band.behind(mood(), n, t, { kicks: !has(0, [0]), ticks: !has(0, [2]) && !has(4, [0]) });
  for (const l of layers) {
    for (const x of l.taps) {
      if (x.step !== s || (l === mine && skip.delete(`${x.pad}:${n}`))) continue;
      band.play(mood(), l.inst, x.pad, n, t);
      due.push({ t, inst: l.inst, pad: x.pad, mine: l === mine });
    }
  }
  if (n % 4 === 0) due.push({ t, beat: n / 4 });
}

// ---------- my turn ----------

function pads() {
  const inst = INSTRUMENTS[mine.inst];
  $('pads').replaceChildren(...inst.pads.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.setProperty('--c', inst.color);
    b.append(face(i), name);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(i, e.timeStamp); });
    b.addEventListener('click', (e) => { if (e.detail === 0) tap(i); }); // keyboard and screen readers
    return b;
  }));
}
function face(i) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 38'); svg.setAttribute('class', 'face'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); svg.append(n); };
  const wide = [13, 15, 12, 17][i];
  for (const x of [32 - wide, 32 + wide]) {
    add('circle', { cx: x, cy: 12, r: [8, 7, 9, 6][i], fill: '#fff' });
    add('circle', { cx: x + [0, 2, 0, -2][i], cy: 13, r: 3.6, fill: '#2a1030' });
  }
  add('ellipse', { class: 'mouth', cx: 32, cy: 27, rx: [7, 5, 9, 4][i], ry: 2.6, fill: '#2a1030' });
  return svg;
}

function play(inst = nextInstrument(song)) {
  // On a full song my layer takes the place of the one with the same instrument, so that one goes quiet now.
  before = song;
  song = { ...song, layers: song.layers.filter((l) => l.inst !== inst) };
  mine = emptyLayer(inst);
  show('play');
  pads();
  $('pads').classList.add('invite');
  $('swap').hidden = choices(before).length < 2;
  $('done').disabled = true;
  $('turn').textContent = `Your turn: ${INSTRUMENTS[inst].name}. Tap along!`;
  firstTap = null; stopAt = Infinity;
  good = 0;
  skip.clear();
}

function tap(pad, stamp) {
  if (phase !== 'play' || !mine) return;
  wake();
  if (ac.state !== 'running') return;
  const wait = stamp ? Math.min(0.1, Math.max(0, (performance.now() - stamp) / 1000)) : 0;
  const at = Math.max(0, place(heard() - wait));
  const n = snap(at);
  if (n >= stopAt) return;
  const again = mine.taps.some((x) => x.pad === pad && x.step === n % STEPS);
  mine = addTap(mine, n, pad);
  if (n >= next) skip.add(`${pad}:${n}`);
  band.play(mood(), mine.inst, pad, n, ac.currentTime, again && n < next ? 0.45 : 1);
  hit(mine.inst, pad, true);
  try { navigator.vibrate?.(12); } catch { /* not on this phone */ }
  good = timing(at) === 2 ? good + 1 : 0;
  if (good && good % 4 === 0) cheer(['On the beat!', 'So good!', 'Keep going!', 'You got it!', 'On fire!'][(good / 4 - 1) % 5]);
  if (firstTap === null) {
    firstTap = n;
    stopAt = Math.ceil((n + 96) / 64) * 64; // 3 to 5 times round, ending where the chords begin again
    $('pads').classList.remove('invite');
    $('turn').textContent = 'It’s in the song! Keep adding';
    $('done').disabled = false;
  }
}

/** The song lands with my layer in it. Called a moment early by the scheduler, so the page changes when it is heard. */
function finish(t) {
  song = withLayer(song, mine);
  const { inst } = mine;
  mine = null;
  band.crash(t);
  due.push({ t, run: () => { landed(inst); } });
}

function landed(inst) {
  show('end');
  const { name } = INSTRUMENTS[inst];
  const code = writeSong(song);
  const full = isFull(song);
  history.replaceState(null, '', `#${dareHash(code)}`); // a reload keeps the song
  cheer('Listen to that!');
  burst(90);
  const again = { label: 'Redo mine', press: () => { wake(); song = before; play(inst); } };
  const fresh = { label: 'New song', press: newOne };
  const more = { label: full ? '' : `Add ${INSTRUMENTS[nextInstrument(song)].name}`, press: () => { wake(); play(); } };
  frame.result({
    title: `“${songName(song)}”`,
    under: full ? 'All six parts are in. The song is finished!' : `Your ${name} ${isAre(name)} in. ${6 - song.layers.length} more to go.`,
    dare: {
      label: 'Send it to a friend',
      text: full ? `“${songName(song)}” is finished, and I did the ${name}. Listen, then make it yours:`
        : `I put the ${name} on “${songName(song)}”. Your turn, add the next beat:`,
      link: dareLink(code),
      sent: 'Sent? Your friend adds the next beat.',
    },
    buttons: full ? [again, fresh] : [more, again, fresh],
  });
}
const isAre = (name) => (name === 'Bass' ? 'is' : 'are');

function show(p) {
  phase = p;
  document.body.dataset.phase = p;
  document.body.dataset.mood = mood().id;
  $('start').hidden = p !== 'ready'; $('play').hidden = p !== 'play';
  if (p !== 'end') frame.close();
  frame.score(p === 'end' ? '' : songName(song));
  deep = getComputedStyle(document.body).getPropertyValue('--deep');
  size();
}
function cheer(text) {
  $('cheer').textContent = text;
  $('cheer').classList.remove('go');
  void $('cheer').offsetWidth;
  $('cheer').classList.add('go');
  if (calm) setTimeout(() => $('cheer').classList.remove('go'), 900);
}

// ---------- buttons ----------

$('go').onclick = () => {
  try { wake(); } catch { $('lead').textContent = 'This browser cannot make sound. Try another one.'; return; }
  rewind(); play();
};
$('swap').onclick = () => {
  if (!mine) return; // the turn has just ended
  const inst = mine.inst;
  const list = choices(before);
  const to = list[(list.indexOf(inst) + 1) % list.length];
  song = before;
  play(to);
};
$('clear').onclick = () => { if (!mine) return; const { inst } = mine; song = before; play(inst); };
$('done').onclick = () => { if (firstTap !== null) stopAt = Math.min(stopAt, Math.ceil((next + 9) / 32) * 32); $('done').disabled = true; };
function newOne() {
  wake();
  song = newSong(song.mood + 1, random(1024));
  history.replaceState(null, '', location.pathname + location.search);
  rewind(); play();
}
// The shared button has already kept the choice. The song goes on in silence, because its clock runs the game.
$('dare-mute').addEventListener('click', () => band?.volume(soundOn() ? 1 : 0));
addEventListener('keydown', (e) => {
  const i = '1234'.indexOf(e.key);
  if (i >= 0 && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) tap(i, e.timeStamp);
});
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) ac.suspend().catch(() => {}); else ac.resume().catch(() => {});
});
for (const type of ['pointerdown', 'pointerup']) addEventListener(type, () => { if (ac && !document.hidden && ac.state !== 'running') ac.resume().catch(() => {}); });

// ---------- the record ----------

const cv = $('disc');
const g = cv.getContext('2d');
let view = { x: 0, y: 0, r: 100, w: 0, h: 0, d: 1 };
let bits = [];
const glow = INSTRUMENTS.map(() => 0);
let mouth = 0;
let hop = 0;
let deep = '#2a1252';

function size() {
  const d = Math.min(devicePixelRatio || 1, 2);
  const w = innerWidth; const h = innerHeight;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const beside = w >= h;
  const top = 56;
  const box = beside ? { x: 0, w: w / 2, h: h - top - 16 } : { x: 0, w, h: h * 0.5 - top - 12 };
  view = { d, w, h, x: box.x + box.w / 2, y: top + box.h / 2, r: Math.max(40, Math.min(box.w - 24, box.h) / 2) };
}
addEventListener('resize', size);

function hit(inst, pad, own) {
  glow[inst] = 1; mouth = 1;
  if (!own && !(mine && mine.inst === inst)) return;
  const b = $('pads').children[pad];
  if (b) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); }
  if (own) spark(view.x, view.y - ringAt(song.layers.length), INSTRUMENTS[inst].color, 12);
}
function spark(x, y, color, n) {
  if (calm) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283; const s = 1.5 + Math.random() * 5;
    bits.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1, l: 1, c: color, z: 3 + Math.random() * 5 });
  }
}
function burst(n) {
  if (calm) return;
  for (let i = 0; i < n; i++) spark(Math.random() * view.w, view.y * (0.3 + Math.random()), INSTRUMENTS[i % 6].color, 1);
}
const ringAt = (i) => view.r * (0.47 + i * 0.095);
const disc = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); };

function draw() {
  const { d, w, h, x, y, r } = view;
  const now = heard();
  const at = phase === 'ready' ? performance.now() / 400 : place(now);
  due = due.filter((e) => {
    if (e.t > now) return true;
    if (e.run) e.run(); else if (e.beat !== undefined) onBeat(e.beat); else hit(e.inst, e.pad, false);
    return false;
  });
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  const R = r * (1 + hop * 0.03);
  disc(x, y + r * 0.05, R, '#0003');
  disc(x, y, R, deep);
  const layers = mine ? [...song.layers, mine] : song.layers;
  const turn = -(at / STEPS) * 6.2832 - 1.5708; // the needle is at the top and the record turns under it
  layers.forEach((l, i) => {
    const q = ringAt(i); const { color } = INSTRUMENTS[l.inst];
    g.strokeStyle = color; g.globalAlpha = 0.22 + glow[l.inst] * 0.4; g.lineWidth = 2 + glow[l.inst] * 3;
    g.beginPath(); g.arc(x, y, q, 0, 6.2832); g.stroke(); g.globalAlpha = 1;
    for (const t of l.taps) {
      const a = turn + (t.step / STEPS) * 6.2832;
      const away = Math.abs(((((t.step - at) % STEPS) + STEPS * 1.5) % STEPS) - STEPS / 2);
      const near = Math.max(0, 1 - away / 1.6);
      const z = r * (0.032 + near * 0.03) * (l === mine ? 1.15 : 1);
      const off = q + (t.pad - 1.5) * r * 0.012;
      disc(x + Math.cos(a) * off, y + Math.sin(a) * off, z, near > 0.4 ? '#fff' : color);
    }
  });
  // the needle
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x - 2.5, y - R - 6, 5, R * 0.62 + 6, 3); g.fill();
  // the label in the middle, with a face that sings
  const f = r * 0.35 * (1 + hop * 0.08);
  disc(x, y, f, '#fff4dc');
  const blink = Math.floor(performance.now() / 140) % 24 === 0 && !calm;
  for (const s of [-1, 1]) {
    if (blink) { g.fillStyle = '#2a1252'; g.fillRect(x + s * f * 0.38 - f * 0.13, y - f * 0.18, f * 0.26, 3); } else {
      disc(x + s * f * 0.38, y - f * 0.18, f * 0.17, '#2a1252'); disc(x + s * f * 0.38 + f * 0.05, y - f * 0.24, f * 0.055, '#fff');
    }
    disc(x + s * f * 0.66, y + f * 0.16, f * 0.11, '#ff9d8a');
  }
  if (mouth < 0.12) {
    g.strokeStyle = '#2a1252'; g.lineWidth = f * 0.07; g.lineCap = 'round'; g.beginPath(); g.arc(x, y + f * 0.12, f * 0.27, 0.5, 2.64); g.stroke();
  } else { g.fillStyle = '#2a1252'; g.beginPath(); g.ellipse(x, y + f * 0.34, f * 0.2, f * (0.05 + mouth * 0.2), 0, 0, 6.2832); g.fill(); }
  for (const b of bits) {
    b.x += b.vx; b.y += b.vy; b.vy += 0.14; b.vx *= 0.98; b.l -= 0.02;
    g.globalAlpha = Math.max(0, b.l); g.fillStyle = b.c; g.fillRect(b.x, b.y, b.z, b.z);
  }
  g.globalAlpha = 1;
  bits = bits.filter((b) => b.l > 0);
  for (let i = 0; i < glow.length; i++) glow[i] *= 0.88;
  mouth *= 0.84; hop *= 0.86;
  if (phase === 'play') $('bar').style.width = firstTap === null ? '0%' : `${Math.min(100, Math.max(0, ((at - firstTap) / (stopAt - firstTap)) * 100))}%`;
  requestAnimationFrame(draw);
}
function onBeat(n) {
  if (!calm) hop = 1;
  if (!$('pads').classList.contains('invite')) return;
  const b = $('pads').children[[0, 1, 0, 2][n % 4]];
  if (b) { b.classList.remove('beat'); void b.offsetWidth; b.classList.add('beat'); }
}

// ---------- open ----------

function open() {
  const got = readSong(readDare(location.hash)?.[0]);
  song = got ?? newSong(random(MOODS.length), random(1024));
  before = song; mine = null;
  if (ac) { due = []; band.setMood(mood()); }
  show('ready');
  if (!got || !got.layers.length) return;
  const turn = INSTRUMENTS[nextInstrument(song)].name;
  $('title').textContent = 'Your turn!';
  $('lead').textContent = isFull(song) ? `This song is full. Hear it, then play your own ${turn}.`
    : `${names(song.layers)} ${song.layers.length > 1 ? 'are' : isAre(INSTRUMENTS[song.layers[0].inst].name)} in. Hear it, then add the ${turn}.`;
  $('go').textContent = 'Play it';
}
addEventListener('hashchange', open);
open();
requestAnimationFrame(draw);
