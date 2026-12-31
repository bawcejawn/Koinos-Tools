// Add a Beat: what a song is. No sound and no page here, so every rule can be tested.
//
// A song is a mood (key, speed, chords), a made-up name and up to six layers. A layer is one instrument and which of
// its four pads play on which of 32 steps (two bars of 16). Everything a beginner taps sounds right because:
//  - a tap moves to the nearest step, and moves further to land on a strong one (snap);
//  - pads hold notes of the chord playing at that moment, never a fixed wrong one (noteOf);
//  - a layer keeps only its newest taps, so mashing cannot turn into a wall of noise (addTap).

export const STEPS = 32;
export const PADS = 4;
export const MAX_LAYERS = 6;
export const CHORDS = 4; // one chord a bar, so a layer (two bars) plays twice before the song comes round

/** `most`: how many taps a layer keeps. `each`: how many pads may play on one step. */
export const INSTRUMENTS = Object.freeze([
  { id: 'drums', name: 'Drums', color: '#ff6b4a', pads: ['Kick', 'Snap', 'Hat', 'Tom'], most: 22, each: 2 },
  { id: 'bass', name: 'Bass', color: '#ffc42e', pads: ['Deep', 'Warm', 'High', 'Hop'], most: 14, each: 1 },
  { id: 'keys', name: 'Keys', color: '#4fc3f7', pads: ['Soft', 'Bright', 'Roll', 'Stab'], most: 10, each: 1 },
  { id: 'bells', name: 'Bells', color: '#ff8fc7', pads: ['Low', 'Mid', 'High', 'Top'], most: 14, each: 2 },
  { id: 'shakes', name: 'Shakes', color: '#7ddc7a', pads: ['Shake', 'Clap', 'Wood', 'Ting'], most: 20, each: 2 },
  { id: 'voices', name: 'Voices', color: '#c79bff', pads: ['Ooh', 'Aah', 'Hey', 'Doo'], most: 9, each: 1 },
]);

/**
 * Chords are half steps above the key note. `scale` is notes that fit every chord of the mood. `sound` gives each mood a band of
 * its own: the kick's top note and length, the bass and keys waves and how bright they are, and the bells' ring.
 */
export const MOODS = Object.freeze([
  { id: 'sunny', name: 'Sunny', bpm: 104, swing: 0, key: 60, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]],
    sound: { kick: [150, 0.34], bass: ['sawtooth', 950], keys: ['triangle', 5000, 1], bell: ['sine', 3.01, 1.3, 1.1] } },
  { id: 'night', name: 'Night drive', bpm: 98, swing: 0, key: 57, pad: 'sawtooth', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]],
    sound: { kick: [135, 0.38], bass: ['sawtooth', 1500], keys: ['sawtooth', 1500, 1.1], bell: ['sine', 2, 0.9, 1.4] } },
  { id: 'bounce', name: 'Bounce', bpm: 112, swing: 0.16, key: 62, pad: 'square', scale: [3, 5, 7, 10],
    chords: [[0, 3, 7, 10], [5, 9, 12, 15], [0, 3, 7, 10], [5, 9, 12, 15]],
    sound: { kick: [165, 0.26], bass: ['square', 1100], keys: ['square', 1700, 0.5], bell: ['sine', 4, 0.7, 0.4] } },
  { id: 'dream', name: 'Daydream', bpm: 84, swing: 0.14, key: 60, pad: 'triangle', scale: [4, 7, 9, 14],
    chords: [[5, 9, 12, 16], [4, 7, 11, 14], [2, 5, 9, 12], [0, 4, 7, 11]],
    sound: { kick: [120, 0.3], bass: ['triangle', 800], keys: ['sine', 4000, 1.3], bell: ['sine', 5.02, 0.6, 1.6] } },
  { id: 'arcade', name: 'Arcade', bpm: 120, swing: 0, key: 64, pad: 'square', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [8, 12, 15], [10, 14, 17], [0, 3, 7]],
    sound: { kick: [220, 0.2], bass: ['square', 2200], keys: ['square', 3200, 0.4], bell: ['square', 1, 0, 0.3] } },
  { id: 'island', name: 'Island', bpm: 100, swing: 0.08, key: 65, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [5, 9, 12]],
    sound: { kick: [140, 0.3], bass: ['triangle', 900], keys: ['triangle', 2600, 0.35], bell: ['sine', 2.01, 1.8, 0.7] } },
  { id: 'party', name: 'Party', bpm: 124, swing: 0, key: 57, pad: 'sawtooth', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [0, 3, 7], [8, 12, 15], [10, 14, 17]],
    sound: { kick: [190, 0.3], bass: ['sawtooth', 1900], keys: ['sawtooth', 2600, 0.6], bell: ['triangle', 1, 0, 0.6] } },
  { id: 'moon', name: 'Moonwalk', bpm: 78, swing: 0.1, key: 62, pad: 'sawtooth', scale: [4, 7, 9, 14],
    chords: [[0, 4, 7, 11], [9, 12, 16], [5, 9, 12, 16], [7, 11, 14]],
    sound: { kick: [110, 0.4], bass: ['sine', 700], keys: ['sine', 3000, 1.6], bell: ['sine', 7.01, 0.5, 2] } },
]);

