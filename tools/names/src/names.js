// Koinos @names (the Koinos Nicknames contract): look a name up both ways, warn about names that
// look like other names, and check a new name before it is created.
// One ES module, no dependencies, runs in Node and in the browser. READ ONLY: creating a name is in
// create.js, which needs the person's own wallet.
//
// The contract: Koinos Nicknames by Julián González (Koinos Box, MIT), mainnet address
// 1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz. Knode Games' names page uses this same contract.
// Source: @koinosbox/contracts 3.0.0, assembly/nicknames/Nicknames.ts (v3.3.0).

import { ChainError, addressBytes, rpcCall } from '../../mana-calculator/src/chain.js';
import { look } from '../../token-list/src/token-list.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const NICKNAMES_MAINNET = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

// Entry points, from the contract's ABI (@koinosbox/contracts nicknames-abi.json; a test checks them).
export const ENTRY = Object.freeze({
  verify_valid_name: 1523793306,
  get_main_token: 1053665215,
  get_address: 2786780648,
  get_tokens_by_address: 1617918091,
  mint: 3698268091,
});

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const MAX_NAMES_LISTED = 100;

// ---------- Names ----------

// What a person typed -> the name as the contract stores it: "@Alice " -> "alice".
// Only the @, spaces around it and capital Latin letters are changed; anything else stays, so
// look-alike letters from other alphabets are caught by nameProblem, not hidden.
export function cleanName(text) {
  return String(text ?? '').trim().replace(/^@/, '').replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/**
 * The contract's naming rules, checked here first so the person gets an answer at once.
 * Returns a plain-words problem, or null when the name follows the rules. The contract also
 * refuses a name that is taken or too close to one that exists: only the chain can tell that
 * (checkAvailable).
 */
export function nameProblem(name) {
  const n = String(name ?? '');
  if (/[^\x20-\x7e]/.test(n)) return 'It has letters from another alphabet or hidden characters. Names use only a-z, 0-9, dots and dashes.';
  if (n.length < 3 || n.length > 32) return 'A name has 3 to 32 characters.';
  if (n.endsWith('.koin')) return 'A name cannot end with .koin (those are KAP domain names).';
  for (const word of n.split('.')) {
    if (word.length < 3) return 'Dots must separate words of at least 3 characters.';
    if (word.includes('--')) return 'A name cannot have two dashes in a row.';
    if (!/^[a-z]/.test(word)) return 'Each word must start with a small letter (a-z).';
    if (!/[a-z0-9]$/.test(word)) return 'Each word must end with a small letter or a number.';
    if (!/^[a-z0-9-]+$/.test(word)) return 'Names use only small letters a-z, numbers, dots and dashes.';
  }
  return null;
}

// Words people trust. A name that contains one of them is not proof it belongs to them:
// names are free and first come, first served.
export const TRUSTED_WORDS = Object.freeze([
  'koinos', 'koin', 'vhp', 'kondor', 'koindx', 'koincity', 'kollection', 'koinosbox', 'kap', 'knodegames',
  'official', 'support', 'admin', 'help', 'team', 'foundation', 'wallet', 'airdrop', 'giveaway', 'claim',
]);

// How far apart two words are (letters added, removed or changed).
export function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length];
}

/**
 * Warnings to show next to a name, in plain words: [{ code, text }]. Empty when nothing looks off.
 * known: names the person should not confuse it with (for example verified project names), each
 * { name, note }. The name itself is never trusted: always show the address next to it.
 */
