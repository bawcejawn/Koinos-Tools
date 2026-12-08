// Provably fair draw: pick winners from an entry list with future Koinos blocks, so nobody (not even the host)
// can choose who wins, and anyone can check the result. Written from the public WinFairly v1 draw spec
// (github.com/bawcejawn/WinFairly, docs/DRAW_SPEC.md), so a draw made here gives the same winner, alternates,
// hashes and seed as WinFairly's own code for the same inputs (tests check its published vectors).
//
// Added here, as a superset: more than one winner. The picks simply go on along the same number stream, so the
// first pick is always the WinFairly v1 winner; with 1 winner the result is exactly WinFairly v1's.
//
// No dependencies: SHA-256 from Web Crypto, in Node 22+ and in the browser. Nothing here talks to a node.

export const SPEC_VERSION = 'WinFairly v1';
export const START_DELAY_BLOCKS = 200; // T = H + 200: about 10 minutes at 3 seconds a block
export const DECIDING_BLOCKS = 5;
export const ALTERNATES = 2;
export const MAX_WINNERS = 100;
export const MAX_ENTRIES = 1_000_000;
export const MAX_ID_LENGTH = 200;
const HASH = /^[0-9a-f]{64}$/;
const BLOCK_ID = /^0x[0-9a-f]{4,128}$/;

const utf8 = (text) => new TextEncoder().encode(text);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

// Checks entry ids as the spec asks: non-empty strings, no newline or carriage return, all different
// (exactly: "Alice" and "alice" are two ids). Throws in plain words.
export function checkIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('The entry list is empty: a draw needs at least one entry.');
  if (ids.length > MAX_ENTRIES) throw new Error(`The entry list has more than ${MAX_ENTRIES.toLocaleString('en-US')} entries.`);
  const seen = new Set();
  const dupes = [];
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0) throw new Error('An entry is empty.');
    if (/[\r\n]/.test(id)) throw new Error('An entry has a newline in it.');
    if (id.length > MAX_ID_LENGTH) throw new Error(`An entry is longer than ${MAX_ID_LENGTH} characters.`);
    if (seen.has(id)) dupes.push(id);
    seen.add(id);
  }
  if (dupes.length) {
    const shown = [...new Set(dupes)].slice(0, 3).join(', ');
    throw new Error(`Duplicate entries: ${shown}${dupes.length > 3 ? ' and more' : ''}. Each entry must be different (give each ticket its own name, like alice-1, alice-2).`);
  }
  return ids;
}

// Text typed or loaded from a file -> entry ids: one per line; spaces at both ends and empty lines are dropped.
export function parseEntries(text) {
  const ids = String(text ?? '').split('\n').map((line) => line.replace(/\r$/, '').trim()).filter((line) => line.length > 0);
  return checkIds(ids);
}

// Sorted (JavaScript's default UTF-16 order), a newline after every id, the last one too.
export function canonicalize(ids) {
  checkIds(ids);
  return `${[...ids].sort().join('\n')}\n`;
}

export async function hashEntries(ids) {
  const canonical = canonicalize(ids);
  return { canonical, hashHex: hex(await sha256(utf8(canonical))) };
}

export function startHeight(lockHeight) {
  const h = Number(lockHeight);
  if (!Number.isSafeInteger(h) || h < 0) throw new Error('Bad block height.');
  return h + START_DELAY_BLOCKS;
}

export function checkBlockIds(blockIds) {
  if (!Array.isArray(blockIds) || blockIds.length !== DECIDING_BLOCKS) throw new Error(`A draw needs exactly ${DECIDING_BLOCKS} block ids.`);
  for (const id of blockIds) if (typeof id !== 'string' || !BLOCK_ID.test(id)) throw new Error('A block id is not in the form 0x....');
  return blockIds;
}

export function seedText(hashHex, blockIds) {
  if (!HASH.test(String(hashHex))) throw new Error('The entry list fingerprint must be 64 characters 0-9 and a-f.');
  checkBlockIds(blockIds);
  return `${SPEC_VERSION}\nentry_list_hash:${hashHex}\nblock_ids:\n${blockIds.join('\n')}\n`;
}

// The number stream: SHA-256("WinFairly v1 stream\n" || seed || counter as 4 bytes big-endian), first 4 bytes.
export async function streamWord(seed, counter) {
  const prefix = utf8(`${SPEC_VERSION} stream\n`);
  const input = new Uint8Array(prefix.length + seed.length + 4);
  input.set(prefix, 0);
  input.set(seed, prefix.length);
  new DataView(input.buffer).setUint32(prefix.length + seed.length, counter, false);
  const block = await sha256(input);
  return new DataView(block.buffer).getUint32(0, false);
}

// An index in 0..n-1 with no modulo bias: numbers at or above floor(2^32 / n) * n are thrown away.
export async function pickIndex(seed, n, counter, word = streamWord) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 2 ** 32) throw new Error('Bad pool size.');
  const limit = Math.floor(2 ** 32 / n) * n;
  for (let c = counter; ; c += 1) {
    if (c > 0xffffffff) throw new Error('The number stream ran out.');
    const x = await word(seed, c);
    if (x < limit) return { index: x % n, next: c + 1 };
  }
}

