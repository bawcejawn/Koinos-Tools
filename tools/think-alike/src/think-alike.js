// The rules of Think Alike: which ten questions a game has, what a link holds, and how alike two people are.
// Nothing here draws, waits or reads the clock, and the same link gives the same game on every phone.
import { QUESTIONS, SETS, idsOf } from './questions.js';

export const ROUNDS = 10;
/** Seconds to pick question `i` (from 0): it speeds up. The very first question has no limit. */
export const secondsFor = (i) => (i ? 5 - Math.floor(i / 3) * 0.5 : Infinity);
/** A pick: the first side, the second side, or out of time. */
export const FIRST = 0, SECOND = 1, MISSED = 2;
const ALL = 3 ** ROUNDS;

/** A game code: one character for the set of questions, then the five of a board name (newBoard() in site/assets/dare.js). */
export const isGame = (game) => /^[0-9a-z]{6}$/.test(game) && parseInt(game[0], 36) < SETS.length;
/** A new game of a kind of questions: mix, food, dream, silly or duo. It uses the newest set of that kind. */
export function gameCode(board, kind = 'mix') {
  const at = SETS.findLastIndex((set) => set.kind === kind);
  if (at < 0) throw new Error('no such kind of questions');
  return at.toString(36) + board;
}
export const kindOf = (game) => SETS[parseInt(game[0], 36)].kind;
/** What to offer after a game: a different kind each time, and back to the mix. */
const NEXT = { mix: 'duo', duo: 'silly', silly: 'food', food: 'dream', dream: 'mix' };
export const nextKind = (kind) => NEXT[kind] ?? 'mix';

/**
 * The ten questions of a game: [{ id, sides: [side, side] }]. Which side comes first is drawn too.
 * `rng` turns the code into numbers from 0 to 1, the same on every phone (rng of site/assets/dare.js).
 */
export function questionsOf(game, rng) {
  if (!isGame(game)) throw new Error('not a game code');
  const next = rng(game);
  const ids = idsOf(SETS[parseInt(game[0], 36)]);
  return Array.from({ length: ROUNDS }, () => {
    const [id] = ids.splice(Math.floor(next() * ids.length), 1);
    const [a, b] = QUESTIONS[id];
    return { id, sides: next() < 0.5 ? [a, b] : [b, a] };
  });
}

/** Of several games (lists of questions), the place of the one with the fewest questions this person saw lately. */
export function freshest(games, seen) {
  const old = new Set(seen);
  const repeats = games.map((questions) => questions.filter((q) => old.has(q.id)).length);
  return repeats.indexOf(Math.min(...repeats));
}

const isPicks = (picks) => Array.isArray(picks) && picks.length === ROUNDS && picks.every((p) => p === FIRST || p === SECOND || p === MISSED);

/** Ten picks as four letters and digits, and back (null for anything else). Not a secret, only not readable at a glance. */
export function writePicks(picks) {
  if (!isPicks(picks)) throw new Error('not ten picks');
  return picks.reduce((n, p) => n * 3 + p, 0).toString(36).padStart(4, '0');
}
export function readPicks(text) {
  if (!/^[0-9a-z]{4}$/.test(text)) return null;
  let n = parseInt(text, 36);
  if (n >= ALL) return null;
  const picks = [];
  for (let i = 0; i < ROUNDS; i += 1) { picks.unshift(n % 3); n = Math.floor(n / 3); }
  return picks;
}

/** What a dare link holds: the game and the first person's picks, plus the second person's once they have played. */
export const fieldsOf = (game, first, second) => [game, writePicks(first), ...(second ? [writePicks(second)] : [])];
/** The fields of a link (readDare) back to { game, first, second }: second is null when nobody has answered. Null for anything else. */
export function readFields(fields) {
  if (!Array.isArray(fields) || fields.length < 2 || fields.length > 3 || !isGame(fields[0])) return null;
  const [first, second = null] = fields.slice(1).map(readPicks);
  return first && (second || fields.length === 2) ? { game: fields[0], first, second } : null;
}

/** One true or false per question. Two people who were both too slow did not agree on anything. */
export const matches = (first, second) => first.map((p, i) => p !== MISSED && p === second[i]);
export const count = (list) => list.filter(Boolean).length;
/** How many matches in a row at the end of the list. */
export const runOf = (list) => list.length - 1 - list.lastIndexOf(false);

const LEVELS = [
  [0, 'Total opposites', 'Not one the same. That is as rare as ten.'],
  [1, 'Chalk and cheese', 'You two never fight over the last slice.'],
  [4, 'Half and half', 'Just enough to argue about.'],
  [6, 'On the same page', 'You could order for each other.'],
  [8, 'Great minds', 'Finishing each other’s sentences yet?'],
  [9, 'One shared brain', 'So close. What happened with that one?'],
  [10, 'Are you twins?', 'Ten out of ten. Stop reading my mind.'],
];
/** The headline for a number of matches: { title, line }. */
export function levelOf(n) {
  const [, title, line] = LEVELS.filter(([from]) => n >= from).at(-1);
  return { title, line };
}

const CARDS = {
  cb: ['🐻', 'Brave Teddy', 'Soft on the outside. First one down the slide.'],
  cs: ['🦦', 'Giggly Otter', 'Floats through life holding snacks.'],
  cn: ['🐨', 'Calm Koala', 'Has a favourite mug, and it is clean.'],
  bc: ['🦁', 'Sofa Lion', 'King of the jungle. After this nap.'],
  bs: ['🦝', 'Midnight Raccoon', 'Had a great idea. It was not a great idea.'],
  bn: ['🦅', 'Sharp Eagle', 'Has a plan, and it involves jumping.'],
  sc: ['🐹', 'Snack Hamster', 'Cheeks full. No regrets.'],
  sb: ['🐒', 'Chaos Monkey', 'Pressed the button to see what it does.'],
  sn: ['🦊', 'Clever Fox', 'Laughs first, and has already won.'],
  nc: ['🦉', 'Wise Owl', 'Knew the answer. Waited politely.'],
  nb: ['🐺', 'Lone Wolf', 'On time, on target, a bit mysterious.'],
  ns: ['🐧', 'Fancy Penguin', 'Dressed up. Still slides on the ice.'],
};
const SNAIL = ['🐌', 'Sleepy Snail', 'Ten questions, no hurry at all.'];
export const ANIMALS = Object.freeze([...Object.values(CARDS), SNAIL].map(([pic]) => pic));
/** The fun card for one person's picks of these questions: their two most picked kinds. A snail when they were too slow every time. */
export function cardOf(questions, picks) {
  const tally = { c: 0, b: 0, s: 0, n: 0 };
  let firstKind = '';
  questions.forEach((q, i) => {
    if (picks[i] === MISSED) return;
    const { kind } = q.sides[picks[i]];
    firstKind ||= kind;
    tally[kind] += 1;
  });
  if (!firstKind) return cardFrom(SNAIL);
  // On a tie, the kind of their very first pick wins, then the order above.
  const [top, next] = Object.keys(tally).sort((x, y) => tally[y] - tally[x] || (y === firstKind) - (x === firstKind));
  return cardFrom(CARDS[top + next]);
}
const cardFrom = ([pic, name, line]) => ({ pic, name, line });

const squares = (list) => list.map((m) => (m ? '🟩' : '⬜')).join('');
/** The messages people send. The link goes after them. */
export const inviteWords = (card) => `I think like a ${card.name} ${card.pic} Do you think like me? Your turn:`;
export const resultWords = (list) => `We matched ${count(list)} of ${ROUNDS} on Think Alike\n${squares(list)}\n`;
