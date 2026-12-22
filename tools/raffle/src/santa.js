// Secret Santa draw (roadmap item 158, a mode of the raffle). No wallet, no sign-up, nothing sent anywhere.
//
// How it stays fair AND private:
//   1. The organizer types the names. The page makes a random secret code and locks the list:
//      fingerprint = SHA-256("koinos-secret-santa v1\nsecret:<code>\n" + the sorted names, one per line).
//      With the fingerprint goes a start block a little in the future. The organizer posts both in the group
//      chat BEFORE that block exists, so nobody (the organizer included) can pick the matches.
//   2. Once the 5 blocks from the start block are irreversible, the matches come from their ids, the
//      fingerprint and the secret: everyone is shuffled with the raffle's unbiased number stream (WinFairly v1
//      stream, see draw.js) and each person gives to the next one in the shuffled circle. Nobody draws
//      themselves, and nobody is left out.
//   3. Each person gets a link that holds only their own match (in the part after #, which browsers never send
//      to a server). Without the secret code nobody can work out the other matches.
//   4. After the party the organizer can share the check link (names + code + start block): anyone then sees
//      every match and that it really came from the posted fingerprint and those blocks.
// Honest limit: the organizer's own page can show every match. The page keeps them folded, and anyone not
// playing can run the draw instead.

import { DECIDING_BLOCKS, canonicalize, checkBlockIds, checkIds, pickIndex, sha256 } from './draw.js';

export const SANTA_SPEC = 'koinos-secret-santa v1';
export const MIN_PEOPLE = 3;
export const MAX_PEOPLE = 200;
export const MAX_NAME = 60;
export const START_DELAY = 60; // about 3 minutes ahead at 3 seconds a block, time to post it; the draw then waits for irreversible
const SECRET = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;

const utf8 = (s) => new TextEncoder().encode(s);
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** The names from a text box: one per line, trimmed, blank lines dropped. Refuses repeats and odd sizes. */
export function readNames(text) {
  const names = String(text ?? '').split(/\r?\n/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (names.length < MIN_PEOPLE) throw new Error(`A Secret Santa needs at least ${MIN_PEOPLE} people.`);
  if (names.length > MAX_PEOPLE) throw new Error(`At most ${MAX_PEOPLE} people in one draw.`);
  const seen = new Set();
  for (const n of names) {
    if (n.length > MAX_NAME) throw new Error(`A name is longer than ${MAX_NAME} characters: shorten it.`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/.test(n)) throw new Error('A name has a hidden or control character in it.');
    const key = n.toLowerCase();
    if (seen.has(key)) throw new Error(`"${n}" is on the list twice. Add something to tell them apart, like "${n} B."`);
    seen.add(key);
  }
  checkIds(names);
  return names;
}

/** A new random secret code: 16 random bytes as 32 hex characters. */
export function newSecret(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(16);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) throw new Error('No random numbers in this browser.');
  return hex(bytes);
}

function checkSecret(secret) {
  if (!SECRET.test(String(secret))) throw new Error('The secret code must be 32 characters 0-9 and a-f.');
  return String(secret);
}

/** The fingerprint the organizer posts: it fixes the names and the secret code without showing either. */
export async function lockSanta(names, secret) {
  const canonical = canonicalize(readNames(names.join('\n')));
  const fingerprint = hex(await sha256(utf8(`${SANTA_SPEC}\nsecret:${checkSecret(secret)}\n${canonical}`)));
  return { canonical, fingerprint };
}

/** The start block: a little after the head block the organizer's page saw at lock time. */
export function santaStart(headHeight) {
  const h = Number(headHeight);
  if (!Number.isSafeInteger(h) || h < 0) throw new Error('Bad block height.');
  return h + START_DELAY;
}

/**
 * Every match, from the names, the secret code, the posted fingerprint and the 5 deciding block ids.
 * Returns { fingerprint, pairs: [{ from, to }] } with pairs in the sorted name order.
 */
