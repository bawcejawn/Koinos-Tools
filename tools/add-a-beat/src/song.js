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
  { id: 'guitar', name: 'Guitar', color: '#45e0c4', pads: ['Strum', 'Pick', 'Slide', 'Chuck'], most: 12, each: 1 },
  { id: 'horns', name: 'Horns', color: '#e6e9ff', pads: ['Stab', 'Long', 'Fall', 'Bop'], most: 9, each: 1 },
]);

/**
 * Chords are half steps above the key note. `scale` is notes that fit every chord of the mood. `sound` gives each mood a band of
 * its own: the kick's top note and length, the bass and keys waves and how bright they are, the bells' ring, and the lead that
 * plays its tune. Under the players goes a soft band: `beat` (k = kick, x = snap), `ticks` and `bass` (0 root, 1 fifth, 2 octave)
 * are one bar of 16 steps; `hook` is the tune, a bar of 8 half beats for each chord: 0-6 climb the chord, a-d are the notes of `scale`.
 */
export const MOODS = Object.freeze([
  { id: 'sunny', name: 'Sunny', bpm: 104, swing: 0, key: 60, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]],
    sound: { kick: [150, 0.34], bass: ['sawtooth', 950], keys: ['triangle', 5000, 1], bell: ['sine', 3.01, 1.3, 1.1], lead: ['triangle', 3000, 0.4] },
    beat: 'k...x...k.k.x...', ticks: '..h...h...h...h.', bass: '0.....0.1.....2.', hook: ['a.c.d.c.', 'b.c.b.a.', 'c.d.c.b.', 'a.b.c...'] },
  { id: 'night', name: 'Night drive', bpm: 98, swing: 0, key: 57, pad: 'sawtooth', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]],
    sound: { kick: [135, 0.38], bass: ['sawtooth', 1500], keys: ['sawtooth', 1500, 1.1], bell: ['sine', 2, 0.9, 1.4], lead: ['sawtooth', 1800, 0.5] },
    beat: 'k...x...k...x...', ticks: 'h.h.h.h.h.h.h.h.', bass: '0.0.0.0.0.0.0.0.', hook: ['0...2.3.', '2.....0.', '0...2.3.', '4..2....'] },
  { id: 'bounce', name: 'Bounce', bpm: 112, swing: 0.16, key: 62, pad: 'square', scale: [3, 5, 7, 10],
    chords: [[0, 3, 7, 10], [5, 9, 12, 15], [0, 3, 7, 10], [5, 9, 12, 15]],
    sound: { kick: [165, 0.26], bass: ['square', 1100], keys: ['square', 1700, 0.5], bell: ['sine', 4, 0.7, 0.4], lead: ['square', 1800, 0.18] },
    beat: 'k..kx.....k.x...', ticks: '..h...h...h...h.', bass: '0..0..2...0.1...', hook: ['a.ab..d.', '..d.c.b.', 'a.ab..d.', 'd.c.b.a.'] },
  { id: 'dream', name: 'Daydream', bpm: 84, swing: 0.14, key: 60, pad: 'triangle', scale: [4, 7, 9, 14],
    chords: [[5, 9, 12, 16], [4, 7, 11, 14], [2, 5, 9, 12], [0, 4, 7, 11]],
    sound: { kick: [120, 0.3], bass: ['triangle', 800], keys: ['sine', 4000, 1.3], bell: ['sine', 5.02, 0.6, 1.6], lead: ['sine', 4000, 0.9] },
    beat: 'k.......x..k....', ticks: '....h.......h...', bass: '0.........1.....', hook: ['3...2.1.', '2.......', '3...2.1.', '0...2...'] },
  { id: 'arcade', name: 'Arcade', bpm: 120, swing: 0, key: 64, pad: 'square', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [8, 12, 15], [10, 14, 17], [0, 3, 7]],
    sound: { kick: [220, 0.2], bass: ['square', 2200], keys: ['square', 3200, 0.4], bell: ['square', 1, 0, 0.3], lead: ['square', 3600, 0.13] },
    beat: 'k...x...k...x.x.', ticks: '..h...h...h...h.', bass: '0.2.0.2.0.2.0.2.', hook: ['01230123', '01230123', '01230123', '3.2.1.0.'] },
  { id: 'island', name: 'Island', bpm: 100, swing: 0.08, key: 65, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [5, 9, 12]],
    sound: { kick: [140, 0.3], bass: ['triangle', 900], keys: ['triangle', 2600, 0.35], bell: ['sine', 2.01, 1.8, 0.7], lead: ['sine', 5000, 0.35] },
    beat: 'k.....k.x.....k.', ticks: '..h...h...h...h.', bass: '0...0.1...0.1...', hook: ['..2.1.2.', '..2.1.0.', '..1.2.1.', '3.2.1...'] },
  { id: 'party', name: 'Party', bpm: 124, swing: 0, key: 57, pad: 'sawtooth', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [0, 3, 7], [8, 12, 15], [10, 14, 17]],
    sound: { kick: [190, 0.3], bass: ['sawtooth', 1900], keys: ['sawtooth', 2600, 0.6], bell: ['triangle', 1, 0, 0.6], lead: ['sawtooth', 2600, 0.22] },
    beat: 'k...k...k...k...', ticks: '..h...h...h...h.', bass: '..0...0...0...2.', hook: ['0..0..2.', '0..0..3.', '0..0..2.', '3.2.1.2.'] },
  { id: 'moon', name: 'Moonwalk', bpm: 78, swing: 0.1, key: 62, pad: 'sawtooth', scale: [4, 7, 9, 14],
    chords: [[0, 4, 7, 11], [9, 12, 16], [5, 9, 12, 16], [7, 11, 14]],
    sound: { kick: [110, 0.4], bass: ['sine', 700], keys: ['sine', 3000, 1.6], bell: ['sine', 7.01, 0.5, 2], lead: ['sine', 3000, 1.4] },
    beat: 'k.........k.x...', ticks: '....h.......h...', bass: '0.......1.......', hook: ['3.......', '2...1...', '3.......', '2...0...'] },
  { id: 'surf', name: "Big wave", bpm: 126, swing: 0, key: 64, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]],
    sound: { kick: [160, 0.26], bass: ['triangle', 1500], keys: ['sawtooth', 2400, 0.45], bell: ['sine', 2, 1.1, 0.6], lead: ['triangle', 4200, 0.2] },
    beat: 'k...x.k.k...x...', ticks: 'h.h.h.h.h.h.h.h.', bass: '0...0...1...1...', hook: ['2.2.1.2.', '3...2...', '2.2.1.2.', 'c.b.a...'] },
  { id: 'robot', name: "Robot disco", bpm: 118, swing: 0, key: 57, pad: 'square', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [5, 8, 12], [10, 14, 17], [3, 7, 10]],
    sound: { kick: [175, 0.28], bass: ['square', 1600], keys: ['square', 2200, 0.35], bell: ['square', 1, 0, 0.22], lead: ['square', 2600, 0.12] },
    beat: 'k...k...k...k.k.', ticks: '..h...h...h.h.h.', bass: '0.20.20.0.20.20.', hook: ['0.0.2.0.', '0.0.2.0.', '3.2.1.0.', '1.1.2...'] },
  { id: 'rain', name: "Rainy window", bpm: 76, swing: 0.18, key: 60, pad: 'triangle', scale: [4, 7, 9, 14],
    chords: [[2, 5, 9, 12], [7, 11, 14, 17], [0, 4, 7, 11], [9, 12, 16, 19]],
    sound: { kick: [115, 0.32], bass: ['sine', 800], keys: ['sine', 2600, 1.2], bell: ['sine', 3.5, 0.7, 1.3], lead: ['triangle', 1800, 0.6] },
    beat: 'k.....k.x..k....', ticks: '..h...h...h...h.', bass: '0.....0...1.....', hook: ['..3.2.1.', '2.......', '..3.2.1.', '0...1...'] },
  { id: 'desert', name: "Desert train", bpm: 108, swing: 0.1, key: 57, pad: 'sawtooth', scale: [3, 7, 10, 12],
    chords: [[0, 3, 7], [10, 14, 17], [8, 12, 15], [10, 14, 17]],
    sound: { kick: [145, 0.3], bass: ['sawtooth', 1000], keys: ['triangle', 3000, 0.4], bell: ['sine', 1.41, 1.4, 0.8], lead: ['sawtooth', 2200, 0.25] },
    beat: 'k..kx..kk..kx..k', ticks: 'h..hh..hh..hh..h', bass: '0...1...0...1...', hook: ['d.c.b.a.', 'a.b.....', 'd.c.b.a.', 'b.c.d...'] },
  { id: 'space', name: "Space elevator", bpm: 90, swing: 0, key: 60, pad: 'sawtooth', scale: [4, 9, 12, 14],
    chords: [[0, 4, 7], [2, 6, 9], [0, 4, 7], [9, 12, 16]],
    sound: { kick: [125, 0.4], bass: ['triangle', 1200], keys: ['sawtooth', 1300, 1.5], bell: ['sine', 5.4, 1, 2], lead: ['sine', 5000, 0.8] },
    beat: 'k.......x.....k.', ticks: '....h.......h.h.', bass: '0.....0.0.....1.', hook: ['0.1.2.3.', '4...2...', '0.1.2.3.', '4.3.2...'] },
  { id: 'kitchen', name: "Funky kitchen", bpm: 106, swing: 0.12, key: 62, pad: 'square', scale: [3, 5, 7, 10],
    chords: [[0, 3, 7, 10], [0, 3, 7, 10], [5, 9, 12, 15], [3, 7, 10, 14]],
    sound: { kick: [155, 0.24], bass: ['square', 1400], keys: ['sawtooth', 2000, 0.3], bell: ['triangle', 1, 0, 0.35], lead: ['square', 2200, 0.14] },
    beat: 'k.k.x..k..k.x...', ticks: 'h.h.h.h.h.h.h.h.', bass: '0..0..2.0..0.1..', hook: ['a..a.b..', 'd.c...b.', 'a..a.b..', 'c.b.a...'] },
  { id: 'snow', name: "Snow globe", bpm: 96, swing: 0, key: 65, pad: 'triangle', scale: [4, 7, 9, 12],
    chords: [[0, 4, 7], [5, 9, 12], [9, 12, 16], [7, 11, 14]],
    sound: { kick: [130, 0.26], bass: ['sine', 900], keys: ['sine', 4500, 0.7], bell: ['sine', 4, 1.2, 1.5], lead: ['sine', 6000, 0.6] },
    beat: 'k.......x.......', ticks: '..h...h...h...h.', bass: '0.......1.......', hook: ['3.2.1.2.', '3.2.1.2.', '4.3.2.3.', '2...1...'] },
  { id: 'winner', name: "Winner's lap", bpm: 128, swing: 0, key: 60, pad: 'sawtooth', scale: [4, 7, 9, 12],
    chords: [[5, 9, 12], [7, 11, 14], [9, 12, 16], [0, 4, 7]],
    sound: { kick: [185, 0.3], bass: ['sawtooth', 2000], keys: ['sawtooth', 3000, 0.55], bell: ['sine', 3, 1, 0.8], lead: ['sawtooth', 3200, 0.24] },
    beat: 'k...k...k...k...', ticks: '..h...h...h...h.', bass: '..0...0...0...0.', hook: ['0..1..2.', '0..1..2.', '0..1..3.', '3.2.3...'] },
]);

