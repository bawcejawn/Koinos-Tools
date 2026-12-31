import { isMainnetChainId } from '../../kit/src/chain-id.js';
// Upgrade transparency: read what code a Koinos contract runs now (its fingerprint) and who may
// replace it (its permission flags), find the uploads in its history, compare them with what was
// recorded or announced, and check notice and watch-list files.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used. No dependencies: the same
// file runs in Node 22+ and in the browser (it uses fetch and crypto.subtle).

export const NOTICE_STANDARD = 'koinos-upgrade-notice/1';
export const WATCHLIST_STANDARD = 'koinos-upgrade-watchlist/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

// System call 112 is get_contract_metadata on mainnet (a governance-approved system contract).
export const GET_CONTRACT_METADATA = 112;
export const GET_CONTRACT_ADDRESS = 'get_contract_address';

// Names the Koinos name service may give system contracts. The watch check asks for each one, so a
// new system contract, or a name moved to a new address, is noticed.
export const SYSTEM_NAMES = ['koin', 'vhp', 'pob', 'governance', 'name_service', 'resources', 'claim', 'pow'];

export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/;
const ID = /^[a-z0-9][a-z0-9-]{1,47}$/;
const SYSTEM_NAME = /^[a-z][a-z0-9_]{0,31}$/;

// The three permission flags, by their short names here and their names on chain.
export const FLAGS = {
  call: 'authorizes_call_contract',
  transaction: 'authorizes_transaction_application',
  upload: 'authorizes_upload_contract',
};

// How long the standard asks a project to wait between announcing an upgrade and doing it.
export const RECOMMENDED_NOTICE_HOURS = 48;

// ---- small byte helpers ----

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(text) {
  let n = 0n;
  for (const ch of String(text)) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error('not a Koinos address');
    n = n * 58n + BigInt(v);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const ch of String(text)) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Koinos nodes send bytes as base64url; plain base64 is accepted too.
export function base64ToBytes(text) {
  const s = String(text ?? '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) throw new Error('bad base64 in the node\'s answer');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function bytesToBase64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Call arguments as base64url WITH "=" padding, the way koilib sends them. The Koinos JSON-RPC
// service refuses unpadded base64 whose length is not a multiple of 4 ("Unable to translate
// request"): that hid every system name except "koin" and "governance" (6 and 12 bytes).
export function argsBase64(bytes) {
  const s = bytesToBase64url(bytes);
  return s + '='.repeat((4 - (s.length % 4)) % 4);
}

export async function sha256Hex(bytes) {
  return toHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));
}

// A Koinos address is 25 bytes: version 0, 20 bytes, and a 4-byte checksum (double SHA-256).
// Returns its bytes, or throws when it is not a valid address (a typo fails the checksum).
export async function addressBytes(address) {
  if (!KOINOS_ADDRESS.test(String(address))) throw new Error('not a Koinos address');
  const bytes = base58Decode(address);
  if (bytes.length !== 25 || bytes[0] !== 0) throw new Error('not a Koinos address');
  const once = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes.subarray(0, 21)));
  const twice = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', once));
  for (let i = 0; i < 4; i += 1) {
    if (twice[i] !== bytes[21 + i]) throw new Error('not a Koinos address (its last letters do not match: a typo?)');
  }
  return bytes;
}

// ---- protobuf, only the little we need ----

function readVarint(bytes, at) {
  let value = 0n;
  let shift = 0n;
  for (let i = at; i < bytes.length && i < at + 10; i += 1) {
    value |= BigInt(bytes[i] & 0x7f) << shift;
    if ((bytes[i] & 0x80) === 0) return [value, i + 1];
    shift += 7n;
  }
  throw new Error('bad number in the node\'s answer');
}

// Splits a protobuf message into { fieldNumber: [values] }; a value is a BigInt (numbers) or bytes.
export function decodeFields(bytes) {
  const fields = {};
  let at = 0;
  while (at < bytes.length) {
    const [tag, next] = readVarint(bytes, at);
    at = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let value;
    if (wire === 0) {
      [value, at] = readVarint(bytes, at);
    } else if (wire === 2) {
      const [len, after] = readVarint(bytes, at);
      const end = after + Number(len);
      if (end > bytes.length) throw new Error('cut-off answer from the node');
      value = bytes.subarray(after, end);
      at = end;
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (at + size > bytes.length) throw new Error('cut-off answer from the node');
      value = bytes.subarray(at, at + size);
      at += size;
    } else {
      throw new Error('unexpected data in the node\'s answer');
    }
    (fields[field] ??= []).push(value);
  }
  return fields;
}

