// Add a Beat: the game. Everything runs in this browser: the sounds are made here (synth.js) and the whole song fits in
// the link (song.js). The frame, sound button and link are the shared ones (assets/dare.js). Nothing is sent anywhere, and
// everything is shown as text (textContent), never as HTML.

import { buzz, calm as wantsCalm, dareHash, dareLink, readDare, soundOn, stage } from '../../assets/dare.js';
import { INSTRUMENTS, MOODS, STEPS, addTap, choices, cleanName, emptyLayer, guideOf, isFull, learn, madeBy, moodOf, newSong, nextInstrument, readSong, roomFor, showName, snap,
  songName, stepSeconds, stepStart, timing, videoSteps, withLayer, writeSong } from '../../lib/tools/add-a-beat/src/song.js';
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
let good = 0; // taps in a row that were on the beat
let top = 0; // the longest such row this turn
let by = storedName(); // how this person signs their part, or nothing
let undo = []; // my part as it was before each tap
let last = -9; // where the newest tap fell, in steps
let preview = false; // a song from the list plays while the page waits for Start
let feel = { delay: storedDelay() }; // how late this phone's sound (or this person) is, in seconds: learned from the taps
let fever = false;
const held = new Map(); // pad -> the step from which holding it rolls
let take = null; // the video being made
let parade = null; // the parts coming in one after another, from step `from`: a finished song, or a video
const off = new Set(); // Mix it: instruments switched off
let stutter = null; // the step whose sound repeats while Stutter is held
let dropAt = Infinity; // the step the drop lands on
let hot = 0; // the party goes on until this step
const PART = 8; // steps before the next part comes in
const FEVER = 8;

const random = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const mood = () => moodOf(song);
const names = (layers) => layers.map((l) => INSTRUMENTS[l.inst].name)
  .reduce((text, name, i, all) => (i === 0 ? name : `${text}${i === all.length - 1 ? ' and ' : ', '}${name}`), '');

function storedName() { try { return cleanName(localStorage.getItem('koinos-tools.add-a-beat.name') ?? ''); } catch { return ''; } }
function storedDelay() {
  try { const d = Number(localStorage.getItem('koinos-tools.add-a-beat.delay')); return d >= -0.06 && d <= 0.17 ? d : 0; } catch { return 0; }
}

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
  next = 0; stopAt = Infinity; firstTap = null; calmDown();
  dropAt = Infinity; hot = 0; stutter = stutter === null ? null : 0;
  skip = new Set(); due = [];
}

function schedule() {
  if (!ac || ac.state !== 'running' || (phase === 'ready' && !preview)) return;
  // After a long stall (the phone was busy), carry on from now instead of playing everything missed at once.
  // The step my turn ends on is never jumped over, or the turn would never end.
  if (timeOf(next) < ac.currentTime - 0.3) next = Math.min(Math.ceil(place(ac.currentTime)), next <= stopAt ? stopAt : Infinity);
  while (timeOf(next) < ac.currentTime + 0.12) { step(next, Math.max(timeOf(next), ac.currentTime)); next += 1; }
}
function step(n, t) {
  if (n === stopAt) finish(t);
  if (n === stopAt - 8) band.rise(t, timeOf(stopAt) - t);
  if (parade && n >= parade.from + 64) endParade(t);
  if (parade?.done && (n - parade.from) % PART === 0) {
    const l = song.layers[(n - parade.from) / PART];
    due.push({ t, run: () => cheer(l ? `${INSTRUMENTS[l.inst].name}!` : 'All together!') });
  }
  if (n === dropAt - 8) band.rise(t, timeOf(dropAt) - t);
  if (n >= dropAt) {
    dropAt = Infinity; hot = n + 64;
    off.clear(); band.crash(t);
    due.push({ t, run: () => { cheer('Drop!'); burst(120); switches(); } });
  }
  if ((phase === 'end' && !mine && !parade) || (fever && mine) || (phase === 'jam' && n < hot)) band.party(mood(), n, t);
  if (mine && n % 2 === 0 && n < stopAt) roll(n);
  const m = stutter === null || n < stutter ? n : stutter + ((n - stutter) % 2); // Stutter: the same half beat again and again
  const s = m % STEPS;
  const layers = playing(n);
  const all = phase === 'jam' ? song.layers : layers; // a part switched off stays off: the soft band does not fill in for it
  // The soft band steps back as the players take over its work: not at their first tap, or the song would fall apart.
  const taps = (inst, pad) => all.find((l) => l.inst === inst)?.taps.filter((x) => x.pad === pad) ?? [];
  const free = (inst, pad, most) => { const list = taps(inst, pad); return list.length < most && !list.some((x) => x.step === s); };
  band.behind(mood(), m, t, {
    chord: m === n,
    kicks: free(0, 0, 3), snaps: free(0, 1, 2) && free(4, 1, 2), ticks: free(0, 2, 3) && free(4, 0, 3),
    low: !all.some((l) => l.inst === 1 && (l !== mine || l.taps.length > 2)),
    tune: all.some((l) => l.inst === 3) ? 0.5 : 1,
  });
  for (const l of layers) {
    for (const x of l.taps) {
      if (x.step !== s || (l === mine && skip.delete(`${x.pad}:${n}`))) continue;
      band.play(mood(), l.inst, x.pad, m, t);
      due.push({ t, inst: l.inst, pad: x.pad, mine: l === mine });
    }
  }
  if (n % 4 === 0) due.push({ t, beat: n / 4 });
}