export async function drawSanta({ names, secret, fingerprint, blockIds }) {
  const lock = await lockSanta(names, secret);
  if (fingerprint !== undefined && fingerprint !== null && String(fingerprint).toLowerCase() !== lock.fingerprint) {
    throw new Error('These names and this code do not match the posted fingerprint.');
  }
  checkBlockIds(blockIds);
  if (blockIds.length !== DECIDING_BLOCKS) throw new Error('A draw needs the 5 deciding blocks.');
  const seed = await sha256(utf8(`${SANTA_SPEC}\nfingerprint:${lock.fingerprint}\nblock_ids:\n${blockIds.join('\n')}\n`));
  const sorted = lock.canonical.slice(0, -1).split('\n');
  const left = [...sorted];
  const circle = [];
  let counter = 0;
  while (left.length) {
    const { index, next } = await pickIndex(seed, left.length, counter);
    counter = next;
    circle.push(left.splice(index, 1)[0]);
  }
  const to = new Map(circle.map((name, i) => [name, circle[(i + 1) % circle.length]]));
  return { fingerprint: lock.fingerprint, pairs: sorted.map((from) => ({ from, to: to.get(from) })) };
}

// ---------- links ----------
// Everything goes after #, so it never reaches a server. base64url of a small JSON object.

function b64url(text) {
  let bin = '';
  for (const b of utf8(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  if (!/^[A-Za-z0-9_-]{1,20000}$/.test(s)) throw new Error('This link is damaged.');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function checkStart(start) {
  const s = Number(start);
  if (!Number.isSafeInteger(s) || s < 1) throw new Error('Bad start block.');
  return s;
}

/** One person's link: their own name and who they give to, plus what lets them compare with the posted lock. */
export function personLink(pageUrl, { from, to, fingerprint, start }) {
  if (!HASH.test(String(fingerprint))) throw new Error('Bad fingerprint.');
  const body = JSON.stringify({ v: 1, from: String(from), to: String(to), fp: fingerprint, start: checkStart(start) });
  return `${String(pageUrl).split('#')[0].split('?')[0]}?santa=1#santa=${b64url(body)}`;
}

/** The check link the organizer may share after the party: names, secret code and start block. */
export function checkLink(pageUrl, { names, secret, start }) {
  const body = JSON.stringify({ v: 1, names: readNames(names.join('\n')), secret: checkSecret(secret), start: checkStart(start) });
  return `${String(pageUrl).split('#')[0].split('?')[0]}?santa=1#santa-check=${b64url(body)}`;
}

/** Reads a person's link or a check link from the part after #. Returns null when the hash holds neither. */
export function readSantaHash(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const person = params.get('santa');
  const check = params.get('santa-check');
  if (person === null && check === null) return null;
  let data;
  try {
    data = JSON.parse(unb64url(person ?? check));
  } catch {
    throw new Error('This Secret Santa link is damaged. Ask the organizer to copy it again.');
  }
  if (!data || data.v !== 1) throw new Error('This Secret Santa link is from a newer version of this page.');
  if (person !== null) {
    const ok = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_NAME;
    if (!ok(data.from) || !ok(data.to) || !HASH.test(String(data.fp))) throw new Error('This Secret Santa link is damaged.');
    return { kind: 'person', from: data.from, to: data.to, fingerprint: data.fp, start: checkStart(data.start) };
  }
  if (!Array.isArray(data.names)) throw new Error('This check link is damaged.');
  const names = readNames(data.names.join('\n'));
  return { kind: 'check', names, secret: checkSecret(data.secret), start: checkStart(data.start) };
}

/** The message the organizer posts in the group before the start block. */
export function lockMessage({ fingerprint, start, people }) {
  return [
    `Secret Santa for ${people} people, drawn fairly from Koinos blocks.`,
    `Fingerprint: ${fingerprint}`,
    `Start block: ${start}`,
    'Nobody can pick the matches: they come from blocks that do not exist yet. Your own link will show this same fingerprint and start block.',
    'Posted after that block already exists? Then ask for a new draw.',
  ].join('\n');
}