const FIRST = ['Fuzzy', 'Sleepy', 'Golden', 'Wobbly', 'Electric', 'Tiny', 'Cosmic', 'Salty', 'Lucky', 'Velvet', 'Sneaky',
  'Bouncy', 'Neon', 'Lazy', 'Turbo', 'Frozen', 'Spicy', 'Dizzy', 'Royal', 'Rusty', 'Shiny', 'Silent', 'Giant', 'Funky',
  'Paper', 'Magic', 'Rainy', 'Fluffy', 'Jolly', 'Midnight', 'Crispy', 'Happy'];
const SECOND = ['Mango', 'Penguin', 'Taxi', 'Waffle', 'Comet', 'Cactus', 'Pickle', 'Dolphin', 'Toaster', 'Parade', 'Noodle',
  'Rocket', 'Panda', 'Lemon', 'Robot', 'Island', 'Pancake', 'Tiger', 'Balloon', 'Sofa', 'Volcano', 'Muffin', 'Pirate',
  'Garden', 'Moose', 'Bubble', 'Castle', 'Otter', 'Trumpet', 'Coconut', 'Dragon', 'Picnic'];

/** What a person typed as their name, as it fits in a link: up to 8 plain letters. */
export const cleanName = (text) => String(text).normalize('NFD').toLowerCase().replace(/[^a-z]/g, '').slice(0, 8);
export const showName = (by) => (by ? by[0].toUpperCase() + by.slice(1) : '');
/** "Carl, Ben and Mia": everybody who signed a part, each once. */
export function madeBy(song) {
  const all = [...new Set(song.layers.map((l) => showName(l.by)).filter(Boolean))];
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0] ?? '';
}
/** How many steps a video lasts: whole rounds of the song, half a minute or a little more, so it starts again without a jolt. */
export const videoSteps = (mood) => Math.ceil(30 / (stepSeconds(mood) * 64)) * 64;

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
 * Strong steps (every second one) pull harder: a tap must be close to a weak one to land there. `quick`: part of a fast row of taps, where every step counts the same.
 */