/** The parts heard at this step. */
function playing(at) {
  if (mine) return [...song.layers, mine];
  if (off.size) return song.layers.filter((l) => !off.has(l.inst));
  return parade ? song.layers.slice(0, Math.max(1, Math.floor((at - parade.from) / PART) + 1)) : song.layers;
}
function endParade(t) {
  const { done } = parade;
  parade = null;
  band.crash(t);
  if (done) due.push({ t, run: done });
}

/** A pad held down plays every other step until it is let go. */
function roll(n) {
  for (const [pad, from] of held) {
    if (n < from) continue;
    mine = addTap(mine, n, pad);
    skip.delete(`${pad}:${n}`);
  }
}

// ---------- my turn ----------

function pads() {
  const inst = INSTRUMENTS[mine.inst];
  $('pads').replaceChildren(...inst.pads.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.setProperty('--c', inst.color);
    const label = document.createElement('span');
    label.textContent = name;
    b.append(face(i), label);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(i, e.timeStamp); hold(i); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) b.addEventListener(type, () => held.delete(i));
    b.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press is a roll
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
  // On a full song my layer takes the place of an older one, so that one goes quiet now.
  before = song;
  song = roomFor(song, inst);
  mine = emptyLayer(inst);
  undo = []; last = -9; top = 0; preview = false;
  stopTake();
  show('play');
  pads();
  $('pads').classList.add('invite');
  $('swap').hidden = choices(before).length < 2;
  $('done').disabled = true; $('undo').disabled = true;
  $('turn').textContent = `Your turn: ${INSTRUMENTS[inst].name}. Tap along!`;
  firstTap = null; stopAt = Infinity;
  calmDown();
  skip.clear();
}

function tap(pad, stamp) {
  if (phase !== 'play' || !mine) return;
  wake();
  if (ac.state !== 'running') return;
  const wait = stamp ? Math.min(0.1, Math.max(0, (performance.now() - stamp) / 1000)) : 0;
  const felt = heard() - wait;
  const raw = place(felt);
  const quick = raw - last < 1.6; // part of a fast row
  last = raw;
  const beat = 4 * stepSeconds(mood());
  if (!quick) { feel = learn(feel, (raw / 4 - Math.round(raw / 4)) * beat, beat); keepDelay(); }
  const at = Math.max(0, place(felt - feel.delay));
  const n = snap(at, quick);
  if (n >= stopAt) return;
  const again = mine.taps.some((x) => x.pad === pad && x.step === n % STEPS);
  undo.push(mine);
  mine = addTap(mine, n, pad);
  $('undo').disabled = false;
  if (n >= next) skip.add(`${pad}:${n}`);
  // A tap a little early waits for its beat, so it is heard exactly in time.
  const when = Math.max(ac.currentTime, Math.min(timeOf(n), ac.currentTime + 0.12));
  band.play(mood(), mine.inst, pad, n, when, again && n < next ? 0.45 : 1);
  if (fever) band.sparkle(mood(), n, when);
  hit(mine.inst, pad, true);
  buzz(12);
  const fit = timing(at, n);
  good = fit === 2 ? good + 1 : fit === 1 ? good : 0;
  top = Math.max(top, good);
  $('combo').textContent = good > 1 ? `${good} in a row` : '';
  if (fit && guideOf(before, mine.inst).some(([step, p]) => p === pad && step === n % STEPS)) spark(view.x, view.y - view.r * ring(song.layers.length), '#fff3b8', 14);
  if (good >= FEVER && !fever) {
    fever = true;
    $('pads').classList.add('fever');
    cheer('FEVER!');
    burst(60);
  } else if (good && good % 4 === 0) cheer(['On the beat!', 'So good!', 'Keep going!', 'You got it!', 'On fire!'][(good / 4 - 1) % 5]);
  if (firstTap === null) {
    firstTap = n;
    stopAt = Math.ceil((n + 96) / 64) * 64; // 3 to 5 times round, ending where the chords begin again
    $('pads').classList.remove('invite');
    $('turn').textContent = 'It’s in the song! Keep adding';
    $('done').disabled = false;
  }
}