/**
 * The draw. ids: the entry list; blockIds: the 5 deciding block ids, earliest first; publishedHash: the
 * fingerprint the host published before the blocks existed (the list must match it); winners: how many winners
 * were announced (1 = exactly WinFairly v1). Returns the picks in order: winners first, then 2 alternates.
 */
export async function draw({ ids, blockIds, publishedHash = null, winners = 1 }) {
  if (!Number.isSafeInteger(winners) || winners < 1 || winners > MAX_WINNERS) throw new Error(`Winners must be a whole number from 1 to ${MAX_WINNERS}.`);
  const { canonical, hashHex } = await hashEntries(ids);
  if (publishedHash !== null && publishedHash !== undefined && String(publishedHash).toLowerCase() !== hashHex) {
    throw new Error('This entry list does not match the published fingerprint: it is not the list that was locked.');
  }
  const seed = await sha256(utf8(seedText(hashHex, blockIds)));
  const remaining = canonical.slice(0, -1).split('\n');
  const want = Math.min(winners + ALTERNATES, remaining.length);
  const picks = [];
  let counter = 0;
  while (picks.length < want) {
    const { index, next } = await pickIndex(seed, remaining.length, counter);
    counter = next;
    picks.push(remaining.splice(index, 1)[0]);
  }
  return {
    spec: SPEC_VERSION,
    entries: canonical.length ? canonical.split('\n').length - 1 : 0,
    canonical,
    hashHex,
    blockIds: [...blockIds],
    seedHex: hex(seed),
    picks,
    winners: picks.slice(0, winners),
    alternates: picks.slice(winners),
  };
}

// ---------- free-entry rules the host publishes with the draw ----------

export const RULE_LIMIT = 160;

function oneLine(value, label) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error(`${label}: type a short line.`);
  if (text.length > RULE_LIMIT) throw new Error(`${label}: keep it under ${RULE_LIMIT} characters.`);
  if (/[<>]/.test(text)) throw new Error(`${label}: leave out < and >.`);
  if (/https?:|www\./i.test(text)) throw new Error(`${label}: leave web links out of the rules. The draw post already has the check link.`);
  return text;
}

/**
 * Plain official rules for a free giveaway. Refuses a paid entry. Not legal advice:
 * the text says so, so a host with a valuable prize still asks a lawyer.
 */
export function officialRulesText({ prize, host, who, how, free }) {
  if (!free) throw new Error('Tick “Entry is free” before you lock the list. This page is only for free giveaways.');
  const fields = {
    prize: oneLine(prize, 'Prize'),
    host: oneLine(host, 'Host'),
    who: oneLine(who, 'Who may enter'),
    how: oneLine(how, 'How to enter'),
  };
  return [
    'Official rules (plain words)',
    'Entry is free. You do not buy anything, pay anyone, or hold a token to enter.',
    `Prize: ${fields.prize}`,
    `Host: ${fields.host}`,
    `Who may enter: ${fields.who}`,
    `How to enter: ${fields.how}`,
    'No purchase necessary. Buying something does not give you a better chance.',
    'Winners come from future Koinos blocks after this list is published. Anyone can press Draw and check.',
    'This is a plain template, not legal advice. If the prize is worth real money, have a lawyer read it before you post.',
  ].join('\n');
}

// ---------- what the host publishes, and the link to check it ----------

export function checkAnnouncement({ hash, start, winners }) {
  if (!HASH.test(String(hash ?? ''))) throw new Error('The fingerprint must be 64 characters 0-9 and a-f.');
  const t = Number(start);
  if (!Number.isSafeInteger(t) || t < START_DELAY_BLOCKS) throw new Error('The start block must be a whole number.');
  const w = Number(winners);
  if (!Number.isSafeInteger(w) || w < 1 || w > MAX_WINNERS) throw new Error(`Winners must be a whole number from 1 to ${MAX_WINNERS}.`);
  return { hash: String(hash), start: t, winners: w };
}

export function announcementText({ hash, start, winners, entries, networkLabel, link, startTime, rules = '' }) {
  const when = Number.isFinite(startTime) ? ` (about ${new Date(startTime).toUTCString()})` : '';
  const lines = [
    `Raffle draw on ${networkLabel} (${SPEC_VERSION} method)`,
    `Entries: ${entries}`,
    `Entry list fingerprint (SHA-256): ${hash}`,
    `Winners: ${winners}, plus ${ALTERNATES} alternates`,
    `Deciding blocks: the ${DECIDING_BLOCKS} blocks from height ${start}${when}`,
    `Check it yourself: ${link}`,
  ];
  if (rules) lines.push('', String(rules));
  return lines.join('\n');
}

export function resultText(r, { start, heights, networkLabel }) {
  const lines = [
    `Raffle result on ${networkLabel} (${r.spec} method)`,
    `Entries: ${r.entries}, fingerprint ${r.hashHex}`,
    `Deciding blocks from height ${start}:`,
    ...r.blockIds.map((id, i) => `  ${heights[i]}: ${id}`),
    `Seed: ${r.seedHex}`,
    ...r.winners.map((w, i) => (r.winners.length === 1 ? `Winner: ${w}` : `Winner ${i + 1}: ${w}`)),
    ...r.alternates.map((a, i) => `Alternate ${i + 1}: ${a}`),
  ];
  return lines.join('\n');
}
