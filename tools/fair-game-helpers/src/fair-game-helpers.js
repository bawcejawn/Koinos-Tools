// Fair game helpers (item 111): two small tools so a game on Koinos can't be rigged, by the players or by the
// game's own maker. Runs in Node.js 22+ and the browser; no dependencies (SHA-256 from Web Crypto).
//
// 1. Secret moves (commit and reveal). A player locks a move by publishing only its fingerprint:
//    SHA-256("koinos-fair-move v1\n" + code + "\n" + move), where code is 32 random bytes the player keeps.
//    Later they show the move and the code; anyone checks the fingerprint. Nobody can see the move early, and
//    the player can't change it after seeing the others' moves.
// 2. Fair picks from a future block. Agree on a block height that does not exist yet, wait until it is
//    irreversible, then turn its block id into dice rolls or a pick from a list. Nobody knows the id in advance.
//    The numbers come from the same bias-free stream as the raffle (tools/raffle/src/draw.js, WinFairly v1),
//    seeded with SHA-256("koinos-fair-pick v1\n" + label + "\n" + block id), so each game label gets its own numbers.
//
// The only chain read is one block id (block_store.get_blocks_by_height) through the kit's read-only client.
// The secret move code is a game value, not a wallet key: it can't move coins.

import { sha256, pickIndex } from '../../raffle/src/draw.js';

export const MOVE_SPEC = 'koinos-fair-move v1';
export const PICK_SPEC = 'koinos-fair-pick v1';
export const MIN_DELAY_BLOCKS = 20; // about a minute ahead, at 3 seconds a block
export const MAX_ROLLS = 100;
export const MAX_SIDES = 1_000_000;
export const MAX_MOVE_LENGTH = 500;
export const MAX_LABEL_LENGTH = 100;
const HEX64 = /^[0-9a-f]{64}$/;
const BLOCK_ID = /^0x[0-9a-f]{4,128}$/;

const utf8 = (text) => new TextEncoder().encode(text);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

function checkText(name, value, max) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`The ${name} is empty.`);
  if (value.length > max) throw new Error(`The ${name} is longer than ${max} characters.`);
  return value;
}

/** A fresh random code for a secret move: 64 hex characters (32 bytes from crypto.getRandomValues). */
export function newMoveCode(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  return hex(random(32));
}

function checkCode(code) {
  const c = String(code ?? '').trim().toLowerCase();
  if (!HEX64.test(c)) throw new Error('The move code must be 64 characters, 0-9 and a-f.');
  return c;
}

/** The fingerprint to publish for a move. move: any text (like "rock"); code: from newMoveCode(). */
export async function lockMove(move, code) {
  checkText('move', move, MAX_MOVE_LENGTH);
  const c = checkCode(code);
  return hex(await sha256(utf8(`${MOVE_SPEC}\n${c}\n${move}`)));
}

/** Does this move and code match the fingerprint published earlier? true or false (throws only on bad input). */
export async function checkMove(fingerprint, move, code) {
  const f = String(fingerprint ?? '').trim().toLowerCase();
  if (!HEX64.test(f)) throw new Error('The fingerprint must be 64 characters, 0-9 and a-f.');
  return (await lockMove(move, code)) === f;
}

/** The text a player shares to reveal: one line each, easy to paste back into checkMove. */
export const revealText = ({ fingerprint, move, code }) => `fingerprint: ${fingerprint}\nmove: ${move}\ncode: ${code}`;

/** Reads a pasted reveal back: { fingerprint, move, code }; missing lines are ''. */
export function readReveal(text) {
  const out = { fingerprint: '', move: '', code: '' };
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s*(fingerprint|move|code):\s?(.*)$/.exec(line.replace(/\r$/, ''));
    if (m && !out[m[1]]) out[m[1]] = m[1] === 'move' ? m[2] : m[2].trim();
  }
  return out;
}

/** The height to agree on now: at least MIN_DELAY_BLOCKS after the newest block, so its id can't be known yet. */
export function pickHeight(headHeight, delay = MIN_DELAY_BLOCKS) {
  const h = Number(headHeight);
  if (!Number.isSafeInteger(h) || h < 0) throw new Error('Bad block height.');
  if (!Number.isSafeInteger(delay) || delay < MIN_DELAY_BLOCKS) throw new Error(`Pick a block at least ${MIN_DELAY_BLOCKS} blocks ahead.`);
  return h + delay;
}

function checkLabel(label) {
  checkText('game name', label, MAX_LABEL_LENGTH);
  if (/[\r\n]/.test(label)) throw new Error('The game name has a newline in it.');
  return label;
}

async function seedFor(blockId, label) {
  const id = String(blockId ?? '').trim().toLowerCase();
  if (!BLOCK_ID.test(id)) throw new Error('The block id must look like 0x... (from a block explorer or the node).');
  checkLabel(label);
  return sha256(utf8(`${PICK_SPEC}\n${label}\n${id}`));
}

/** Dice from a block: `count` rolls of a `sides`-sided die, each 1..sides, the same for everyone. */
export function checkDice({ sides = 6, count = 1, label = 'dice' } = {}) {
  if (!Number.isSafeInteger(sides) || sides < 2 || sides > MAX_SIDES) throw new Error(`A die needs 2 to ${MAX_SIDES.toLocaleString('en-US')} sides.`);
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_ROLLS) throw new Error(`Roll 1 to ${MAX_ROLLS} dice.`);
  checkLabel(label);
  return { sides, count, label };
}

export async function rollDice(blockId, options = {}) {
  const { sides, count, label } = checkDice(options);
  const seed = await seedFor(blockId, label);
  const rolls = [];
  let counter = 0;
  for (let i = 0; i < count; i += 1) {
    const { index, next } = await pickIndex(seed, sides, counter);
    counter = next;
    rolls.push(index + 1);
  }
  return rolls;
}

/** A fair order of a list from a block: everyone gets the same order. Pick the first N for N winners. */
export async function shuffleFromBlock(blockId, items, { label = 'pick' } = {}) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('The list is empty.');
  if (items.length > 100_000) throw new Error('The list has more than 100,000 items.');
  const seed = await seedFor(blockId, label);
  const left = [...items];
  const out = [];
  let counter = 0;
  while (left.length) {
    const { index, next } = await pickIndex(seed, left.length, counter);
    counter = next;
    out.push(left.splice(index, 1)[0]);
  }
  return out;
}

/**
 * Reads one block's id through the kit's reader, only once it is irreversible (until then it could still be
 * replaced). Returns { ready: true, height, id } or { ready: false, height, blocksLeft }.
 */
export async function readBlockId(reader, height) {
  const h = Number(height);
  if (!Number.isSafeInteger(h) || h < 1) throw new Error('Bad block height.');
  const head = await reader.headInfo();
  if (head.lastIrreversible < h) return { ready: false, height: h, blocksLeft: h - head.lastIrreversible };
  const r = await reader.call('block_store.get_blocks_by_height', {
    head_block_id: head.id, ancestor_start_height: String(h), num_blocks: 1, return_block: false, return_receipt: false,
  });
  const item = Array.isArray(r?.block_items) ? r.block_items[0] : null;
  const id = String(item?.block_id ?? '');
  if (!BLOCK_ID.test(id) || Number(item?.block_height) !== h) throw new Error('The node sent the wrong block.');
  return { ready: true, height: h, id };
}