// A message with one length-delimited field 1 (how every argument we send looks).
export function encodeField1(bytes) {
  if (bytes.length > 127) throw new Error('argument too long');
  return Uint8Array.from([0x0a, bytes.length, ...bytes]);
}

// The fingerprint from a hash field: a multihash (0x12 0x20 + 32 bytes) or 32 bare bytes.
export function fingerprintFromHash(bytes) {
  if (bytes.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20) return toHex(bytes.subarray(2));
  if (bytes.length === 32) return toHex(bytes);
  throw new Error('the node sent a code fingerprint in an unknown format');
}

// get_contract_metadata's answer -> { exists, codeSha256, system, flags }.
// No metadata, or no code hash, means no contract at that address (a plain wallet).
export function decodeContractMetadata(bytes) {
  const outer = decodeFields(bytes);
  const inner = outer[1]?.[0];
  if (!inner) return { exists: false };
  const f = decodeFields(inner);
  const hash = f[1]?.[0];
  if (!hash || hash.length === 0) return { exists: false };
  const bool = (n) => (f[n] ? f[n][f[n].length - 1] !== 0n : false);
  return {
    exists: true,
    codeSha256: fingerprintFromHash(hash),
    system: bool(2),
    flags: { call: bool(3), transaction: bool(4), upload: bool(5) },
  };
}

// ---- reading a node (JSON-RPC, read calls only) ----

export const READ_METHODS = [
  'chain.get_chain_id',
  'chain.invoke_system_call',
  'account_history.get_account_history',
  'transaction_store.get_transactions_by_id',
  'block_store.get_blocks_by_id',
];