/** A finger or a key stays down on this pad: from 3 steps on, it rolls. */
function hold(pad) { if (mine && ac?.state === 'running') held.set(pad, snap(Math.max(0, place())) + 3); }
function calmDown() { good = 0; fever = false; held.clear(); $('pads').classList.remove('fever'); $('combo').textContent = ''; }
let kept = feel.delay;
function keepDelay() {
  if (Math.abs(feel.delay - kept) < 0.01) return;
  kept = feel.delay;
  try { localStorage.setItem('koinos-tools.add-a-beat.delay', kept.toFixed(3)); } catch { /* learned again next time */ }
}
/** Takes back the newest tap, with the roll it grew into. */
function takeBack() {
  if (!mine || !undo.length) return;
  held.clear();
  mine = undo.pop();
  last = -9;
  if (ac.state === 'running') band.undone(ac.currentTime);
  cheer('Gone!');
  $('undo').disabled = !undo.length;
  if (!mine.taps.length) { firstTap = null; stopAt = Infinity; $('done').disabled = true; $('turn').textContent = 'Try again. Tap along!'; } else if (stopAt - next > 8 && stopAt - next < 40) stopAt += 64; // time to play it better
}

/** The song lands with my layer in it. Called a moment early by the scheduler, so the page changes when it is heard. */
function finish(t) {
  song = withLayer(before, by ? { ...mine, by } : mine);
  const { inst } = mine;
  const was = mine;
  mine = null;
  calmDown();
  band.crash(t);
  history.replaceState(null, '', `#${dareHash(writeSong(song))}`); // a reload keeps the song
  if (!isFull(song)) { due.push({ t, run: () => landed(inst, was) }); return; }
  // The last part is in: the whole song builds up once, part by part, before the card. A tap skips it.
  parade = { from: stopAt, done: () => landed(inst, was) };
  due.push({ t, run: () => { show('end'); burst(90); } });
}

function landed(inst, was) {
  cheer(isFull(song) ? 'You finished it!' : 'Listen to that!');
  burst(90);
  card(inst, was);
}
function card(inst, was) {
  show('end');
  const { name } = INSTRUMENTS[inst];
  const full = isFull(song);
  const again = { label: 'Change mine', press: () => {
    wake(); song = before; play(inst);
    mine = was; // my taps are still there: undo some, add some, or clear them all
    undo = was.taps.map((_, i) => ({ inst, taps: was.taps.slice(0, i) }));
    firstTap = next; stopAt = Math.ceil((next + 96) / 64) * 64;
    $('undo').disabled = false; $('done').disabled = false;
    $('turn').textContent = 'Undo, or add more';
  } };
  const fresh = { label: 'New song', press: newOne };
  const more = { label: full ? '' : `Add ${INSTRUMENTS[nextInstrument(song)].name}`, press: () => { wake(); play(); } };
  frame.result({
    title: `“${songName(song)}”`,
    under: full ? 'All six parts are in. The song is finished!' : `${top >= FEVER ? `${top} in a row on the beat!` : `Your ${name} ${isAre(name)} in.`} ${6 - song.layers.length} more to go.`,
    dare: {
      label: 'Send it to a friend',
      get text() { return full ? `“${songName(song)}” is finished, and I did the ${name}. Listen, then make it yours:`
        : `“${songName(song)}” has ${song.layers.length} of 6 parts. I did the ${name}. You’re next:`; },
      get link() { return dareLink(writeSong(song)); }, // read when it is sent, with the name typed by then
      sent: 'Sent? Your friend adds the next beat.',
    },
    picture: sign(),
    buttons: [...(full ? [] : [more]), again, { label: 'Mix it', press: () => jam({ label: 'Back', press: () => card(inst, was) }) }, fresh, ...(canFilm() ? [{ label: 'Save video', press: film }] : [])],
  });
  document.querySelector('.dare-more')?.remove(); // no link to another game: people stay with the song (Carl, 2026-12-31)
}
const isAre = (name) => (name === 'Bass' || name === 'Guitar' ? 'is' : 'are');

