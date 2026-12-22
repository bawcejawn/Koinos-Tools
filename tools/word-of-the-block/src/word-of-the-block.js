// Word of the block (item 124): a daily five-letter word, picked by the chain. Runs in Node.js 22+ and the browser.
//
// The word for UTC day D is picked from WORDS by the id of the LAST block of day D-1: that block is made the day
// before, nobody can know its id in advance, and once it is irreversible nobody can change it. Anyone can check the
// pick: answerFor(block id). Until a block of day D is irreversible (a few minutes after midnight UTC) the word is
// still being locked.
//
// READ ONLY: blocks are read through the starter kit's client (tools/kit/src/chain-read.js). Guesses are free and
// stay in the browser; nothing is signed or sent.

export const STORE_KEY = 'koinos-tools.word-of-the-block.v1';
export const DAY_MS = 86_400_000;
export const BLOCK_MS = 3_000;
export const LENGTH = 5;
export const TRIES = 6;
export const PICK = 'koinos-word v1';
const MAX_READS = 48;

// The answers: plain, kid-safe, everyday words (no names, no crude words). Changing this list changes every day's
// word, so add words only at the end, and only with a new PICK version.
export const WORDS = Object.freeze([
  'apple', 'baker', 'beach', 'bread', 'brick', 'brush', 'candy', 'chair', 'chalk', 'charm', 'chess', 'cloud', 'coins',
  'crane', 'crumb', 'dance', 'daisy', 'dream', 'eagle', 'earth', 'field', 'flame', 'flour', 'flute', 'frost', 'fruit',
  'giant', 'globe', 'grape', 'grass', 'heart', 'honey', 'horse', 'house', 'jelly', 'juice', 'lemon',
  'light', 'lunch', 'magic', 'maple', 'match', 'melon', 'money', 'month', 'mouse', 'music', 'night', 'ocean', 'olive',
  'onion', 'paint', 'paper', 'party', 'peach', 'pearl', 'piano', 'pilot', 'pizza', 'plant', 'plate', 'plaza', 'point',
  'pound', 'queen', 'quiet', 'radio', 'river', 'robot', 'rocks', 'round', 'salad', 'sauce', 'scale', 'shape', 'sheep',
  'shell', 'shine', 'skate', 'sleep', 'smile', 'snack', 'snake', 'space', 'spoon', 'sport', 'stamp', 'stand', 'start',
  'steam', 'stone', 'store', 'storm', 'story', 'sugar', 'sunny', 'table', 'tiger', 'toast', 'token', 'tower', 'track',
  'train', 'treat', 'truck', 'tulip', 'uncle', 'unity', 'valid', 'video', 'voice', 'wagon', 'watch', 'water', 'whale',
  'wheat', 'wheel', 'world', 'yeast', 'zebra', 'block', 'chain', 'proof', 'nonce', 'miner', 'stake', 'trade', 'price',
  'value', 'audit', 'smart', 'build', 'craft', 'debug', 'input', 'logic', 'level', 'badge', 'bonus', 'quest', 'score',
  'swaps', 'vault', 'claim', 'drops', 'gifts', 'bagel', 'cream', 'donut', 'grain', 'spice', 'scone', 'cocoa',
  'berry', 'mango', 'basil', 'chili', 'curry', 'feast', 'brave', 'clear', 'early', 'fresh', 'happy', 'lucky', 'merry',
  'proud', 'quick', 'ready', 'sharp', 'solid', 'sweet', 'swift', 'whole', 'young', 'bloom', 'cliff', 'coast', 'creek',
  'delta', 'dunes', 'grove', 'hills', 'islet', 'lakes', 'marsh', 'moose', 'otter', 'panda', 'robin', 'stork',
  'trout', 'koala', 'llama', 'bison', 'camel', 'goose', 'lemur', 'raven', 'shark', 'squid', 'crown', 'flags', 'glass',
  'lamps', 'novel', 'opera', 'poems', 'rhyme', 'tales', 'words', 'write', 'learn', 'teach', 'study', 'think',
  'solve', 'count', 'equal', 'graph', 'ratio', 'adder', 'pixel', 'cable', 'frame', 'serve', 'cache', 'query',
]);

/** The answers the game picks from (tests check every one is five plain letters and none is listed twice). */
export const ANSWERS = WORDS;

