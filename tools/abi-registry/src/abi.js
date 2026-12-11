import { isMainnetChainId } from '../../kit/src/chain-id.js';
// Contract ABI registry: check, clean up and look up contract ABIs (the names, entry points and
// argument types of a contract's functions), so any app can show a contract call in words.
//
// An ABI can come from three places, in this order of trust:
//   1. this registry (site/abi-registry/registry.json): a reviewed file with a pinned source link;
//   2. the token list: a token there answers the standard token functions (KCS-4);
//   3. the chain: whoever uploaded a contract may have attached an ABI. Nobody checks it, so it can
//      be wrong or even misleading. Pages say so.
//
// No dependencies: the same file runs in Node 22+ and in the browser. Nothing here signs or sends.

export const REGISTRY_STANDARD = 'koinos-abi-registry/1';
export const ABI_INDEX_STANDARD = 'koinos-abi-index/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// Limits, so a huge or hostile ABI (from the chain, anyone can upload one) cannot hang a page.
export const MAX_ABI_BYTES = 512 * 1024;
export const MAX_METHODS = 300;
export const MAX_EVENTS = 300;
export const MAX_DESCRIPTION = 500;

const METHOD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,15}$/;
const EVENT_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,127}$/;
const BASE64 = /^[A-Za-z0-9+/_-]*={0,2}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf']);
const ID = /^[a-z0-9][a-z0-9-]{1,47}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const GITHUB_PINNED = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[0-9a-f]{40}\/[\w./-]+$/;
const NPM_PINNED = /^https:\/\/www\.npmjs\.com\/package\/(@[\w.-]+\/)?[\w.-]+\/v\/\d+\.\d+\.\d+$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// An entry point as a whole number. ABIs write it as a number (koilib) or as hex text ("0x859facc5",
// older Koinos tools).
export function parseEntryPoint(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) return value;
  if (typeof value === 'string' && /^0x[0-9a-fA-F]{1,8}$/.test(value)) return Number.parseInt(value.slice(2), 16);
  if (typeof value === 'string' && /^\d{1,10}$/.test(value) && Number(value) <= 0xffffffff) return Number(value);
  return null;
}

export const entryHex = (n) => `0x${n.toString(16).padStart(8, '0')}`;

function typeName(value, where) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 200 || !TYPE_NAME.test(value)) throw new Error(`${where}: not a valid type name`);
  return value;
}