/** A box to sign my part. The name goes into the link, so friends see who played what. Nobody has to. */
function sign() {
  const label = document.createElement('label');
  const box = document.createElement('input');
  label.className = 'sign';
  Object.assign(box, { id: 'by', type: 'text', maxLength: 12, placeholder: 'Your name', autocomplete: 'off', spellcheck: false, value: showName(by) });
  box.addEventListener('input', () => {
    by = cleanName(box.value);
    const { inst, taps } = song.layers.at(-1);
    song = { ...song, layers: [...song.layers.slice(0, -1), by ? { inst, taps, by } : { inst, taps }] };
    history.replaceState(null, '', `#${dareHash(writeSong(song))}`);
    try { localStorage.setItem('koinos-tools.add-a-beat.name', by); } catch { /* asked again next time */ }
  });
  box.addEventListener('change', () => { box.value = showName(by); }); // as friends will see it
  label.append('Sign it:', box);
  return label;
}

// ---------- mix it: the finished song goes round for as long as you like, and every part is a switch ----------

function jam(leave) {
  try { wake(); } catch { $('lead').textContent = 'This browser cannot make sound. Try another one.'; return; }
  stopTake();
  if (phase === 'ready') rewind();
  show('jam');
  $('say').textContent = 'Tap a part to turn it off or on';
  switches();
  const button = (label, press) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.addEventListener('click', press);
    return b;
  };
  $('jamtools').replaceChildren(...(canFilm() ? [button('Save video', film)] : []), button(leave.label, () => { stopTake(); wake(); leave.press(); }));
}
function switches() {
  $('parts').replaceChildren(...song.layers.map((l) => {
    const { name, color } = INSTRUMENTS[l.inst];
    const b = document.createElement('button');
    b.type = 'button';
    b.style.setProperty('--c', color);
    b.setAttribute('aria-pressed', String(!off.has(l.inst)));
    b.append(name);
    if (l.by) b.append(Object.assign(document.createElement('small'), { textContent: showName(l.by) }));
    b.addEventListener('click', () => {
      if (!off.delete(l.inst)) off.add(l.inst);
      b.setAttribute('aria-pressed', String(!off.has(l.inst)));
    });
    return b;
  }));
}
/** An effect lasts while its button is held. A key press or a screen reader turns it on, and off again. */
function holdable(id, set) {
  const b = $(id);
  let on = false;
  const turn = (v) => { if (v === on || !band) return; on = v; b.classList.toggle('on', v); set(v); };
  b.addEventListener('pointerdown', () => turn(true));
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) b.addEventListener(type, () => turn(false));
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  b.addEventListener('click', (e) => { if (e.detail === 0) turn(!on); });
  return () => turn(false);
}
const letGo = [
  holdable('under', (v) => band.muffle(v)),
  holdable('stutter', (v) => { stutter = v ? Math.floor(next / 4) * 4 : null; }),
];
$('drop').onclick = () => {
  if (dropAt < Infinity) return;
  dropAt = Math.ceil((next + 12) / 16) * 16;
  $('say').textContent = 'Here it comes!';
  due.push({ t: timeOf(dropAt), run: () => { $('say').textContent = 'Tap a part to turn it off or on'; } });
};