// One read call. A node that says "too many requests" (HTTP 429) is asked again after a pause
// (its Retry-After, at most 10 seconds, or 1, 2, then 4 seconds), up to `retries` times.
export async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = 15_000, retries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (res.status === 429 && attempt < retries) {
        const after = Number(res.headers?.get?.('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`the node answered HTTP ${res.status}`);
      const body = await res.json();
      if (body?.error) throw new Error(`the node said: ${String(body.error.message ?? body.error.data ?? 'error').slice(0, 200)}`);
      if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('the node sent an answer with no result'); // not "empty": a lost answer must never read as 0
      return body.result ?? {};
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function readChainId(url, options) {
  const result = await rpc(url, 'chain.get_chain_id', {}, options);
  return String(result.chain_id ?? '');
}

// What code an address runs now and who may replace it. Read only.
export async function readContractState(url, address, options = {}) {
  const args = encodeField1(await addressBytes(address));
  const result = await rpc(url, 'chain.invoke_system_call', { id: GET_CONTRACT_METADATA, args: argsBase64(args) }, options);
  if (!result.value) return { exists: false };
  return decodeContractMetadata(base64ToBytes(result.value));
}

// The address a system contract name (like "koin" or "governance") points to now, or null.
export async function readSystemAddress(url, name, options = {}) {
  if (!SYSTEM_NAME.test(String(name))) throw new Error('not a system contract name');
  const args = encodeField1(new TextEncoder().encode(name));
  const result = await rpc(url, 'chain.invoke_system_call', { name: GET_CONTRACT_ADDRESS, args: argsBase64(args) }, options);
  if (!result.value) return null;
  const record = decodeFields(base64ToBytes(result.value))[1]?.[0];
  const address = record && decodeFields(record)[1]?.[0];
  if (!address || address.length === 0) return null;
  return base58Encode(address);
}

// Upload operations in an address's history (newest first). Each upload says the fingerprint of the
// new code and its flags. Reverted uploads are left out: they changed nothing.
// Busy contracts have long histories, so this reads the newest pages x pageSize entries (most recent
// upgrades) plus, with oldest: true, the first pageSize entries (where the contract was created).
export async function readUploads(url, address, { pages = 2, pageSize = 100, oldest = false, ...options } = {}) {
  await addressBytes(address);
  const found = new Map(); // seq -> upload
  const scan = async (values) => {
    for (const v of values) {
      const trx = v?.trx;
      if (!trx?.transaction || trx.receipt?.reverted) continue;
      for (const op of trx.transaction.operations ?? []) {
        const up = op?.upload_contract;
        if (!up || up.contract_id !== address) continue;
        let codeSha256 = null;
        try {
          if (up.bytecode) codeSha256 = await sha256Hex(base64ToBytes(up.bytecode));
        } catch { codeSha256 = null; }
        const seq = Number(v.seq_num ?? 0);
        found.set(seq, {
          tx: String(trx.transaction.id ?? ''),
          seq,
          codeSha256,
          flags: Object.fromEntries(Object.entries(FLAGS).map(([k, chainName]) => [k, up[chainName] === true])),
        });
      }
    }
  };
  const done = () => ({ uploads: [...found.values()].sort((a, b) => b.seq - a.seq), read, complete });
  let seq = null;
  let read = 0;
  let complete = false;
  let lowest = Infinity;
  for (let page = 0; page < pages; page += 1) {
    const params = { address, limit: pageSize, ascending: false, irreversible: false };
    if (seq !== null) params.seq_num = String(seq);
    const result = await rpc(url, 'account_history.get_account_history', params, options);
    const values = Array.isArray(result.values) ? result.values : [];
    read += values.length;
    await scan(values);
    for (const v of values) lowest = Math.min(lowest, Number(v?.seq_num ?? 0));
    const lastSeq = Number(values[values.length - 1]?.seq_num ?? 0);
    if (values.length < pageSize || lastSeq <= 0) {
      complete = true;
      return done();
    }
    seq = lastSeq - 1;
  }
  if (oldest) {
    const result = await rpc(url, 'account_history.get_account_history', { address, seq_num: '0', limit: pageSize, ascending: true, irreversible: false }, options);
    const values = (Array.isArray(result.values) ? result.values : []).filter((v) => Number(v?.seq_num ?? 0) < lowest);
    read += values.length;
    await scan(values);
    if (values.length && Number(values[values.length - 1]?.seq_num ?? 0) >= lowest - 1) complete = true;
  }
  return done();
}

// When a transaction got into a block: { height, time } (time in ms), or null when the node can't say.
export async function readTxTime(url, txId, options = {}) {
  const t = await rpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: [txId] }, options);
  const blockId = t.transactions?.[0]?.containing_blocks?.[0];
  if (!blockId) return null;
  const b = await rpc(url, 'block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: false }, options);
  const item = b.block_items?.[0];
  if (!item) return null;
  const time = Number(item.block?.header?.timestamp ?? 0);
  return { height: Number(item.block_height ?? item.block?.header?.height ?? 0), time: time > 0 ? time : null };
}

// Who sent an upload: the transaction's Mana payer, the account it was sent for (payee, when set), how
// many signatures it carried and every operation in it (an upload often comes with a set-up call).
export async function readUploadSender(url, txId, options = {}) {
  const t = await rpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: [txId] }, options);
  const trx = t.transactions?.[0]?.transaction;
  if (!trx) return null;
  const header = trx.header ?? {};
  const ops = (trx.operations ?? []).map((op) => {
    if (op.upload_contract) return `upload ${op.upload_contract.contract_id}`;
    if (op.call_contract) return `call ${op.call_contract.contract_id} entry ${op.call_contract.entry_point}`;
    if (op.set_system_call) return 'set system call';
    if (op.set_system_contract) return 'set system contract';
    return Object.keys(op)[0] ?? 'unknown';
  });
  return { payer: header.payer ?? null, payee: header.payee ?? null, signatures: (trx.signatures ?? []).length, operations: ops };
}

// ---- plain words ----

// What the flags mean for "who can change this contract", in plain words.
// sealed: the code itself was read and says no to every upload (contract-audit's neverUpgrades for this fingerprint).
export function upgradeRule(state, { sealed = false } = {}) {
  if (!state?.exists) return { level: 'none', text: 'No contract runs at this address (it is a plain wallet, or nothing was uploaded).' };
  if (state.system) return { level: 'system', text: 'System contract: new code comes only through a Koinos governance proposal that block producers vote on.' };
  if (state.flags.upload && sealed) return { level: 'sealed', text: 'Sealed: nobody can replace this code, not even its maker. The chain asks the code itself before any upload, and it always says no.' };
  if (state.flags.upload) return { level: 'own-rules', text: 'Its own code decides who may upload new code. That can mean a waiting period or a vote, but it can also mean anyone: read its code to know.' };
  return { level: 'one-key', text: 'Whoever holds the key of this address can replace its code at any time, with no notice.' };
}