export function snap(at, quick = false) {
  const near = Math.round(at);
  if (quick || mod(near, 2) === 0) return near;
  const off = at - near;
  return Math.abs(off) <= 0.2 ? near : near + (off < 0 ? -1 : 1);
}
/** How well a tap was timed: 2 spot on, 1 close, 0 loose. */
export const timing = (at, step = snap(at)) => { const d = Math.abs(at - step); return d < 0.5 ? 2 : d < 0.7 ? 1 : 0; };

/**
 * How late this person's taps come, learned while they play. Phones hide how long sound takes to come out, and people tap to
 * what they hear, so a steady row of late (or early) taps means the clock is off, not the person. `late` is how far a tap fell
 * after a beat and `beat` the length of a beat, both in seconds. Taps are put on a circle: when they agree, the middle of them is
 * the delay; when they are all over the place nothing is learned. One circle is half a beat round, because people also tap
 * between the beats. In a fast song a long delay looks early there, and then the circle of a whole beat decides.
 */
export function learn(feel, late, beat) {
  const f = { delay: feel?.delay ?? 0, n: (feel?.n ?? 0) * 0.88 + 1 };
  const middle = (key, round) => {
    const a = (late / round) * 2 * Math.PI;
    const [x, y] = feel?.[key] ?? [0, 0];
    const [u, v] = f[key] = [x * 0.88 + Math.cos(a), y * 0.88 + Math.sin(a)];
    const d = (Math.atan2(v, u) / (2 * Math.PI)) * round;
    return f.n > 4 && Math.hypot(u, v) / f.n > 0.7 && d >= -0.06 && d <= 0.17 ? d : null;
  };
  const half = middle('half', beat / 2);
  const whole = middle('whole', beat);
  f.delay = half ?? whole ?? f.delay;
  return f;
}