function show(p) {
  phase = p;
  document.body.dataset.phase = p;
  document.body.dataset.mood = mood().id;
  $('start').hidden = p !== 'ready'; $('play').hidden = p !== 'play'; $('jam').hidden = p !== 'jam';
  if (p !== 'jam') { off.clear(); letGo.forEach((f) => f()); dropAt = Infinity; hot = 0; }
  if (p !== 'end') frame.close();
  $('which').textContent = mood().name; $('count').textContent = `Song ${song.mood + 1} of ${MOODS.length}`;
  frame.score(p === 'end' ? '' : songName(song));
  for (const k of ['field', 'deep']) look[k] = getComputedStyle(document.body).getPropertyValue(`--${k}`);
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
  if (before.layers.length) cheer(`Hear the ${INSTRUMENTS[before.layers.at(-1).inst].name}!`);
};
$('swap').onclick = () => {
  if (!mine) return; // the turn has just ended
  const inst = mine.inst;
  const list = choices(before);
  const to = list[(list.indexOf(inst) + 1) % list.length];
  song = before;
  play(to);
};
$('undo').onclick = takeBack;
$('clear').onclick = () => { if (!mine) return; const { inst } = mine; song = before; play(inst); };
$('done').onclick = () => { if (firstTap !== null) stopAt = Math.min(stopAt, Math.ceil((next + 9) / 32) * 32); $('done').disabled = true; };
function newOne() {
  wake();
  stopTake();
  history.replaceState(null, '', location.pathname + location.search);
  song = newSong(song.mood + 1 + random(MOODS.length - 1), random(1024));
  intro();
  listen(0);
}
/** Plays the next song of the list (or the one before) while its page waits for Start. */
function listen(move) {
  try { wake(); } catch { return; }
  song = newSong(song.mood + move, random(1024));
  preview = true;
  show('ready');
  rewind();
}
$('prev').onclick = () => listen(-1);
$('listen').onclick = () => jam({ label: isFull(song) ? 'Play my own part' : `Add ${INSTRUMENTS[nextInstrument(song)].name}`, press: () => play() });
$('after').onclick = () => listen(1);
// The shared button has already kept the choice. The song goes on in silence, because its clock runs the game.
$('dare-mute').addEventListener('click', () => band?.volume(soundOn() ? 1 : 0));
addEventListener('keydown', (e) => {
  const i = '1234'.indexOf(e.key);
  if (i >= 0 && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { tap(i, e.timeStamp); hold(i); }
  if (phase === 'play' && (e.key === 'Backspace' || e.key.toLowerCase() === 'z') && !e.repeat) { e.preventDefault(); takeBack(); }
});
addEventListener('keyup', (e) => held.delete('1234'.indexOf(e.key)));
addEventListener('blur', () => { held.clear(); letGo.forEach((f) => f()); });
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) { held.clear(); stopTake('Leaving the game stopped the video. Press Save video again.'); }
  if (document.hidden) ac.suspend().catch(() => {}); else ac.resume().catch(() => {});
});
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, () => { // not at once: the last taps of the turn may still be landing
    if (phase === 'end' && parade?.done && place() > parade.from + PART) endParade(ac.currentTime);
  });
}
for (const type of ['pointerdown', 'pointerup']) addEventListener(type, () => { if (ac && !document.hidden && ac.state !== 'running') ac.resume().catch(() => {}); });

// ---------- the record ----------

const cv = $('disc');
const screen = cv.getContext('2d');
let view = { x: 0, y: 0, r: 100, w: 0, h: 0, d: 1 };
let bits = [];
const glow = INSTRUMENTS.map(() => 0);
const jump = INSTRUMENTS.map(() => 0); // how high each player in the band is off the record
const look = { field: '#b8432b', deep: '#8c2d1a' };
let mouth = 0;
let hop = 0;

let seen = { w: 0, h: 0, beside: false };
/** Record beside the buttons on a wide page, above them on a tall one. A phone's keyboard takes height only: that never turns an upright page. */
function sideways(w, h) {
  if (w === seen.w && h === seen.h) return seen.beside;
  const keyboard = w === seen.w && !seen.beside && (h > seen.h || document.activeElement?.id === 'by');
  seen = { w, h, beside: !keyboard && w >= h };
  document.body.classList.toggle('beside', seen.beside);
  return seen.beside;
}
function size() {
  const d = Math.min(devicePixelRatio || 1, 2);
  const w = innerWidth; const h = innerHeight;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const beside = sideways(w, h);
  const top = 56;
  const box = beside ? { x: 0, w: w / 2, h: h - top - 16 } : { x: 0, w, h: h * (parade?.done ? 1 : 0.5) - top - 12 }; // the big moment has the page to itself
  view = { d, w, h, x: box.x + box.w / 2, y: top + box.h / 2, r: Math.max(40, Math.min(box.w - 24, box.h) / 2) };
}
addEventListener('resize', size);