const FIRST = ['Fuzzy', 'Sleepy', 'Golden', 'Wobbly', 'Electric', 'Tiny', 'Cosmic', 'Salty', 'Lucky', 'Velvet', 'Sneaky',
  'Bouncy', 'Neon', 'Lazy', 'Turbo', 'Frozen', 'Spicy', 'Dizzy', 'Royal', 'Rusty', 'Shiny', 'Silent', 'Giant', 'Funky',
  'Paper', 'Magic', 'Rainy', 'Fluffy', 'Jolly', 'Midnight', 'Crispy', 'Happy'];
const SECOND = ['Mango', 'Penguin', 'Taxi', 'Waffle', 'Comet', 'Cactus', 'Pickle', 'Dolphin', 'Toaster', 'Parade', 'Noodle',
  'Rocket', 'Panda', 'Lemon', 'Robot', 'Island', 'Pancake', 'Tiger', 'Balloon', 'Sofa', 'Volcano', 'Muffin', 'Pirate',
  'Garden', 'Moose', 'Bubble', 'Castle', 'Otter', 'Trumpet', 'Coconut', 'Dragon', 'Picnic'];

export const emptyLayer = (inst) => ({ inst, taps: [] });
export const newSong = (mood, name) => ({ mood: mod(mood, MOODS.length), name: mod(name, 1024), layers: [] });
export const songName = (song) => `${FIRST[song.name >> 5]} ${SECOND[song.name & 31]}`;
export const moodOf = (song) => MOODS[song.mood];

function mod(n, m) { return ((Math.trunc(n) % m) + m) % m; }

/** Seconds in one step, and when a step starts (the second of each pair comes a little late in a mood with swing). */
export const stepSeconds = (mood) => 60 / mood.bpm / 4;
export const stepStart = (mood, step) => (step + (mod(step, 2) ? mood.swing : 0)) * stepSeconds(mood);

/**
 * The step a tap belongs to. `at` is where the tap fell, in steps since the song began (12.3 = a bit after step 12).
 * Strong steps (every second one) pull harder: a tap must be close to a weak one to land there.
 */
export function snap(at) {
  const near = Math.round(at);
  if (mod(near, 2) === 0) return near;
  const off = at - near;
  return Math.abs(off) <= 0.28 ? near : near + (off < 0 ? -1 : 1);
}
/** How well a tap was timed: 2 spot on, 1 close, 0 loose. */
export const timing = (at) => { const d = Math.abs(at - snap(at)); return d < 0.3 ? 2 : d < 0.6 ? 1 : 0; };

/** The layer with one more tap. The same tap again changes nothing but becomes the newest. Pure. */
export function addTap(layer, step, pad) {
  const { most, each } = INSTRUMENTS[layer.inst];
  const s = mod(step, STEPS);
  let taps = layer.taps.filter((t) => !(t.step === s && t.pad === pad));
  const same = taps.filter((t) => t.step === s);
  if (same.length >= each) taps = taps.filter((t) => t !== same[0]);
  taps.push({ step: s, pad });
  return { inst: layer.inst, taps: taps.slice(-most) };
}

/** Whose turn it is: the first instrument the song does not have. A full song hands on its oldest layer. */
export const nextInstrument = (song) => {
  const used = new Set(song.layers.map((l) => l.inst));
  if (song.layers.length >= MAX_LAYERS) return song.layers[0].inst;
  return INSTRUMENTS.findIndex((_, i) => !used.has(i));
};
export const isFull = (song) => song.layers.length >= MAX_LAYERS;
/** Instruments this person may pick: the missing ones, or any when the song is full. */
export const choices = (song) => INSTRUMENTS.map((_, i) => i)
  .filter((i) => isFull(song) || !song.layers.some((l) => l.inst === i));
