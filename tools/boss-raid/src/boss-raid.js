// Boss raid: read one raid contract (koinos-tools-boss-raid/1) and put it in plain words. Runs in Node.js 22+ and in
// the browser. READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js), which
// refuses anything that writes, and every answer is decoded with fixed code here (no ABI from the chain).
//
// One raid contract keeps one giant community boss: every wallet hits it once per UTC day, the damage comes from the
// block id, and the last hit slays it (then a new boss appears). Sending a hit (signed in the person's own wallet)
// and putting a raid on a chain are in ./send.js.

import { addressBytes, base58Encode, bytesField, concatBytes, readFields, uint64Field } from '../../kit/src/chain-read.js';
import { ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-boss-raid/1';
// SHA-256 of every boss raid build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  'c4346090d7ac157f8d88ffdc7a922b5d56501f125f5488fad155fe2b7c536e15': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const DAY_MS = 86_400_000;
export const TOP_SIZE = 10;
export const MAX_HEALTH = 1_000_000_000_000n;

/** The UTC day number the contract uses for a time (ms). */
export const dayOf = (ms) => Math.floor(Number(ms) / DAY_MS);

const big = (f, n) => (typeof f[n]?.[0] === 'bigint' ? f[n][0] : 0n);
const text = (f, n) => (f[n]?.[0] instanceof Uint8Array ? new TextDecoder().decode(f[n][0]) : '');
const bytes = (f, n) => (f[n]?.[0] instanceof Uint8Array ? f[n][0] : new Uint8Array(0));
const addr = (f, n) => {
  const b = f[n]?.[0];
  if (!(b instanceof Uint8Array) || b.length === 0) return '';
  if (b.length !== 25) throw new Error('The node sent back an address this tool cannot read.');
  return base58Encode(b);
};
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** Text from the chain made safe to show: plain characters only, cut to max. */
export const plain = (s, max = 60) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

// ---------- decoding (fixed code, field numbers from contract/messages.js) ----------

export function decodeSettings(b) {
  const f = readFields(b);
  return { name: text(f, 1), template: text(f, 2), health: big(f, 3), maxHit: big(f, 4), players: big(f, 5) };
}

export function decodeBoss(b) {
  const f = readFields(b);
  return { round: big(f, 1), health: big(f, 2), left: big(f, 3), hits: big(f, 4), started: Number(big(f, 5)) };
}

export function decodePlayer(b) {
  const f = readFields(b);
  return { hits: big(f, 1), damage: big(f, 2), lastDay: Number(big(f, 3)), slain: Number(big(f, 4)), bestHit: big(f, 5) };
}

export function decodeEntry(b) {
  const f = readFields(b);
  return { player: addr(f, 1), damage: big(f, 2) };
}

export function decodeRound(b) {
  const f = readFields(b);
  return { round: big(f, 1), slayer: addr(f, 2), ended: Number(big(f, 3)), hits: big(f, 4), top: (f[5] ?? []).map(decodeEntry) };
}

export function decodeHitEvent(b) {
  const f = readFields(b);
  return {
    player: addr(f, 1), round: big(f, 2), day: Number(big(f, 3)), damage: big(f, 4), left: big(f, 5),
    slain: big(f, 6) !== 0n, seed: hex(bytes(f, 7)),
  };
}

// ---------- the damage rule, to check a hit afterwards ----------

const u64Bytes = (n) => {
  const out = new Uint8Array(8);
  let v = BigInt(n);
  for (let i = 7; i >= 0; i -= 1) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
};
const fromHex = (h) => {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new TypeError('seed must be hex');
  return Uint8Array.from(h.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
};

/**
 * The damage the contract gives: 1 + (first 8 bytes of sha256(block id ++ wallet ++ day), big endian) % maxHit.
 * seed: the block id (hex, as in the hit event, with or without 0x); player: address; day: UTC day number.
 * Before the boss's health left caps it.
 */
export async function rollDamage(seed, player, day, maxHit) {
  const s = fromHex(String(seed).replace(/^0x/, ''));
  const p = await addressBytes(player);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', concatBytes(s, p, u64Bytes(day))));
  let n = 0n;
  for (let i = 0; i < 8; i += 1) n = (n << 8n) | BigInt(digest[i]);
  return (n % BigInt(maxHit)) + 1n;
}

// ---------- reading ----------

/**
 * Checks the address runs a boss raid build published here, put on the chain sealed, and set up; reads its settings
 * and the boss. Returns { ok: true, settings, boss, codeSha256 } or { ok: false, reason }.
 */
export async function readRaid(reader, address) {
  await addressBytes(address);
  const code = await reader.contractCode(address);
  if (!code.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  if (!TEMPLATE_CODE[code.codeSha256]) return { ok: false, codeSha256: code.codeSha256, reason: 'This contract is not a boss raid build published by Koinos Tools.' };
  const s = code.switches;
  if (!s.authorizesCallContract || !s.authorizesTransactionApplication || !s.authorizesUploadContract) {
    return { ok: false, codeSha256: code.codeSha256, reason: 'This raid was not put on the chain the sealed way: its key could still change it. Don\'t trust it.' };
  }
  const settings = decodeSettings(await reader.readContract(address, ENTRY.get_settings));
  if (settings.health === 0n) return { ok: false, codeSha256: code.codeSha256, reason: 'This raid was never set up.' };
  const boss = decodeBoss(await reader.readContract(address, ENTRY.get_boss));
  return { ok: true, codeSha256: code.codeSha256, settings, boss };
}

export async function readPlayer(reader, raid, player) {
  const p = await addressBytes(player);
  return decodePlayer(await reader.readContract(raid, ENTRY.get_player, bytesField(1, p)));
}

export async function readRound(reader, raid, round) {
  const r = decodeRound(await reader.readContract(raid, ENTRY.get_round, uint64Field(1, round)));
  return { ...r, round: BigInt(round) };
}

export async function readDamage(reader, raid, round, player) {
  const p = await addressBytes(player);
  return decodeEntry(await reader.readContract(raid, ENTRY.get_damage, concatBytes(uint64Field(1, round), bytesField(2, p))));
}

// ---------- plain words ----------

/** Health left as a share, 0 to 100 (one decimal). */
export function healthShare(boss) {
  if (!boss.health) return 0;
  return Number((boss.left * 1000n) / boss.health) / 10;
}

/**
 * A wallet's day in plain words. today: the chain's UTC day number now.
 * Returns { canHit, says }.
 */
export function describePlayer(p, today) {
  const slain = p.slain > 0 ? ` You gave the last hit to ${p.slain} boss${p.slain === 1 ? '' : 'es'}.` : '';
  if (p.hits === 0n) return { canHit: true, says: 'You have not hit this boss yet. Your first hit is waiting.' };
  if (today <= p.lastDay) return { canHit: false, says: `You hit today. Come back tomorrow (days change at midnight UTC).${slain}` };
  return { canHit: true, says: `Your hit for today is ready. ${p.hits} hit${p.hits === 1n ? '' : 's'} so far, ${p.damage} damage in all.${slain}` };
}

/** What one hit did, in plain words. */
export function describeHit(e) {
  if (e.slain) return `You hit for ${e.damage} and SLEW boss ${e.round}! You are its slayer. A new boss appears.`;
  const left = e.left === null || e.left === undefined ? '' : ` It has ${e.left} health left.`;
  return `You hit boss ${e.round} for ${e.damage}.${left}`;
}

export { ENTRY };