export function nameWarnings(name, { known = [] } = {}) {
  const n = String(name ?? '');
  const out = [];
  if (/[^\x20-\x7e]/.test(n)) out.push({ code: 'hidden', text: 'This has letters from another alphabet or hidden characters. Real @names never do.' });
  if (/^1[1-9A-HJ-NP-Za-km-z]{5,}/.test(n) || n.includes('...') || n.includes('…')) {
    out.push({ code: 'address-like', text: 'This name is shaped like an address. Never copy an address from a name: use the address shown next to it.' });
  }
  const folded = look(n);
  // The words are folded the same way as the name (look() reads l and 1 as i, 0 as o).
  const has = (w) => folded.includes(look(w));
  const words = TRUSTED_WORDS.filter((w) => has(w) && !TRUSTED_WORDS.some((o) => o !== w && look(o).includes(look(w)) && has(o)));
  if (words.length) {
    out.push({ code: 'trusted-word', text: `It contains "${words.join('", "')}". Anyone can create any free name, so this does not prove who owns it. Check the address with the project itself.` });
  }
  const seen = new Set();
  for (const k of known) {
    const other = String(k?.name ?? '');
    const kf = look(other);
    if (!kf || seen.has(kf)) continue;
    if (other.toLowerCase() === n.toLowerCase()) {
      seen.add(kf);
      out.push({ code: 'same-as', text: `It has the same name as "${other}"${k.note ? ` (${k.note})` : ''}. Anyone can create a free name, so check the address with the project itself.` });
    } else if (kf === folded || (folded.length >= 4 && kf.length >= 4 && editDistance(kf, folded) <= 1)) {
      seen.add(kf);
      out.push({ code: 'looks-like', text: `It looks like "${other}"${k.note ? ` (${k.note})` : ''}. Check you have the right one.` });
    }
  }
  return out;
}

// ---------- Bytes ----------

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export function toHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The token id of a name, as koilib writes it ("0x" + hex of the name's letters).
export const tokenIdHex = (name) => `0x${toHex(enc.encode(name))}`;

function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  // Keeps the "=" padding: the node's JSON-RPC refuses args without it ("Unable to translate request").
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

export function fromBase64Url(text) {
  // Nodes answer with padding ("=") at the end; the address format leaves it out.
  const b64 = String(text ?? '').replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*$/.test(b64)) throw new ChainError('bad data in the answer', 'bad-answer');
  let bin;
  try {
    bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  } catch {
    throw new ChainError('bad data in the answer', 'bad-answer');
  }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}

// A protobuf message from [field, kind, value] (kind: 'bytes' or 'varint'). Empty/zero values are left out.
export function encodeMessage(fields) {
  const out = [];
  for (const [field, kind, value] of fields) {
    if (kind === 'bytes') {
      if (!value || value.length === 0) continue;
      out.push(...varint((field << 3) | 2), ...varint(value.length), ...value);
    } else {
      if (!value) continue;
      out.push(...varint(field << 3), ...varint(value));
    }
  }
  return Uint8Array.from(out);
}

// A protobuf message -> { field: [values] } (bytes as Uint8Array, varints as BigInt).
export function decodeMessage(bytes) {
  const out = {};
  let at = 0;
  const readVarint = () => {
    let value = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (at >= bytes.length) throw new ChainError('cut-off answer from the node', 'bad-answer');
      const b = bytes[at];
      at += 1;
      value |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return value;
      shift += 7n;
    }
    throw new ChainError('bad number in the answer', 'bad-answer');
  };
  while (at < bytes.length) {
    const tag = readVarint();
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let value;
    if (wire === 0) value = readVarint();
    else if (wire === 2) {
      const len = Number(readVarint());
      if (at + len > bytes.length) throw new ChainError('cut-off answer from the node', 'bad-answer');
      value = bytes.slice(at, at + len);
      at += len;
    } else throw new ChainError('unexpected data in the answer', 'bad-answer');
    (out[field] ??= []).push(value);
  }
  return out;
}

const strArgs = (text) => encodeMessage([[1, 'bytes', enc.encode(text)]]);

function bytesToAddress(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 25) throw new ChainError('bad address in the answer', 'bad-answer');
  return base58Encode(bytes);
}

function bytesToName(bytes) {
  let name;
  try {
    name = dec.decode(bytes);
  } catch {
    throw new ChainError('bad name in the answer', 'bad-answer');
  }
  if (name.length > 64) throw new ChainError('bad name in the answer', 'bad-answer');
  return name;
}

// ---------- Reads (read only) ----------

async function read(url, contract, entry, args, opts) {
  const result = await rpcCall(url, 'chain.read_contract', { contract_id: contract, entry_point: entry, args: toBase64Url(args) }, opts);
  return decodeMessage(fromBase64Url(result?.result ?? ''));
}