export function flagWords(flag, on) {
  const words = {
    call: [
      'Other contracts can act for this address (for example move its tokens) only with a signature from its key.',
      'Its own code decides what other contracts may do for this address (for example move its tokens).',
    ],
    transaction: [
      'Only a signature from its key can make this address pay Mana for a transaction.',
      'Its own code decides when this address pays Mana for a transaction.',
    ],
    upload: [
      'Only a signature from its key can upload new code here.',
      'Its own code decides who may upload new code here.',
    ],
  };
  if (!words[flag]) throw new Error(`unknown flag ${flag}`);
  return words[flag][on ? 1 : 0];
}

export const shortSha = (sha) => (SHA256_HEX.test(String(sha)) ? `${sha.slice(0, 8)}…${sha.slice(-4)}` : String(sha ?? ''));

// Compares a recorded state ({ codeSha256, system, flags }) with what the chain says now.
// Returns a list of changes in plain words (empty when nothing changed).
export function compareStates(known, now) {
  const changes = [];
  if (!known) return changes;
  if (!now?.exists) {
    changes.push('the chain now shows no contract code at this address');
    return changes;
  }
  if (known.codeSha256 !== now.codeSha256) changes.push(`code changed: was ${shortSha(known.codeSha256)}, now ${shortSha(now.codeSha256)}`);
  if (Boolean(known.system) !== Boolean(now.system)) changes.push(now.system ? 'it became a system contract' : 'it is no longer a system contract');
  for (const flag of Object.keys(FLAGS)) {
    const was = Boolean(known.flags?.[flag]);
    const is = Boolean(now.flags?.[flag]);
    if (was !== is) changes.push(`${FLAGS[flag]} turned ${is ? 'on' : 'off'}: ${flagWords(flag, is)}`);
  }
  return changes;
}

// Where a notice stands, given the code running now (state, or null when unknown) and the time.
// Returns { key, text } with key: planned | waiting | due | done | early | unexpected | cancelled | live-new.
export function noticeStatus(notice, state, now = Date.now()) {
  if (notice.status === 'cancelled') return { key: 'cancelled', text: 'Cancelled by the project.' };
  const to = notice.to?.codeSha256;
  const from = notice.from?.codeSha256;
  if (state?.exists && to && state.codeSha256 === to) {
    // The waiting period lets holders leave first: new code live before the promised date is a broken promise (AB-131).
    const promised = Date.parse(notice.notBefore ?? '');
    if (Number.isFinite(promised) && promised > now) return { key: 'early', text: 'Warning: the announced code is already running, before the promised "not before" date.' };
    return { key: 'done', text: 'Done: the announced code is running now.' };
  }
  if (state?.exists && from && state.codeSha256 !== from) {
    return { key: 'unexpected', text: 'Warning: the code changed, but not to the announced code.' };
  }
  if (notice.status === 'done') return { key: 'done', text: 'Done, says the project.' };
  if (notice.status === 'planned') return { key: 'planned', text: 'Planned: no date yet.' };
  const at = Date.parse(notice.notBefore ?? '');
  if (Number.isFinite(at) && at > now) return { key: 'waiting', text: 'Announced: not before the date shown.' };
  return { key: 'due', text: 'Announced: may happen any time now.' };
}

// Hours of warning a notice gives (announced -> notBefore), or null.
export function noticeHours(notice) {
  const a = Date.parse(`${notice.announced}T00:00:00Z`);
  const b = Date.parse(notice.notBefore ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / 3_600_000);
}

// ---- file checks (the reference checker of the standard) ----

export function isWebLink(value) {
  if (typeof value !== 'string' || value.length > 300) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname.includes('.');
  } catch {
    return false;
  }
}

const isPlainText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[<>\u0000-\u001f\u007f]/.test(v);

function onlyKeys(obj, allowed, where, errors) {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) errors.push(`${where}: unknown field "${key}"`);
}