/** The UTC day number of a time (ms). */
export const dayOf = (ms) => Math.floor(Number(ms) / DAY_MS);
/** A day number as YYYY-MM-DD. */
export const dateOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const hexBytes = (id) => {
  const h = String(id ?? '').replace(/^0x/i, '');
  if (!/^([0-9a-f]{2})+$/i.test(h)) throw new TypeError('a block id is hex');
  return Uint8Array.from(h.match(/../g), (x) => Number.parseInt(x, 16));
};

/** The answer a block id picks: sha256("koinos-word v1" ++ id bytes), first 4 bytes big endian, mod the answers. */
export async function answerFor(blockId) {
  const id = hexBytes(blockId);
  const tag = new TextEncoder().encode(PICK);
  const msg = new Uint8Array(tag.length + id.length);
  msg.set(tag, 0);
  msg.set(id, tag.length);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', msg));
  const n = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  return ANSWERS[n % ANSWERS.length];
}

/**
 * Colours for one guess, like the paper game: 'right' (right letter, right place), 'near' (in the word, another
 * place) or 'no'. A letter counts as near only as many times as it is left over in the answer.
 */
export function score(guess, answer) {
  const g = String(guess).toLowerCase();
  const a = String(answer).toLowerCase();
  if (!/^[a-z]{5}$/.test(g) || !/^[a-z]{5}$/.test(a)) throw new TypeError('five letters a to z');
  const out = Array(LENGTH).fill('no');
  const left = {};
  for (let i = 0; i < LENGTH; i += 1) {
    if (g[i] === a[i]) out[i] = 'right';
    else left[a[i]] = (left[a[i]] ?? 0) + 1;
  }
  for (let i = 0; i < LENGTH; i += 1) {
    if (out[i] !== 'right' && left[g[i]] > 0) {
      out[i] = 'near';
      left[g[i]] -= 1;
    }
  }
  return out;
}

/** A guess typed by a person -> five lower-case letters, or an Error with plain words. */
export function readGuess(text) {
  const g = String(text ?? '').trim().toLowerCase();
  if (!/^[a-z]*$/.test(g)) return new Error('Letters A to Z only.');
  if (g.length !== LENGTH) return new Error('Five letters, please.');
  return g;
}

// ---------- finding the day's block ----------

async function blockAt(reader, headId, height) {
  const r = await reader.call('block_store.get_blocks_by_height', {
    head_block_id: headId, ancestor_start_height: height, num_blocks: 1, return_block: true, return_receipt: false,
  });
  const item = r?.block_items?.[0];
  const time = Number(item?.block?.header?.timestamp);
  const id = item?.block_id ?? item?.block?.id;
  if (!Number.isFinite(time) || typeof id !== 'string' || Number(item?.block_height ?? item?.block?.header?.height) !== height) {
    throw new Error('The node sent back a block this page cannot read.');
  }
  return { height, id, time, previous: item.block.header.previous ?? null };
}

/**
 * The block that picks day `day`'s word: the last block of the day before, found by its first block of `day`.
 * Returns { ready: true, seed: { height, id, time }, first: { height, time } } or { ready: false, why } (the day has
 * not started on the chain, or its first block is not irreversible yet). reader: createReader(...) from the kit.
 */
export async function findDayBlock(reader, day) {
  const start = day * DAY_MS;
  const head = await reader.headInfo();
  if (!head.id) throw new Error('The node did not give its latest block.');
  if (head.time < start) return { ready: false, why: 'not-started' };
  let reads = 0;
  const at = async (h) => {
    reads += 1;
    if (reads > MAX_READS) throw new Error('Could not find the day\'s first block (too many reads).');
    return blockAt(reader, head.id, h);
  };
  // first block with time >= start lies in (lo, hi]: lo's time < start, hi's time >= start
  let hi = head.height;
  let guess = Math.max(1, Math.min(head.height, head.height - Math.floor((head.time - start) / BLOCK_MS)));
  let lo = 0;
  let b = await at(guess);
  if (b.time >= start) {
    hi = guess;
    let step = 64;
    lo = Math.max(0, guess - step);
    while (lo > 0 && (await at(lo)).time >= start) {
      hi = lo;
      step *= 4;
      lo = Math.max(0, lo - step);
    }
  } else {
    lo = guess;
    let step = 64;
    let up = Math.min(head.height, guess + step);
    while ((b = await at(up)).time < start) {
      lo = up;
      if (up === head.height) return { ready: false, why: 'not-started' };
      step *= 4;
      up = Math.min(head.height, up + step);
    }
    hi = up;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await at(mid)).time >= start) hi = mid;
    else lo = mid;
  }
  if (hi > head.lastIrreversible) return { ready: false, why: 'locking', first: { height: hi } };
  const first = await at(hi);
  const seed = await at(hi - 1);
  if (seed.time >= start || first.time < start || (first.previous && first.previous !== seed.id)) {
    throw new Error('The node sent back blocks that don\'t fit together.');
  }
  return { ready: true, seed: { height: seed.height, id: seed.id, time: seed.time }, first: { height: first.height, time: first.time } };
}

