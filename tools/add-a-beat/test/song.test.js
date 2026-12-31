import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSTRUMENTS, MAX_LAYERS, MOODS, STEPS, addTap, chordAt, choices, emptyLayer, isFull, newSong, nextInstrument, noteOf, readSong,
  snap, songName, stepSeconds, stepStart, timing, withLayer, writeSong } from '../src/song.js';

const layer = (inst, ...taps) => taps.reduce((l, [step, pad]) => addTap(l, step, pad), emptyLayer(inst));
/** A layer from someone who taps anything, anywhere, 80 times. The numbers are fixed, so a failure repeats. */
function mash(inst, seed) {
  let n = seed + 1;
  const next = (max) => { n = (n * 48271) % 2147483647; return n % max; };
  let l = emptyLayer(inst);
  for (let i = 0; i < 80; i += 1) l = addTap(l, snap(next(6400) / 100), next(4));
  return l;
}
const full = () => INSTRUMENTS.reduce((s, _, i) => withLayer(s, mash(i, i)), newSong(1, 77));
const sorted = (song) => ({ ...song, layers: song.layers.map((l) => ({ ...l, taps: [...l.taps].sort((a, b) => a.step - b.step || a.pad - b.pad) })) });

test('a tap lands on the beat: strong steps pull from further away', () => {
  assert.deepEqual([4, 4.4, 3.6, 4.7, 3.3].map(snap), [4, 4, 4, 4, 4]);
  assert.deepEqual([5, 4.8, 5.2].map(snap), [5, 5, 5]);
  assert.equal(snap(5.4), 6);
  for (let at = 0; at < 64; at += 0.01) assert.ok(Math.abs(snap(at) - at) < 0.73, String(at));
  assert.deepEqual([4.1, 4.5, 4.7].map(timing), [2, 1, 0]);
});

test('mashing never becomes a wall of noise: the newest taps stay, and few pads share a step', () => {
  INSTRUMENTS.forEach((inst, i) => {
    const l = mash(i, 5);
    assert.ok(l.taps.length <= inst.most && l.taps.length > 4, inst.id);
    for (let s = 0; s < STEPS; s += 1) assert.ok(l.taps.filter((t) => t.step === s).length <= inst.each, `${inst.id} step ${s}`);
  });
  assert.deepEqual(layer(1, [0, 0], [0, 2]).taps, [{ step: 0, pad: 2 }], 'one bass note at a time');
  assert.equal(layer(0, [3, 1], [35, 1]).taps.length, 1, 'the same place next time round is the same tap');
});

test('every pitched pad fits: notes of the chord, or of the five-note scale, in a range that sounds good', () => {
  for (const mood of MOODS) {
    for (let step = 0; step < 64; step += 1) {
      const chord = chordAt(mood, step).map((n) => (mood.key + n) % 12);
      for (const id of ['bass', 'keys', 'voices']) {
        const inst = INSTRUMENTS.findIndex((x) => x.id === id);
        for (let pad = 0; pad < 4; pad += 1) {
          const notes = noteOf(mood, inst, pad, step);
          assert.ok(notes.length, `${mood.id} ${id} ${pad}`);
          for (const n of notes) assert.ok(chord.includes(n % 12) && n >= 33 && n <= 72, `${mood.id} ${id} ${pad} ${n}`);
        }
      }
    }
    // A bell never sits a half step from the chord's root or fifth, the two clashes everybody hears.
    for (const c of mood.chords) for (const b of mood.scale) for (const i of [0, 2]) assert.ok((b - c[i] + 120) % 12 !== 1, `${mood.id} bell ${b} over ${c}`);
  }
});

test('the clock: steps follow each other, with or without swing', () => {
  for (const mood of MOODS) {
    for (let s = 0; s < 64; s += 1) assert.ok(stepStart(mood, s + 1) - stepStart(mood, s) > stepSeconds(mood) * 0.8);
    assert.ok(Math.abs(stepStart(mood, 32) - stepSeconds(mood) * 32) < 1e-9, 'a layer always starts on time');
  }
});

test('whose turn: missing instruments first, then a full song hands on its oldest layer', () => {
  let song = newSong(0, 0);
  for (let i = 0; i < MAX_LAYERS; i += 1) {
    assert.equal(nextInstrument(song), i);
    assert.ok(!isFull(song) && choices(song).length === MAX_LAYERS - i);
    assert.equal(withLayer(song, emptyLayer(i)), song, 'no taps, no layer');
    song = withLayer(song, layer(i, [i, 0]));
  }
  assert.ok(isFull(song));
  assert.equal(choices(song).length, MAX_LAYERS);
  const next = withLayer(song, layer(nextInstrument(song), [9, 1]));
  assert.equal(next.layers.length, MAX_LAYERS);
  assert.deepEqual(next.layers.at(-1), { inst: 0, taps: [{ step: 9, pad: 1 }] });
  assert.equal(nextInstrument(next), 1, 'the turn moves on');
});

test('a song survives its link, in only the characters no chat app breaks', () => {
  for (const song of [newSong(3, 1023), withLayer(newSong(2, 5), layer(5, [0, 3], [31, 0])), full()]) {
    const text = writeSong(song);
    assert.match(text, /^[a-z0-9]{4,166}$/);
    assert.deepEqual(sorted(readSong(text)), sorted(song));
    assert.equal(writeSong(readSong(text)), text);
  }
  assert.equal(writeSong(withLayer(newSong(0, 0), layer(0, [0, 0], [4, 1]))), 'a0aa0qaaeaaaaaaaaaaaaaaaaaaaaaa'.slice(0, 31), 'old links must keep working');
  const names = new Set(Array.from({ length: 1024 }, (_, i) => songName(newSong(0, i))));
  assert.equal(names.size, 1024);
});

test('every mood: its own name, speed and band, and its songs survive a link', () => {
  assert.equal(new Set(MOODS.map((m) => m.name)).size, 8);
  assert.equal(new Set(MOODS.map((m) => JSON.stringify(m.sound))).size, 8);
  MOODS.forEach((m, i) => {
    assert.ok(m.chords.length === 4 && m.scale.length === 4 && m.bpm >= 70 && m.bpm <= 130, m.id);
    assert.equal(readSong(writeSong(newSong(i, 3))).mood, i);
  });
});

test('a link from a stranger that no game could have made is refused', () => {
  const good = writeSong(withLayer(newSong(0, 0), layer(1, [0, 0])));
  assert.ok(readSong(good));
  const none = 'a'.repeat(26);
  for (const bad of [undefined, null, 5, '', 'a', 'b0aa', 'a8aa', 'a0a', `${good}a`, good.slice(0, -1), good.toUpperCase(), `a0aa0${none}`, `a0aa6${good.slice(5)}`,
    good + good.slice(4), `a0aa1${'7'.repeat(25)}y`, `a0aa1${'a'.repeat(25)}b`, `a0aa0${'7'.repeat(26)}`, `<b>${good}`]) assert.equal(readSong(bad), null, String(bad));
});