function hit(inst, pad, own) {
  glow[inst] = 1; jump[inst] = 1; mouth = 1;
  if (!own && !(mine && mine.inst === inst)) return;
  const b = $('pads').children[pad];
  if (b) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); }
  if (own) spark(view.x, view.y - view.r * ring(song.layers.length), INSTRUMENTS[inst].color, 12);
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
  for (let i = 0; i < n; i++) spark(Math.random() * view.w, view.y * (0.3 + Math.random()), INSTRUMENTS[i % INSTRUMENTS.length].color, 1);
}
const ring = (i) => 0.47 + i * 0.095;

function draw() {
  const now = heard();
  const at = phase === 'ready' && !preview ? performance.now() / 400 : place(now);
  due = due.filter((e) => {
    if (e.t > now) return true;
    if (e.run) e.run(); else if (e.beat !== undefined) onBeat(e.beat); else hit(e.inst, e.pad, false);
    return false;
  });
  screen.setTransform(view.d, 0, 0, view.d, 0, 0);
  screen.clearRect(0, 0, view.w, view.h);
  record(screen, view, at);
  if (take) picture(take, at);
  for (const b of bits) {
    b.x += b.vx; b.y += b.vy; b.vy += 0.14; b.vx *= 0.98; b.l -= 0.02;
    screen.globalAlpha = Math.max(0, b.l); screen.fillStyle = b.c; screen.fillRect(b.x, b.y, b.z, b.z);
  }
  screen.globalAlpha = 1;
  if (mine) lights(at);
  bits = bits.filter((b) => b.l > 0);
  for (let i = 0; i < glow.length; i++) { glow[i] *= 0.88; jump[i] *= 0.86; }
  mouth *= 0.84; hop *= 0.86;
  if (phase === 'play') $('bar').style.width = firstTap === null ? '0%' : `${Math.min(100, Math.max(0, ((at - firstTap) / (stopAt - firstTap)) * 100))}%`;
  requestAnimationFrame(draw);
}

/** A light grows on the pad that the rhythm asks for next, and fills it on the beat. */
function lights(at) {
  const near = [0, 0, 0, 0];
  for (const [step, pad] of guideOf(before, mine.inst)) {
    if (mine.taps.some((x) => x.step === step)) continue;
    const away = (((step - at) % STEPS) + STEPS) % STEPS;
    if (away < 4) near[pad] = Math.max(near[pad], 1 - away / 4);
  }
  near.forEach((v, i) => { const b = $('pads').children[i]; if (b) b.style.setProperty('--near', v.toFixed(2)); });
}