// ---------- a day's game and the streak ----------

/** A new game for a day. */
export const newGame = (day) => ({ day, guesses: [], done: false, won: false });

/** Adds a guess. Returns { game, error } (error: plain words, game unchanged). */
export function play(game, text, answer) {
  if (game.done) return { game, error: 'Today\'s game is over. Come back tomorrow.' };
  const g = readGuess(text);
  if (g instanceof Error) return { game, error: g.message };
  if (game.guesses.includes(g)) return { game, error: 'You tried that word already.' };
  const guesses = [...game.guesses, g];
  const won = g === answer;
  return { game: { ...game, guesses, won, done: won || guesses.length >= TRIES }, error: null };
}

/**
 * The saved record from text (localStorage): { streak, best, lastDay, games: { [day]: game } }, keeping the last
 * 14 days. Anything broken gives an empty record.
 */
export function readRecord(text) {
  const empty = { v: 1, streak: 0, best: 0, lastDay: null, games: {} };
  let r;
  try { r = JSON.parse(text); } catch { return empty; }
  if (!r || r.v !== 1 || !Number.isInteger(r.streak) || !Number.isInteger(r.best) || r.streak < 0 || r.best < r.streak) return empty;
  if (r.lastDay !== null && !Number.isInteger(r.lastDay)) return empty;
  const games = {};
  for (const [k, g] of Object.entries(r.games ?? {}).slice(-14)) {
    const day = Number(k);
    if (!Number.isInteger(day) || !g || !Array.isArray(g.guesses) || g.guesses.length > TRIES) continue;
    if (!g.guesses.every((x) => typeof x === 'string' && /^[a-z]{5}$/.test(x))) continue;
    games[day] = { day, guesses: [...g.guesses], done: Boolean(g.done), won: Boolean(g.won) };
  }
  return { v: 1, streak: r.streak, best: r.best, lastDay: r.lastDay, games };
}

/** The record after a finished game on its day: a win the day after the last win grows the streak. */
export function record(rec, game) {
  const games = { ...rec.games, [game.day]: game };
  const keep = Object.keys(games).map(Number).sort((a, b) => a - b).slice(-14);
  const trimmed = Object.fromEntries(keep.map((d) => [d, games[d]]));
  if (!game.done || rec.lastDay === game.day) return { ...rec, games: trimmed };
  let streak = 0;
  if (game.won) streak = rec.lastDay === game.day - 1 ? rec.streak + 1 : 1;
  return { v: 1, streak, best: Math.max(rec.best, streak), lastDay: game.day, games: trimmed };
}

/** The streak that still counts on `today` (0 once a day was missed). */
export const liveStreak = (rec, today) => (rec.lastDay !== null && today - rec.lastDay <= 1 ? rec.streak : 0);

/** The best mark each letter has so far, for the letter keys: { a: 'right' | 'near' | 'no' }. */
export function keyMarks(guesses, answer) {
  const rank = { no: 0, near: 1, right: 2 };
  const out = {};
  for (const g of guesses) {
    score(g, answer).forEach((m, i) => { if (!(g[i] in out) || rank[m] > rank[out[g[i]]]) out[g[i]] = m; });
  }
  return out;
}

/** How many of the saved wins took 1, 2, ... TRIES guesses. */
export function winCounts(rec) {
  const out = Array(TRIES).fill(0);
  for (const g of Object.values(rec.games)) if (g.won && g.guesses.length) out[g.guesses.length - 1] += 1;
  return out;
}

/** The share line: squares only, never the letters. */
export function shareLine(game, answer) {
  const rows = game.guesses.map((g) => score(g, answer).map((c) => ({ right: '🟩', near: '🟨', no: '⬜' })[c]).join(''));
  return `Word of the block ${dateOf(game.day)}: ${game.won ? game.guesses.length : 'X'}/${TRIES}\n${rows.join('\n')}\nhttps://koinos-tools.pages.dev/word-of-the-block/`;
}