// koilib_types is handed to protobufjs when decoding. Refuse keys that could reach an object's
// prototype, and absurd nesting, anywhere inside it (an ABI from the chain can be written by anyone).
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Names and strings inside koilib_types: plain identifiers only (a dotted path for type references, and an
// option name in brackets like "(btype)"). protobufjs builds code from type and field names, so a name with
// code characters in it (CVE-2026-41242) is refused here, as one more guard after "never decode with a chain
// ABI in the browser" (audit AB-043).
const TYPE_KEY = /^\(?[A-Za-z_][A-Za-z0-9_.]{0,127}\)?$/;
const TYPE_REF = /^\.?[A-Za-z_][A-Za-z0-9_.]{0,127}$/;
// Other strings (option values such as a go_package path): no quotes, backslashes or line breaks.
const PLAIN_TEXT = /^[^"'`\\\u0000-\u001f\u2028\u2029]{0,256}$/;
const REF_KEYS = new Set(['type', 'keyType', 'extend']);
function checkPlainTree(value, depth = 0, parentKey = '') {
  if (depth > 40) throw new Error('ABI "koilib_types" is nested too deeply');
  if (typeof value === 'string') {
    const ok = REF_KEYS.has(parentKey) ? TYPE_REF.test(value) : PLAIN_TEXT.test(value);
    if (!ok) throw new Error(`ABI "koilib_types" has a name with characters that are not allowed: ${value.slice(0, 40)}`);
    return;
  }
  if (Array.isArray(value)) { for (const v of value) checkPlainTree(v, depth + 1, parentKey); return; }
  if (value === null || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) throw new Error(`ABI "koilib_types" has a forbidden key: ${key}`);
    if (!TYPE_KEY.test(key)) throw new Error(`ABI "koilib_types" has a name with characters that are not allowed: ${key.slice(0, 40)}`);
    checkPlainTree(value[key], depth + 1, key);
  }
}

// The base64 "types" field is a protobuf FileDescriptorSet: protobufjs builds code from the names in it too
// (CVE-2026-41242), so every text inside it must be a plain name (audit AB-043, TB-ABI-1). The descriptor is walked
// as raw protobuf: each length-delimited field that is printable text is checked; one that parses as a message is
// walked too. Text with quotes, a backslash, ; { } or line breaks is refused.
const DESCRIPTOR_TEXT = /^[A-Za-z0-9_.\-/ ()[\]=,:+*<>@#$%&!?^|~]*$/;
function b64Bytes(text) {
  const bin = typeof atob === 'function' ? atob(text.replace(/-/g, '+').replace(/_/g, '/')) : Buffer.from(text, 'base64').toString('binary');
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function walkDescriptor(bytes, depth = 0) {
  if (depth > 40) throw new Error('ABI "types" is nested too deeply');
  let at = 0;
  const varint = () => {
    let v = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (at >= bytes.length) throw new Error('cut');
      const b = bytes[at++];
      v |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return v;
    }
    throw new Error('bad varint');
  };
  while (at < bytes.length) {
    const key = varint();
    const wire = Number(key & 7n);
    if (key >> 3n === 0n) throw new Error('field 0');
    if (wire === 0) varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const len = Number(varint());
      if (len < 0 || at + len > bytes.length) throw new Error('cut');
      const part = bytes.subarray(at, at + len);
      at += len;
      checkDescriptorPart(part, depth);
    } else throw new Error('bad wire type');
    if (at > bytes.length) throw new Error('cut');
  }
}
function checkDescriptorPart(part, depth) {
  const printable = part.every((b) => b >= 0x20 && b < 0x7f);
  if (printable) {
    const text = String.fromCharCode(...part);
    if (!DESCRIPTOR_TEXT.test(text)) throw new Error(`ABI "types" has a name with characters that are not allowed: ${text.slice(0, 40)}`);
    return;
  }
  try {
    walkDescriptor(part, depth + 1);
  } catch (e) {
    if (/not allowed|nested too deeply/.test(e.message)) throw e;
    // not a message: binary bytes (a packed list or a default value), never a name protobufjs builds code from
    if (part.some((b) => b === 0x22 || b === 0x27 || b === 0x60 || b === 0x5c || b === 0x3b || b === 0x7b || b === 0x7d)) {
      throw new Error('ABI "types" has text with characters that are not allowed');
    }
  }
}

// Checks an ABI and returns a clean copy in the form koilib uses: every method with a numeric
// entry_point, read_only true/false, argument and return type names. Accepts the ABI as an object or
// as JSON text (the form the chain keeps). Throws with a plain message when it is not a usable ABI.
export function normalizeAbi(input) {
  let abi = input;
  if (typeof input === 'string') {
    if (input.length > MAX_ABI_BYTES) throw new Error(`ABI is too big (over ${MAX_ABI_BYTES / 1024} KB)`);
    try {
      abi = JSON.parse(input);
    } catch {
      throw new Error('ABI is not valid JSON');
    }
  } else if (JSON.stringify(input ?? null).length > MAX_ABI_BYTES) {
    throw new Error(`ABI is too big (over ${MAX_ABI_BYTES / 1024} KB)`);
  }
  if (!isObject(abi)) throw new Error('ABI must be a JSON object');
  if (!isObject(abi.methods)) throw new Error('ABI has no "methods" list');
  const names = Object.keys(abi.methods);
  if (names.length > MAX_METHODS) throw new Error(`ABI has more than ${MAX_METHODS} methods`);
  const methods = {};
  const seen = new Map();
  for (const name of names) {
    if (!METHOD_NAME.test(name) || RESERVED.has(name)) throw new Error(`method "${String(name).slice(0, 64)}": not a valid name`);
    const m = abi.methods[name];
    if (!isObject(m)) throw new Error(`method ${name}: must be an object`);
    const entry = parseEntryPoint(m.entry_point ?? m['entry-point']);
    if (entry === null) throw new Error(`method ${name}: missing or bad entry point`);
    if (seen.has(entry)) throw new Error(`methods ${seen.get(entry)} and ${name} have the same entry point ${entryHex(entry)}`);
    seen.set(entry, name);
    const readOnly = m.read_only ?? m['read-only'] ?? false;
    if (typeof readOnly !== 'boolean') throw new Error(`method ${name}: read_only must be true or false`);
    const clean = {
      argument: typeName(m.argument, `method ${name} argument`),
      return: typeName(m.return, `method ${name} return`),
      entry_point: entry,
      read_only: readOnly,
    };
    if (m.description !== undefined) {
      if (typeof m.description !== 'string') throw new Error(`method ${name}: description must be text`);
      if (m.description) clean.description = m.description.slice(0, MAX_DESCRIPTION);
    }
    methods[name] = clean;
  }
  const out = { methods };
  if (abi.events !== undefined) {
    if (!isObject(abi.events)) throw new Error('ABI "events" must be an object');
    const events = Object.keys(abi.events);
    if (events.length > MAX_EVENTS) throw new Error(`ABI has more than ${MAX_EVENTS} events`);
    out.events = {};
    for (const name of events) {
      if (!EVENT_NAME.test(name) || RESERVED.has(name)) throw new Error(`event "${String(name).slice(0, 64)}": not a valid name`);
      const e = abi.events[name];
      if (!isObject(e)) throw new Error(`event ${name}: must be an object`);
      const type = typeName(e.type ?? e.argument, `event ${name} type`);
      if (!type) throw new Error(`event ${name}: no type`);
      out.events[name] = { type };
    }
  }
  if (abi.types !== undefined) {
    if (typeof abi.types !== 'string' || !BASE64.test(abi.types)) throw new Error('ABI "types" must be base64 text (a protobuf descriptor)');
    if (abi.types) {
      try {
        walkDescriptor(b64Bytes(abi.types));
      } catch (e) {
        throw new Error(/not allowed|nested too deeply/.test(e.message) ? e.message : 'ABI "types" is not a readable protobuf descriptor');
      }
    }
    if (abi.types) out.types = abi.types;
  }
  if (abi.koilib_types !== undefined) {
    if (!isObject(abi.koilib_types)) throw new Error('ABI "koilib_types" must be an object');
    checkPlainTree(abi.koilib_types);
    out.koilib_types = abi.koilib_types;
  }
  return out;
}

// The methods of a clean ABI as rows, for tables and plain-word explanations.
export function methodList(abi) {
  return Object.entries(abi.methods).map(([name, m]) => ({
    name,
    entryPoint: m.entry_point,
    entryHex: entryHex(m.entry_point),
    readOnly: m.read_only,
    argument: m.argument,
    returns: m.return,
    description: m.description ?? '',
  }));
}

// The method with this entry point (a number or hex text), or null.
export function findMethod(abi, entryPoint) {
  const n = parseEntryPoint(entryPoint);
  if (n === null) return null;
  for (const [name, m] of Object.entries(abi.methods)) if (m.entry_point === n) return { name, ...m };
  return null;
}

// Compares two ABIs by their methods' names and entry points.
export function compareAbis(a, b) {
  const key = (abi) => new Set(Object.entries(abi.methods).map(([name, m]) => `${name}@${entryHex(m.entry_point)}`));
  const ka = key(a);
  const kb = key(b);
  const onlyA = [...ka].filter((k) => !kb.has(k));
  const onlyB = [...kb].filter((k) => !ka.has(k));
  return { same: onlyA.length === 0 && onlyB.length === 0, onlyA, onlyB };
}

// Same ABI, same text: keys in a fixed order, so equal ABIs give equal text (and equal fingerprints).
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// ---- the registry file ----

// Checks registry.json. abiFiles maps each "file" path to its parsed content (when given, each file
// is checked too). Returns a list of problems in plain words; empty means fine.
export function validateRegistry(registry, { abiFiles } = {}) {
  const problems = [];
  const say = (m) => problems.push(m);
  if (!isObject(registry)) return ['the registry is not a JSON object'];
  if (registry.standard !== REGISTRY_STANDARD) say(`standard must be ${REGISTRY_STANDARD}`);
  if (registry.network !== 'mainnet') say('network must be mainnet');
  if (!isMainnetChainId(registry.chainId)) say('chainId must be the mainnet chain id');
  if (!DATE.test(registry.updated ?? '')) say('updated must be a date like 2026-12-05');
  if (!Array.isArray(registry.abis) || registry.abis.length === 0) return [...problems, 'abis must be a non-empty list'];
  if (!Array.isArray(registry.contracts)) return [...problems, 'contracts must be a list'];
  const ids = new Map();
  for (const [i, a] of registry.abis.entries()) {
    const where = `abis[${i}]${a?.id ? ` (${a.id})` : ''}`;
    if (!isObject(a)) { say(`${where}: must be an object`); continue; }
    if (!ID.test(a.id ?? '')) say(`${where}: id must be lowercase letters, digits and dashes`);
    if (ids.has(a.id)) say(`${where}: id is listed twice`);
    ids.set(a.id, a);
    if (typeof a.name !== 'string' || !a.name || a.name.length > 80) say(`${where}: name must be short text`);
    if (!['contract', 'standard'].includes(a.kind)) say(`${where}: kind must be contract or standard`);
    if (a.file !== `abis/${a.id}.json`) say(`${where}: file must be abis/${a.id}.json`);
    const s = a.source;
    if (!isObject(s)) say(`${where}: source is missing (where the ABI comes from)`);
    else {
      if (s.onChain !== undefined) {
        // Copied from the ABI the contract's uploader attached on chain, pinned to the code it came with.
        if (!KOINOS_ADDRESS.test(s.onChain ?? '')) say(`${where}: source.onChain must be the contract address the ABI was read from`);
        if (!SHA256_HEX.test(s.codeSha256 ?? '')) say(`${where}: source.codeSha256 must be the code fingerprint (64 hex) the ABI was read with`);
        if (!DATE.test(s.copied ?? '')) say(`${where}: source.copied must be the date the ABI was read, like 2026-12-05`);
        if (s.url !== undefined) say(`${where}: source has both url and onChain; use one`);
      } else if (!GITHUB_PINNED.test(s.url ?? '') && !NPM_PINNED.test(s.url ?? '')) say(`${where}: source.url must be a GitHub file at a fixed commit, an npm package at a fixed version, or onChain`);
      if (typeof s.license !== 'string' || !s.license) say(`${where}: source.license is missing`);
      if (typeof s.author !== 'string' || !s.author) say(`${where}: source.author is missing`);
    }
    if (a.note !== undefined && (typeof a.note !== 'string' || a.note.length > 300)) say(`${where}: note must be short text`);
    if (abiFiles) {
      const file = abiFiles[a.file];
      if (file === undefined) say(`${where}: ${a.file} is missing`);
      else {
        try {
          const clean = normalizeAbi(file);
          if (canonicalJson(clean) !== canonicalJson(file)) say(`${where}: ${a.file} is not in clean form (run: npm run abi-registry -- normalize <file>)`);
        } catch (e) {
          say(`${where}: ${a.file}: ${e.message}`);
        }
      }
    }
  }
  const addresses = new Set();
  for (const [i, c] of registry.contracts.entries()) {
    const where = `contracts[${i}]${c?.name ? ` (${c.name})` : ''}`;
    if (!isObject(c)) { say(`${where}: must be an object`); continue; }
    if (!KOINOS_ADDRESS.test(c.address ?? '')) say(`${where}: address is not a Koinos address`);
    if (addresses.has(c.address)) say(`${where}: address is listed twice`);
    addresses.add(c.address);
    if (typeof c.name !== 'string' || !c.name || c.name.length > 80) say(`${where}: name must be short text`);
    const abi = ids.get(c.abi);
    if (!abi) say(`${where}: abi "${c.abi}" is not in the abis list`);
    if (!Array.isArray(c.probe) || c.probe.length === 0) say(`${where}: probe must list read-only methods the mainnet check calls`);
    else if (abi && abiFiles?.[abi.file]) {
      const methods = abiFiles[abi.file].methods ?? {};
      for (const p of c.probe) {
        if (!methods[p]) say(`${where}: probe method ${p} is not in ${abi.file}`);
        else if (!methods[p].read_only) say(`${where}: probe method ${p} is not read-only`);
      }
    }
    if (c.checked !== null && !DATE.test(c.checked ?? '')) say(`${where}: checked must be a date or null`);
  }
  return problems;
}

// Which ABI fits this address, from the registry or the token list (tokens get the standard token
// ABI). Returns { from: 'registry' | 'token-list', abiId, name } or null. The chain is asked separately.
export function lookup(address, { registry, tokens = [] } = {}) {
  const hit = registry?.contracts?.find((c) => c.address === address);
  if (hit) return { from: 'registry', abiId: hit.abi, name: hit.name, checked: hit.checked ?? null };
  const token = tokens.find((t) => t?.address === address);
  if (token) {
    const standard = registry?.abis?.find((a) => a.kind === 'standard' && a.id === 'kcs4');
    if (standard) return { from: 'token-list', abiId: standard.id, name: `${token.name ?? ''} (${token.symbol ?? ''})`.trim(), tier: token.tier ?? 'verified' };
  }
  return null;
}