/** Two rhythms for each instrument that always sound good, as [step, pad]. The pads light up in time: follow them, or don't. */
export const GUIDES = Object.freeze([
  [[[0, 0], [4, 1], [8, 0], [12, 1], [16, 0], [20, 1], [24, 0], [28, 1]], [[0, 0], [4, 1], [10, 0], [12, 1], [16, 0], [20, 1], [26, 3], [28, 1]]],
  [[[0, 0], [6, 0], [8, 1], [14, 2], [16, 0], [22, 0], [24, 1], [28, 3]], [[0, 0], [4, 0], [8, 2], [12, 1], [16, 0], [20, 0], [24, 2], [28, 1]]],
  [[[0, 0], [8, 1], [14, 3], [16, 0], [24, 2]], [[0, 1], [6, 3], [12, 3], [16, 1], [22, 3], [28, 2]]],
  [[[0, 0], [4, 1], [8, 2], [12, 3], [16, 2], [20, 1], [24, 0], [28, 1]], [[0, 2], [6, 3], [12, 1], [16, 2], [22, 0], [28, 1]]],
  [[[4, 1], [8, 0], [12, 1], [16, 2], [20, 1], [24, 0], [28, 1], [30, 3]], [[2, 0], [4, 1], [10, 2], [12, 1], [18, 0], [20, 1], [26, 2], [28, 1]]],
  [[[0, 0], [8, 1], [14, 2], [16, 0], [24, 1], [30, 2]], [[4, 2], [12, 2], [16, 0], [22, 3], [28, 2]]],
  [[[0, 0], [4, 3], [8, 0], [12, 3], [16, 0], [20, 3], [24, 1], [28, 2]], [[2, 3], [6, 3], [8, 0], [14, 1], [18, 3], [22, 3], [24, 0], [30, 1]]],
  [[[0, 0], [6, 0], [12, 3], [16, 0], [22, 0], [28, 2]], [[4, 3], [8, 1], [20, 3], [24, 0], [28, 0]]],
]);
/** The rhythm that lights up for this instrument in this song. */
export const guideOf = (song, inst) => GUIDES[inst][(song.name + inst) & 1];

