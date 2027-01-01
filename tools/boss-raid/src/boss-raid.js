// Boss raid: read one raid contract (koinos-tools-boss-raid/4) and put it in plain words. Runs in Node.js 22+ and in
// the browser. READ ONLY: every read goes through the starter kit's client (tools/kit/src/chain-read.js), which
// refuses anything that writes, and every answer is decoded with fixed code here (no ABI from the chain).
//
// One raid contract keeps one giant community boss: every wallet hits it once per UTC day in two steps (aim, then hit;
// audit AB-137). The damage comes from the ids of the aim's block and the block right after it, when the hit lands in one
// of the two blocks after the aim; later it is a glancing blow (a quarter of the biggest hit). The last hit slays the
// boss (then a new one appears). Sending a hit (signed in the person's own wallet)
// and putting a raid on a chain are in ./send.js.

import { addressBytes, base58Encode, bytesField, bytesToBase64url, concatBytes, readFields, uint64Field } from '../../kit/src/chain-read.js';

const base64ToBytes = (s) => {
  const b = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
import { readerSetupProof } from '../../kit/src/setup-proof.js';
import { ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-boss-raid/4';
// SHA-256 of every boss raid build this repo published -> template name (the newest = contract/wasm.sha256).
// Builds /1 (9c9f7d27…, one-step hit, AB-137), /2 (459b218f…, no saved set-up) and /3 (07ddb24b…, the roll depended on
// which block the hit landed in) were never on mainnet and are no longer accepted.
export const TEMPLATE_CODE = Object.freeze({
  'c7a0cc07f11e208daa4e9570a6457a745bea5606c4107d4270fcc1d9eb1b7ac2': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const DAY_MS = 86_400_000;
export const TOP_SIZE = 10;
export const MAX_HEALTH = 1_000_000_000_000n;
export const MIN_RC_FLOOR = 1_000_000n; // 0.01 KOIN of Mana
export const DEFAULT_MIN_RC = '1'; // KOIN of Mana: far above what a hit uses on mainnet
export const STRIKE_BLOCKS = 40; // the hit must land within this many blocks after the aim
export const ROLL_BLOCKS = 2; // with its roll: in one of this many blocks after the aim; later it is a glancing blow
export const GLANCE = 4n; // a glancing blow does the biggest hit / GLANCE (at least 1)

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
  return {
    name: text(f, 1), template: text(f, 2), health: big(f, 3), maxHit: big(f, 4), players: big(f, 5), minRc: big(f, 6),
    strikeBlocks: Number(big(f, 7)), setupTransaction: bytesToBase64url(bytes(f, 8)), setupHeight: big(f, 9),
  };
}

export function decodeBoss(b) {
  const f = readFields(b);
  return { round: big(f, 1), health: big(f, 2), left: big(f, 3), hits: big(f, 4), started: Number(big(f, 5)) };
}

export function decodePlayer(b) {
  const f = readFields(b);
  return {
    hits: big(f, 1), damage: big(f, 2), lastDay: Number(big(f, 3)), slain: Number(big(f, 4)), bestHit: big(f, 5),
    aimHeight: big(f, 6), aimDay: Number(big(f, 7)), aimSeed: hex(bytes(f, 8)), aims: big(f, 9),
  };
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
    slain: big(f, 6) !== 0n, seed: hex(bytes(f, 7)), aimSeed: hex(bytes(f, 8)), glancing: big(f, 9) !== 0n,
  };
}

export function decodeAimEvent(b) {
  const f = readFields(b);
  return { player: addr(f, 1), day: Number(big(f, 2)), height: big(f, 3), seed: hex(bytes(f, 4)) };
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
 * The damage the contract gives: 1 + (first 8 bytes of sha256(seed ++ wallet ++ day), big endian) % maxHit.
 * seed: the aim's block id then the id of the block right after it (hex, aimSeed + seed from the hit event, with or
 * without 0x); a glancing blow has no roll (glancingDamage);
 * player: address; day: the aim's UTC day number. Before the boss's health left caps it.
 */
export async function rollDamage(seed, player, day, maxHit) {
  if (BigInt(maxHit) < 1n) throw new RangeError('the biggest hit must be at least 1');
  const s = fromHex(String(seed).replace(/^0x/, ''));
  const p = await addressBytes(player);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', concatBytes(s, p, u64Bytes(day))));
  let n = 0n;
  for (let i = 0; i < 8; i += 1) n = (n << 8n) | BigInt(digest[i]);
  return (n % BigInt(maxHit)) + 1n;
}

/** What a glancing blow does: a quarter of the biggest hit, at least 1. */
export const glancingDamage = (maxHit) => (BigInt(maxHit) / GLANCE || 1n);

// ---------- reading ----------

/**
 * Checks the address runs a boss raid build published here, put on the chain sealed, and set up from a clean start
 * (its set-up transaction is read back from the chain: tools/kit/src/setup-proof.js); reads its settings and the boss.
 * Returns { ok: true, settings, boss, codeSha256 } or { ok: false, reason } (unread: true = the node did not answer).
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
  const proof = await readerSetupProof(reader, address, settings, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  if (!proof.ok) return { ok: false, codeSha256: code.codeSha256, unread: Boolean(proof.unread), reason: proof.unread ? proof.reason : `${proof.reason} Don't trust this raid.` };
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

/**
 * The hit event of a sent hit, as stored with the block it landed in, or null when
 * the node does not have it yet. Read only: the transaction store, then the block with its receipts.
 */
export async function readHitEvent(reader, raid, transactionId) {
  const t = await reader.call('transaction_store.get_transactions_by_id', { transaction_ids: [transactionId] });
  const blockId = t?.transactions?.[0]?.containing_blocks?.[0];
  if (!blockId) return null;
  const b = await reader.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true });
  const receipts = b?.block_items?.[0]?.receipt?.transaction_receipts;
  const receipt = (Array.isArray(receipts) ? receipts : []).find((r) => r?.id === transactionId);
  const ev = (Array.isArray(receipt?.events) ? receipt.events : []).find((e) => e?.source === raid && e?.name === 'bossraid.hit_event');
  if (!ev || typeof ev.data !== 'string') return null;
  return { ...decodeHitEvent(base64ToBytes(ev.data)), blockId };
}