// The contract's "no" in a read: its own words, kept short. Other failures are thrown.
function contractSaid(error) {
  if (error?.kind !== 'chain') return null;
  return String(error.message).replace(/^the node said:\s*/, '').slice(0, 160);
}

/** Who a name points to: { name, address, permanent } or { name, address: null } when nobody has it. */
export async function lookupName(url, name, { contract = NICKNAMES_MAINNET, ...opts } = {}) {
  const n = cleanName(name);
  const problem = nameProblem(n);
  if (problem) return { name: n, address: null, problem };
  try {
    const m = await read(url, contract, ENTRY.get_address, strArgs(n), opts);
    if (!m[1]) return { name: n, address: null };
    return { name: n, address: bytesToAddress(m[1][0]), permanent: m[2]?.[0] === 1n };
  } catch (e) {
    if (/does not exist/i.test(contractSaid(e) ?? '')) return { name: n, address: null };
    throw e;
  }
}

/** The names of an address: { address, main, names } (main may be null; names sorted, at most 100). */
export async function namesOf(url, address, { contract = NICKNAMES_MAINNET, limit = MAX_NAMES_LISTED, ...opts } = {}) {
  const owner = await addressBytes(address);
  const [main, list] = await Promise.all([
    read(url, contract, ENTRY.get_main_token, encodeMessage([[1, 'bytes', owner]]), opts),
    read(url, contract, ENTRY.get_tokens_by_address, encodeMessage([[1, 'bytes', owner], [3, 'varint', Math.min(limit, MAX_NAMES_LISTED)]]), opts),
  ]);
  const names = (list[1] ?? []).map(bytesToName);
  return { address: String(address).trim(), main: main[1] ? bytesToName(main[1][0]) : null, names };
}

/** Asks the contract whether a new name can be created: { ok, text } in plain words. */
export async function checkAvailable(url, name, { contract = NICKNAMES_MAINNET, ...opts } = {}) {
  const n = cleanName(name);
  const problem = nameProblem(n);
  if (problem) return { ok: false, name: n, text: problem };
  try {
    await read(url, contract, ENTRY.verify_valid_name, strArgs(n), opts);
    return { ok: true, name: n, text: `@${n} is free to create.` };
  } catch (e) {
    const said = contractSaid(e);
    if (said === null) throw e;
    if (/already exists/.test(said)) return { ok: false, name: n, text: `@${n} is taken.` };
    const similar = said.match(/similar to the existing name @([a-z0-9.-]{1,32})/);
    if (similar) return { ok: false, name: n, text: `@${n} is too close to @${similar[1]}, which exists. The contract refuses names that differ by only 1 or 2 letters.` };
    return { ok: false, name: n, text: `The contract says no: ${said}` };
  }
}

/**
 * Looks a name up on every node and compares: { result, agree, answered }. A name is shown only
 * when every node that answered gives the same address. Throws only if no node answered.
 */
export async function lookupEverywhere(nodes, name, opts = {}) {
  const answers = await Promise.allSettled(nodes.map((u) => lookupName(u, name, opts)));
  const ok = answers.filter((a) => a.status === 'fulfilled').map((a) => a.value);
  if (!ok.length) throw answers[0].reason;
  const agree = ok.every((a) => a.address === ok[0].address);
  return { result: ok[0], agree, answered: ok.length, asked: nodes.length };
}

// The mint operation's args (nft.mint_args: to = field 1, token_id = field 2).
export async function mintArgs(to, name) {
  return toBase64Url(encodeMessage([[1, 'bytes', await addressBytes(to)], [2, 'bytes', enc.encode(name)]]));
}

/** Reads mint args back: { to, name }. Throws on anything else. */
export function readMintArgs(args) {
  const m = decodeMessage(fromBase64Url(args));
  const keys = Object.keys(m);
  if (keys.some((k) => k !== '1' && k !== '2') || m[1]?.length !== 1 || m[2]?.length !== 1) throw new Error('not mint args');
  return { to: bytesToAddress(m[1][0]), name: bytesToName(m[2][0]) };
}