function checkFlags(flags, where, errors) {
  if (!flags || typeof flags !== 'object' || Array.isArray(flags)) {
    errors.push(`${where}: flags must be { call, transaction, upload }`);
    return;
  }
  onlyKeys(flags, Object.keys(FLAGS), where, errors);
  for (const k of Object.keys(FLAGS)) if (typeof flags[k] !== 'boolean') errors.push(`${where}: flags.${k} must be true or false`);
}

function checkApp(app, where, errors) {
  if (app === undefined) return;
  if (!app || typeof app !== 'object' || Array.isArray(app)) {
    errors.push(`${where}: app must be an object`);
    return;
  }
  onlyKeys(app, ['url', 'demo', 'site'], `${where}.app`, errors);
  if (!Object.keys(app).length) errors.push(`${where}: app is empty`);
  for (const [k, v] of Object.entries(app)) if (!isWebLink(v)) errors.push(`${where}: app.${k} must be an https:// link`);
}

function checkHeader(file, standard, errors) {
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    errors.push('the file must be a JSON object');
    return false;
  }
  if (file.standard !== standard) errors.push(`standard must be "${standard}"`);
  if (!['mainnet', 'local'].includes(file.network)) errors.push('network must be "mainnet" or "local"');
  if (typeof file.chainId !== 'string' || !file.chainId) errors.push('chainId is required');
  if (file.network === 'mainnet' && !isMainnetChainId(file.chainId)) errors.push('a mainnet file must have the mainnet chainId');
  if (!DATE.test(String(file.updated))) errors.push('updated must be a date like 2026-12-05');
  return true;
}

export function validateWatchlist(list) {
  const errors = [];
  if (!checkHeader(list, WATCHLIST_STANDARD, errors)) return errors;
  onlyKeys(list, ['$comment', 'standard', 'network', 'chainId', 'updated', 'contracts'], 'watch list', errors);
  if (!Array.isArray(list.contracts) || list.contracts.length === 0) {
    errors.push('contracts must be a non-empty list');
    return errors;
  }
  const seen = new Set();
  const names = new Set();
  list.contracts.forEach((c, i) => {
    const where = `contracts[${i}]`;
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      errors.push(`${where}: must be an object`);
      return;
    }
    onlyKeys(c, ['address', 'name', 'group', 'systemName', 'app', 'updatesOften', 'changes', 'known'], where, errors);
    if (c.updatesOften !== undefined && typeof c.updatesOften !== 'boolean') errors.push(`${where}: updatesOften must be true or false`);
    if (c.changes !== undefined && !isWebLink(c.changes)) errors.push(`${where}: changes must be an https:// link`);
    if (!KOINOS_ADDRESS.test(String(c.address))) errors.push(`${where}: address is not a Koinos address`);
    if (seen.has(c.address)) errors.push(`${where}: ${c.address} is listed twice`);
    seen.add(c.address);
    if (!isPlainText(c.name, 60)) errors.push(`${where}: name must be plain text, up to 60 characters`);
    if (!['system', 'token', 'app'].includes(c.group)) errors.push(`${where}: group must be system, token or app`);
    if (c.systemName !== undefined) {
      if (!SYSTEM_NAME.test(String(c.systemName))) errors.push(`${where}: systemName must be a lowercase name`);
      if (names.has(c.systemName)) errors.push(`${where}: systemName ${c.systemName} is listed twice`);
      names.add(c.systemName);
    }
    checkApp(c.app, where, errors);
    if (c.known !== null) {
      const k = c.known;
      if (!k || typeof k !== 'object' || Array.isArray(k)) {
        errors.push(`${where}: known must be an object, or null before the first check`);
        return;
      }
      onlyKeys(k, ['codeSha256', 'codeRead', 'system', 'flags', 'checked'], `${where}.known`, errors);
      if (!SHA256_HEX.test(String(k.codeSha256))) errors.push(`${where}: known.codeSha256 must be 64 lowercase hex characters`);
      if (k.codeRead !== undefined && k.codeRead !== false) errors.push(`${where}: known.codeRead is only written as false (nobody here has read this code yet)`);
      if (typeof k.system !== 'boolean') errors.push(`${where}: known.system must be true or false`);
      checkFlags(k.flags, `${where}.known`, errors);
      if (!DATE.test(String(k.checked))) errors.push(`${where}: known.checked must be a date`);
    }
  });
  return errors;
}