// ---------- plain words ----------

/** Health left as a share, 0 to 100 (one decimal). */
export function healthShare(boss) {
  if (!boss.health) return 0;
  return Number((boss.left * 1000n) / boss.health) / 10;
}

/** The open aim's strike window: { open, blocksLeft } at block height `height` (the chain's head now). */
export function strikeWindow(p, height, strikeBlocks = STRIKE_BLOCKS) {
  if (!p.aimHeight || !p.aimSeed) return { open: false, blocksLeft: 0 };
  const last = p.aimHeight + BigInt(strikeBlocks);
  const h = BigInt(height);
  // the hit lands in the NEXT block (h + 1) at the earliest
  return h + 1n <= last ? { open: true, blocksLeft: Number(last - h) } : { open: false, blocksLeft: 0 };
}

/**
 * A wallet's day in plain words. today: the chain's UTC day number now; height: the chain's head block height now.
 * Returns { canAim, canHit, says }: canAim = today's turn is free (step 1); canHit = an aim is waiting for its hit (step 2).
 */
export function describePlayer(p, today, height = 0, strikeBlocks = STRIKE_BLOCKS) {
  const slain = p.slain > 0 ? ` You gave the last hit to ${p.slain} boss${p.slain === 1 ? '' : 'es'}.` : '';
  const used = (p.aims ?? 0n) > 0n || p.hits > 0n;
  const w = strikeWindow(p, height, strikeBlocks);
  if (w.open) return { canAim: false, canHit: true, says: `You aimed, but the hit did not follow. Hit now: about ${w.blocksLeft} block${w.blocksLeft === 1 ? '' : 's'} left before today's turn is lost. A late hit is a glancing blow (a quarter of the biggest hit).` };
  if (!used) return { canAim: true, canHit: false, says: 'You have not hit this boss yet. Your first hit is waiting.' };
  if (today <= p.lastDay) {
    const lost = p.aimHeight ? ' Your aim was not followed by a hit in time, so today\'s turn was lost.' : '';
    return { canAim: false, canHit: false, says: `You used today's turn.${lost} Come back tomorrow (days change at midnight UTC).${slain}` };
  }
  return { canAim: true, canHit: false, says: `Your hit for today is ready. ${p.hits} hit${p.hits === 1n ? '' : 's'} so far, ${p.damage} damage in all.${slain}` };
}

/** What one hit did, in plain words. */
export function describeHit(e) {
  const which = e.round === null || e.round === undefined ? 'the boss' : `boss ${e.round}`;
  const how = e.glancing ? ' (a glancing blow: the hit did not land right after the aim)' : '';
  if (e.slain) return `You hit for ${e.damage}${how} and SLEW ${which}! You are its slayer. A new boss appears.`;
  const left = e.left === null || e.left === undefined ? '' : ` It has ${e.left} health left.`;
  return `You hit ${which} for ${e.damage}${how}.${left}`;
}

export { ENTRY };