/** The record with its rings, the singing label and the band, on any canvas: the page's, or the video's. */
function record(g, { x, y, r }, at) {
  const disc = (cx, cy, cr, c) => { g.fillStyle = c; g.beginPath(); g.arc(cx, cy, cr, 0, 6.2832); g.fill(); };
  const ringAt = (i) => r * ring(i);
  const R = r * (1 + hop * 0.03);
  if ((fever || phase === 'end') && !calm) { // light rays, turning slowly
    g.fillStyle = 'rgb(255 255 255 / .09)';
    for (let i = 0; i < 12; i++) {
      const a = at * 0.03 + i * 0.5236;
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, r * 3.5, a, a + 0.2618); g.fill();
    }
  }
  disc(x, y + r * 0.05, R, 'rgb(0 0 0 / .2)');
  disc(x, y, R, look.deep);
  const layers = phase === 'jam' ? song.layers : playing(at);
  const turn = -(at / STEPS) * 6.2832 - 1.5708; // the needle is at the top and the record turns under it
  const seen = (l) => (off.has(l.inst) ? 0.25 : 1);
  layers.forEach((l, i) => {
    const q = ringAt(i); const { color } = INSTRUMENTS[l.inst];
    g.strokeStyle = color; g.globalAlpha = 0.22 * seen(l) + glow[l.inst] * 0.4; g.lineWidth = 2 + glow[l.inst] * 3;
    g.beginPath(); g.arc(x, y, q, 0, 6.2832); g.stroke(); g.globalAlpha = seen(l);
    for (const t of l.taps) {
      const a = turn + (t.step / STEPS) * 6.2832;
      const away = Math.abs(((((t.step - at) % STEPS) + STEPS * 1.5) % STEPS) - STEPS / 2);
      const near = Math.max(0, 1 - away / 1.6);
      const z = r * (0.032 + near * 0.03) * (l === mine ? 1.15 : 1);
      const off = q + (t.pad - 1.5) * r * 0.012;
      disc(x + Math.cos(a) * off, y + Math.sin(a) * off, z, near > 0.4 ? '#fff' : color);
    }
  });
  if (mine && g === screen) { // the rhythm to follow, as empty rings
    g.strokeStyle = '#fff'; g.globalAlpha = 0.45; g.lineWidth = 2;
    for (const [step, pad] of guideOf(before, mine.inst)) {
      if (mine.taps.some((x) => x.step === step)) continue;
      const a = turn + (step / STEPS) * 6.2832;
      const off = ringAt(layers.length - 1) + (pad - 1.5) * r * 0.012;
      g.beginPath(); g.arc(x + Math.cos(a) * off, y + Math.sin(a) * off, r * 0.03, 0, 6.2832); g.stroke();
    }
    g.globalAlpha = 1;
  }
  // the needle
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y - R - 3.5); g.lineTo(x, y - R * 0.38 - 2.5); g.stroke();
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
  // the band: one small player for each part, standing along the bottom edge
  layers.forEach((l, i) => {
    const a = 1.5708 + (i - (layers.length - 1) / 2) * -0.4;
    g.globalAlpha = seen(l);
    player(g, l.inst, x + Math.cos(a) * r * 0.97, y + Math.sin(a) * r * 0.93 - jump[l.inst] * r * 0.16, r * 0.13);
  });
}
const SIDES = [0, 4, 3, 5, 6, 8, 10, 12]; // every instrument's player has a shape of its own; 0 is round, the last two are stars
function player(g, inst, x, y, z) {
  const { color } = INSTRUMENTS[inst];
  const up = jump[inst];
  g.fillStyle = color; g.strokeStyle = color; g.lineJoin = 'round'; g.lineWidth = z * 0.5;
  g.beginPath();
  if (SIDES[inst]) {
    for (let i = 0; i < SIDES[inst]; i++) { const a = -1.5708 + ((i + (inst === 1 ? 0.5 : 0)) / SIDES[inst]) * 6.2832; const q = z * (inst < 6 ? 0.85 : i % 2 ? 0.62 : 1); g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    g.closePath();
  } else g.arc(x, y, z * 0.8, 0, 6.2832);
  g.fill(); g.stroke();
  for (const s of [-1, 1]) {
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x + s * z * 0.34, y - z * 0.12, z * 0.25, 0, 6.2832); g.fill();
    g.fillStyle = '#2a1030'; g.beginPath(); g.arc(x + s * z * 0.34, y - z * (0.1 + up * 0.08), z * 0.13, 0, 6.2832); g.fill();
  }
  g.beginPath(); g.ellipse(x, y + z * 0.38, z * 0.2, z * (0.07 + up * 0.24), 0, 0, 6.2832); g.fill();
}

// ---------- the song as a video to post: whole rounds, 30 to 40 seconds, made in this browser ----------

const KINDS = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
const kindOf = () => KINDS.find((k) => MediaRecorder.isTypeSupported(k));
function canFilm() {
  try { return Boolean(kindOf() && cv.captureStream && ac.createMediaStreamDestination); } catch { return false; }
}
const tell = (text) => { const p = phase === 'jam' ? $('say') : $('dare-status'); if (p && p.textContent !== text) p.textContent = text; };

