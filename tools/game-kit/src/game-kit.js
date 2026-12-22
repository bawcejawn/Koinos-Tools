// Game kit: read one game contract (koinos-tools-game-kit/2) and put it in plain words. Runs in Node.js 22+ and in
// the browser. READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js), which
// refuses anything that writes, and every answer is decoded with fixed code here (no ABI from the chain).
//
// One game contract keeps daily check-ins and streaks, badges and top-10 leaderboards for every wallet that plays.
// Building, deploying and sending (signed in the person's own wallet) is in ./send.js.

import { addressBytes, base58Encode, bytesField, bytesToBase64url, concatBytes, readFields, uint64Field } from '../../kit/src/chain-read.js';
import { readerSetupProof } from '../../kit/src/setup-proof.js';
import { ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-game-kit/2';
// SHA-256 of every game kit build this repo published -> template name (the newest = contract/wasm.sha256).
// The /1 builds (6ba86057…, a2b539e8…, no saved set-up) were never cleared for mainnet and are no longer accepted.
export const TEMPLATE_CODE = Object.freeze({
  '18e30f002a76c8db9f6accb9715343c7f7b45e78ccb191991dafd715c4c5320e': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const DAY_MS = 86_400_000;
export const BOARD_SIZE = 10;
export const STREAK_MARKS = Object.freeze([3, 7, 30, 100]); // badges 1 to 4
export const MAX_BADGE = 63;

/** The UTC day number the contract uses for a time (ms). */
export const dayOf = (ms) => Math.floor(Number(ms) / DAY_MS);
/** A week board number (UTC weeks since 1970, starting Thursday 1 Jan 1970): one simple way to pick boards. */
export const weekBoard = (ms) => BigInt(Math.floor(Number(ms) / (7 * DAY_MS)));

const big = (f, n) => (typeof f[n]?.[0] === 'bigint' ? f[n][0] : 0n);
const text = (f, n) => (f[n]?.[0] instanceof Uint8Array ? new TextDecoder().decode(f[n][0]) : '');
const addr = (f, n) => {
  const b = f[n]?.[0];
  if (!(b instanceof Uint8Array) || b.length === 0) return '';
  if (b.length !== 25) throw new Error('The node sent back an address this tool cannot read.');
  return base58Encode(b);
};
/** Text from the chain made safe to show: plain characters only, cut to max. */
export const plain = (s, max = 60) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

// ---------- decoding (fixed code, field numbers from contract/messages.js) ----------

export function decodeSettings(bytes) {
  const f = readFields(bytes);
  return {
    name: text(f, 1), owner: addr(f, 2), pendingOwner: addr(f, 3), template: text(f, 4), ownerScores: big(f, 5) !== 0n, players: big(f, 6), maxScore: big(f, 7),
    setupTransaction: f[8]?.[0] instanceof Uint8Array ? bytesToBase64url(f[8][0]) : '', setupHeight: big(f, 9),
  };
}

export function decodePlayer(bytes) {
  const f = readFields(bytes);
  return {
    checkins: big(f, 1), streak: Number(big(f, 2)), bestStreak: Number(big(f, 3)), lastDay: Number(big(f, 4)),
    firstDay: Number(big(f, 5)), badges: big(f, 6),
  };
}

export function decodeEntry(bytes) {
  const f = readFields(bytes);
  return { player: addr(f, 1), score: big(f, 2), at: Number(big(f, 3)) };
}

export function decodeBoard(bytes) {
  const f = readFields(bytes);
  return { board: big(f, 1), entries: (f[2] ?? []).map(decodeEntry) };
}

export function decodeBadges(bytes) {
  const f = readFields(bytes);
  return (f[1] ?? []).map((b) => {
    const g = readFields(b);
    return { id: Number(big(g, 1)), name: text(g, 2) };
  });
}

/** Badge numbers set in a player's badges (BigInt bit mask), lowest first. */
export function badgeIds(mask) {
  const out = [];
  for (let id = 1; id <= MAX_BADGE; id += 1) if ((BigInt(mask) >> BigInt(id)) & 1n) out.push(id);
  return out;
}

// ---------- reading ----------

/**
 * Checks the address runs a game kit build published here, put on the chain sealed, and set up from a clean start
 * (its set-up transaction is read back from the chain: tools/kit/src/setup-proof.js); reads its settings.
 * Returns { ok: true, settings, codeSha256 } or { ok: false, reason } (unread: true = the node did not answer).
 */
export async function readGame(reader, address) {
  await addressBytes(address);
  const code = await reader.contractCode(address);
  if (!code.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  if (!TEMPLATE_CODE[code.codeSha256]) return { ok: false, codeSha256: code.codeSha256, reason: 'This contract is not a game kit build published by Koinos Tools.' };
  const s = code.switches;
  if (!s.authorizesCallContract || !s.authorizesTransactionApplication || !s.authorizesUploadContract) {
    return { ok: false, codeSha256: code.codeSha256, reason: 'This game was not put on the chain the sealed way: its key could still change it. Don\'t trust its boards.' };
  }
  const settings = decodeSettings(await reader.readContract(address, ENTRY.get_settings));
  if (!settings.owner) return { ok: false, codeSha256: code.codeSha256, reason: 'This game was never set up.' };
  const proof = await readerSetupProof(reader, address, settings, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  if (!proof.ok) return { ok: false, codeSha256: code.codeSha256, unread: Boolean(proof.unread), reason: proof.unread ? proof.reason : `${proof.reason} Don't trust this game.` };
  return { ok: true, codeSha256: code.codeSha256, settings };
}

export async function readPlayer(reader, game, player) {
  const p = await addressBytes(player);
  return decodePlayer(await reader.readContract(game, ENTRY.get_player, bytesField(1, p)));
}

export async function readBoard(reader, game, board) {
  return decodeBoard(await reader.readContract(game, ENTRY.get_board, uint64Field(1, board)));
}

export async function readScore(reader, game, board, player) {
  const p = await addressBytes(player);
  return decodeEntry(await reader.readContract(game, ENTRY.get_score, concatBytes(uint64Field(1, board), bytesField(2, p))));
}

export async function readBadges(reader, game) {
  return decodeBadges(await reader.readContract(game, ENTRY.get_badges));
}

// ---------- plain words ----------

/**
 * A player's day in plain words. today: the chain's UTC day number now.
 * Returns { canCheckIn, streakAlive, says }.
 */
export function describePlayer(p, today) {
  if (p.checkins === 0n) return { canCheckIn: true, streakAlive: false, says: 'Never checked in here. The first check-in starts a 1-day streak.' };
  const canCheckIn = today > p.lastDay;
  const streakAlive = today - p.lastDay <= 1;
  let says;
  if (!canCheckIn) says = `Checked in today: ${p.streak}-day streak. Come back tomorrow (UTC) to make it ${p.streak + 1}.`;
  else if (streakAlive) says = `Check in today to keep the ${p.streak}-day streak going.`;
  else says = `The ${p.streak}-day streak ended (missed a day). The next check-in starts again at 1.`;
  const next = STREAK_MARKS.find((m) => m > p.streak);
  if (next && streakAlive) says += ` ${next - p.streak} more day${next - p.streak === 1 ? '' : 's'} in a row for the ${next}-day badge.`;
  return { canCheckIn, streakAlive, says };
}

/** Who posts scores, in plain words. */
export function scoreRule(settings) {
  const rule = settings.ownerScores
    ? 'Only the game\'s owner posts scores, after checking them, so the board can be trusted as much as the owner.'
    : 'Each player posts their own score. Nobody checks them, so treat the board as just for fun (the owner can take a cheat off).';
  return settings.maxScore > 0n ? `${rule} Highest score: ${settings.maxScore}.` : rule;
}

export { ENTRY };