/** The song with this layer last. It takes the place of a layer with the same instrument. An empty layer adds nothing. */
export function withLayer(song, layer) {
  if (!layer.taps.length) return song;
  return { ...song, layers: [...song.layers.filter((l) => l.inst !== layer.inst), layer] };
}

/** The chord of a step counted from the start of the song. */
export const chordAt = (mood, step) => mood.chords[mod(Math.floor(step / 16), CHORDS)];
/** A note's nearest copy inside the octave that starts at `low`. */
export const fold = (note, low) => low + mod(note - low, 12);
/** A chord as close-together notes from `low` up, so changing chords moves the hands as little as possible. */
export const voicing = (mood, step, low) => [...new Set(chordAt(mood, step).map((n) => fold(mood.key + n, low)))].sort((a, b) => a - b);

/** The notes (MIDI numbers) a pad plays at a step. Empty for drums and shakes, which have no pitch. */
export function noteOf(mood, inst, pad, step) {
  const chord = chordAt(mood, step);
  const root = fold(mood.key + chord[0], 33);
  const fifth = root + (chord[2] - chord[0]);
  switch (INSTRUMENTS[inst].id) {
    case 'bass': return [[root], [fifth], [root + 12], [root, root + 12]][pad];
    case 'keys': return voicing(mood, step, [55, 60, 60, 52][pad]);
    case 'bells': return [mood.key + 12 + mood.scale[pad]];
    case 'voices': { const v = voicing(mood, step, 57); return [[v[0]], [v[1]], v.slice(0, 3), [v[v.length - 1]]][pad]; }
    default: return [];
  }
}
/** Louder on the beat, softer between: a flat row of taps gets a groove. */
export const accent = (step) => (mod(step, 8) === 0 ? 1 : mod(step, 4) === 0 ? 0.92 : mod(step, 2) === 0 ? 0.8 : 0.62);

// ---------- the link ----------
// "a", mood digit, two letters for the name, then for each layer an instrument digit and 26 letters: one bit for each
// pad and step. Only a-z and 2-7, so no chat app can break it. 166 letters at most.

const ABC = 'abcdefghijklmnopqrstuvwxyz234567';
const LAYER_CHARS = 26;

export function writeSong(song) {
  const head = `a${song.mood}${ABC[song.name >> 5]}${ABC[song.name & 31]}`;
  return head + song.layers.map((l) => {
    const bits = new Uint8Array(LAYER_CHARS * 5);
    for (const t of l.taps) bits[t.step * PADS + t.pad] = 1;
    let out = String(l.inst);
    for (let i = 0; i < bits.length; i += 5) out += ABC[bits.slice(i, i + 5).reduce((n, b) => n * 2 + b, 0)];
    return out;
  }).join('');
}

/** The song in a link, or null when it is not exactly one writeSong could have made. Links come from strangers. */
export function readSong(text) {
  if (typeof text !== 'string' || !/^a[0-7][a-z2-7]{2}(?:[0-5][a-z2-7]{26}){0,6}$/.test(text)) return null;
  const song = newSong(Number(text[1]), ABC.indexOf(text[2]) * 32 + ABC.indexOf(text[3]));
  for (let at = 4; at < text.length; at += LAYER_CHARS + 1) {
    const inst = Number(text[at]);
    if (song.layers.some((l) => l.inst === inst)) return null;
    const { most, each } = INSTRUMENTS[inst];
    const taps = [];
    const perStep = new Map();
    for (let c = 0; c < LAYER_CHARS; c++) {
      const v = ABC.indexOf(text[at + 1 + c]);
      for (let b = 0; b < 5; b++) {
        if (!(v & (16 >> b))) continue;
        const i = c * 5 + b;
        const step = Math.floor(i / PADS);
        if (step >= STEPS) return null;
        perStep.set(step, (perStep.get(step) ?? 0) + 1);
        if (perStep.get(step) > each) return null;
        taps.push({ step, pad: i % PADS });
      }
    }
    if (!taps.length || taps.length > most) return null;
    song.layers.push({ inst, taps });
  }
  return song;
}