function film(e) {
  if (take) { // pressed again: enough, at the end of this round
    take.end = Math.min(take.end, Math.max(1, Math.ceil(place() / 64)) * 64);
    take.button.textContent = 'Finishing';
    return;
  }
  const button = e.currentTarget;
  wake();
  rewind(); // from the first chord
  if (phase !== 'jam') parade = { from: 0 }; // the parts come in one by one; in Mix it the person is the band leader
  const paper = document.createElement('canvas');
  paper.width = 720; paper.height = 1280;
  const sound = ac.createMediaStreamDestination();
  const stream = new MediaStream([...paper.captureStream(30).getVideoTracks(), ...sound.stream.getAudioTracks()]);
  const kind = kindOf();
  const rec = new MediaRecorder(stream, { mimeType: kind, videoBitsPerSecond: 2_500_000 });
  const parts = [];
  const shot = { g: paper.getContext('2d'), rec, untape: band.tape(sound), button, end: videoSteps(mood()), name: songName(song) };
  rec.ondataavailable = (x) => { if (x.data.size) parts.push(x.data); };
  rec.onerror = () => { if (take === shot) stopTake('This phone could not make the video.'); };
  rec.onstop = () => {
    if (shot.dropped) return;
    const type = kind.split(';')[0];
    const file = new File(parts, `${shot.name.toLowerCase().replace(' ', '-')}.${type.endsWith('mp4') ? 'mp4' : 'webm'}`, { type });
    ready(button, file);
  };
  take = shot;
  picture(take, 0);
  button.textContent = 'Stop here';
  rec.start(500);
  stayAwake(shot);
}
/** Keeps the phone's screen on while the song is filmed (a dark screen stops the film). Films anyway where a phone can't or won't. */
async function stayAwake(shot) {
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (take === shot) shot.lock = lock; else await lock.release(); // the film ended while the phone was asked
  } catch { /* no such thing here, or refused */ }
}
/** One picture of the video. Ends the take after whole rounds of the song, so a video that plays again and again never jumps. */
function picture(t, at) {
  const { g } = t;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = look.field; g.fillRect(0, 0, 720, 1280);
  record(g, { x: 360, y: 640, r: 310 }, at);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '700 72px Rubik, sans-serif'; g.fillText(t.name, 360, 170, 660);
  const who = madeBy(song);
  if (who) { g.font = '700 38px Rubik, sans-serif'; g.fillText(`by ${who}`, 360, 236, 660); }
  g.font = '700 40px Rubik, sans-serif'; g.fillText('Add a Beat', 360, 1110); g.fillText('Tap your part. Pass the song on.', 360, 1170, 660);
  const left = Math.ceil((t.end - at) * stepSeconds(mood()));
  if (left > 0) { tell(`Filming your song: ${left}`); return; }
  finishTake(t);
}
function finishTake(t) {
  take = null; parade = null;
  t.lock?.release().catch(() => {});
  t.untape();
  if (t.rec.state !== 'inactive') t.rec.stop();
  for (const track of t.rec.stream.getTracks()) track.stop();
}
function stopTake(why = '') {
  if (!take) return;
  const t = take;
  t.dropped = true;
  finishTake(t);
  t.button.textContent = 'Save video';
  tell(why);
}
/** A finished video: phones share it on the next press (they allow that only right after a tap), computers save it. */
function ready(button, file) {
  const canShare = matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] });
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    tell('Saved with your downloads.');
  };
  const again = document.createElement('button');
  again.type = 'button'; again.className = button.className;
  again.textContent = canShare ? 'Share video' : 'Save again';
  again.addEventListener('click', async () => {
    if (!canShare) { save(); return; }
    try { await navigator.share({ files: [file] }); } catch (e) { if (e?.name !== 'AbortError') save(); }
  });
  button.replaceWith(again);
  if (canShare) tell('Your video is ready. Press Share video.'); else save();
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
  intro();
}
/** The first page of a song: a friend's, with parts in it, or a new one picked from the list. */
function intro() {
  before = song; mine = null; preview = false;
  stopTake();
  if (ac) { due = []; band.setMood(mood()); }
  show('ready');
  const has = song.layers.length > 0;
  $('pick').hidden = has;
  $('listen').hidden = !has;
  $('title').textContent = has ? 'Your turn!' : 'Add a Beat';
  $('go').textContent = has ? 'Play it' : 'Start';
  $('lead').textContent = 'Pick a song and tap along.';
  if (!has) return;
  const turn = INSTRUMENTS[nextInstrument(song)].name;
  $('lead').textContent = isFull(song) ? `This song is full. Hear it, then play your own ${turn}.`
    : `${madeBy(song) ? `${madeBy(song)} made this` : `${names(song.layers)} ${song.layers.length > 1 ? 'are' : isAre(INSTRUMENTS[song.layers[0].inst].name)} in`}. Hear it, then add the ${turn}.`;
}
addEventListener('hashchange', open);
open();
requestAnimationFrame(draw);