/** The note of the song's tune at a step, or null. */
export function hookAt(mood, step) {
  if (mod(step, 2)) return null;
  const c = mood.hook[mod(Math.floor(step / 16), CHORDS)][mod(step, 16) / 2];
  if (c === '.') return null;
  const i = 'abcd'.indexOf(c);
  if (i >= 0) return mood.key + 12 + mood.scale[i];
  const chord = chordAt(mood, step);
  return fold(mood.key + chord[0], 67) + chord[c % chord.length] - chord[0] + 12 * Math.floor(c / chord.length);
}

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
  return orderOf(song).find((i) => !used.has(i));
};
/** Drums, then bass, then the others, starting somewhere else in each song, so that six parts are not always the same six. */
const orderOf = (song) => {
  const rest = INSTRUMENTS.map((_, i) => i).slice(2);
  const from = song.name % rest.length;
  return [0, 1, ...rest.slice(from), ...rest.slice(0, from)];
};
/** The song ready for a part by this instrument: without its old one, and with room (a full song loses its oldest part). */
export function roomFor(song, inst) {
  const layers = song.layers.filter((l) => l.inst !== inst);
  return { ...song, layers: layers.length >= MAX_LAYERS ? layers.slice(1) : layers };
}
export const isFull = (song) => song.layers.length >= MAX_LAYERS;
/** Instruments this person may pick: the missing ones, or any when the song is full. */
export const choices = (song) => INSTRUMENTS.map((_, i) => i)
  .filter((i) => isFull(song) || !song.layers.some((l) => l.inst === i));
/** The song with this layer last. It takes the place roomFor makes. An empty layer adds nothing. */
export function withLayer(song, layer) {
  if (!layer.taps.length) return song;
  const room = roomFor(song, layer.inst);
  return { ...room, layers: [...room.layers, layer] };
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
    case 'guitar': { const v = voicing(mood, step, 52); return [v, [v[v.length - 1] + 12 > 72 ? v[v.length - 1] : v[v.length - 1] + 12], [fold(mood.key + chord[0], 57)], v.slice(-3)][pad]; }
    case 'horns': { const v = voicing(mood, step, 55); return [v.slice(0, 3), [v[0], v[2]], v.slice(0, 3), [v[v.length - 1]]][pad]; }
    default: return [];
  }
}
/** Louder on the beat, softer between: a flat row of taps gets a groove. */
export const accent = (step) => (mod(step, 8) === 0 ? 1 : mod(step, 4) === 0 ? 0.92 : mod(step, 2) === 0 ? 0.8 : 0.62);

// ---------- the link ----------
// "b", a letter for the mood, two letters for the name, then for each layer an instrument digit 26 letters (one bit for each
// pad and step), the player's name if they gave one, and a 9. Only a-z and digits, so no chat app can break it. 220 letters at most.

const ABC = 'abcdefghijklmnopqrstuvwxyz234567';
const LAYER_CHARS = 26;

export function writeSong(song) {
  const head = `b${ABC[song.mood]}${ABC[song.name >> 5]}${ABC[song.name & 31]}`;
  return head + song.layers.map((l) => {
    const bits = new Uint8Array(LAYER_CHARS * 5);
    for (const t of l.taps) bits[t.step * PADS + t.pad] = 1;
    let out = String(l.inst);
    for (let i = 0; i < bits.length; i += 5) out += ABC[bits.slice(i, i + 5).reduce((n, b) => n * 2 + b, 0)];
    return `${out}${l.by ?? ''}9`;
  }).join('');
}

/** The song in a link, or null when it is not exactly one writeSong could have made. Links come from strangers. */
export function readSong(text) {
  if (typeof text !== 'string' || !/^b[a-p][a-z2-7]{2}(?:[0-7][a-z2-7]{26}[a-z]{0,8}9){0,6}$/.test(text)) return null;
  const song = newSong(ABC.indexOf(text[1]), ABC.indexOf(text[2]) * 32 + ABC.indexOf(text[3]));
  for (let at = 4, end; at < text.length; at = end + 1) {
    end = text.indexOf('9', at + LAYER_CHARS + 1);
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
    const by = text.slice(at + LAYER_CHARS + 1, end);
    song.layers.push(by ? { inst, taps, by } : { inst, taps });
  }
  return song;
}