export function validateNotices(file) {
  const errors = [];
  const warnings = [];
  if (!checkHeader(file, NOTICE_STANDARD, errors)) return { errors, warnings };
  onlyKeys(file, ['$comment', 'standard', 'network', 'chainId', 'updated', 'notices'], 'notices file', errors);
  if (!Array.isArray(file.notices)) {
    errors.push('notices must be a list');
    return { errors, warnings };
  }
  const ids = new Set();
  file.notices.forEach((n, i) => {
    const where = `notices[${i}]`;
    if (!n || typeof n !== 'object' || Array.isArray(n)) {
      errors.push(`${where}: must be an object`);
      return;
    }
    onlyKeys(n, ['id', 'kind', 'name', 'project', 'summary', 'contract', 'status', 'announced', 'notBefore', 'from', 'to', 'links', 'app'], where, errors);
    if (!ID.test(String(n.id))) errors.push(`${where}: id must be lowercase letters, digits and -`);
    if (ids.has(n.id)) errors.push(`${where}: id ${n.id} is used twice`);
    ids.add(n.id);
    if (!['upgrade', 'new-contract'].includes(n.kind)) errors.push(`${where}: kind must be upgrade or new-contract`);
    if (!isPlainText(n.name, 80)) errors.push(`${where}: name must be plain text, up to 80 characters`);
    if (!isPlainText(n.project, 60)) errors.push(`${where}: project must be plain text, up to 60 characters`);
    if (!isPlainText(n.summary, 400)) errors.push(`${where}: summary must be plain text, up to 400 characters`);
    if (!['planned', 'announced', 'done', 'cancelled'].includes(n.status)) errors.push(`${where}: status must be planned, announced, done or cancelled`);
    if (!DATE.test(String(n.announced))) errors.push(`${where}: announced must be a date`);
    if (n.contract !== undefined && !KOINOS_ADDRESS.test(String(n.contract))) errors.push(`${where}: contract is not a Koinos address`);
    if (n.kind === 'upgrade' && n.contract === undefined) errors.push(`${where}: an upgrade needs the contract's address`);
    if (n.notBefore !== undefined && !DATETIME.test(String(n.notBefore))) errors.push(`${where}: notBefore must be a UTC time like 2026-12-07T18:00Z`);
    if (n.status === 'announced' && n.kind === 'upgrade' && n.notBefore === undefined) errors.push(`${where}: an announced upgrade needs notBefore`);
    for (const side of ['from', 'to']) {
      const s = n[side];
      if (s === undefined) continue;
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        errors.push(`${where}: ${side} must be an object`);
        continue;
      }
      onlyKeys(s, ['codeSha256', 'flags'], `${where}.${side}`, errors);
      if (s.codeSha256 !== undefined && !SHA256_HEX.test(String(s.codeSha256))) errors.push(`${where}: ${side}.codeSha256 must be 64 lowercase hex characters`);
      if (s.flags !== undefined) checkFlags(s.flags, `${where}.${side}`, errors);
    }
    if (n.kind === 'new-contract' && n.from !== undefined) errors.push(`${where}: a new contract has no "from"`);
    if (n.kind === 'upgrade' && n.status === 'announced' && !n.to?.codeSha256) errors.push(`${where}: an announced upgrade must give the new code's fingerprint (to.codeSha256)`);
    if (n.links === undefined || !n.links || typeof n.links !== 'object' || Array.isArray(n.links)) {
      errors.push(`${where}: links must be an object with at least "announcement"`);
    } else {
      onlyKeys(n.links, ['announcement', 'source', 'changes'], `${where}.links`, errors);
      if (!isWebLink(n.links.announcement)) errors.push(`${where}: links.announcement must be an https:// link to the project's own public post`);
      for (const k of ['source', 'changes']) if (n.links[k] !== undefined && !isWebLink(n.links[k])) errors.push(`${where}: links.${k} must be an https:// link`);
    }
    checkApp(n.app, where, errors);
    const hours = noticeHours(n);
    if (hours !== null && hours < 0) errors.push(`${where}: notBefore is before the announcement`);
    else if (n.kind === 'upgrade' && hours !== null && hours < RECOMMENDED_NOTICE_HOURS) warnings.push(`${where}: only ${hours} hours of notice (the standard asks for at least ${RECOMMENDED_NOTICE_HOURS})`);
  });
  return { errors, warnings };
}

// Runs promises a few at a time (to be kind to public nodes). Keeps the order of `items`.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
