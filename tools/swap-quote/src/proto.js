// Just enough protobuf, base58 and base64url to read Koinos contracts without loading koilib.
// Written for this repo (no third-party code). Runs the same in Node and in the browser.
//
// Every read is strict: a cut-off or malformed answer throws instead of being half-read.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const U64_MAX = 2n ** 64n - 1n;

// A Koinos address: base58 text of 25 bytes (version byte, 20-byte hash, 4-byte checksum).
// The checksum is not verified here (that needs SHA-256); addresses typed by a person are
// never used by this tool, only fixed ones and those the chain returns.
export function isAddress(text) {
  if (typeof text !== 'string' || !/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(text)) return false;
  try {
    return base58Decode(text).length === 25;
  } catch {
    return false;
  }
}

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

export function base58Decode(text) {
  let n = 0n;
  for (const c of String(text)) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new TypeError('not base58');
    n = n * 58n + BigInt(i);
  }
  const out = [];
  while (n > 0n) {
    out.unshift(Number(n & 255n));
    n >>= 8n;
  }
  for (const c of String(text)) {
    if (c !== '1') break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}

// Koinos nodes use base64url with padding.
export function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

export function fromBase64Url(text) {
  if (text === undefined || text === null || text === '') return new Uint8Array(0);
  if (typeof text !== 'string' || !/^[A-Za-z0-9_\-+/]*={0,2}$/.test(text)) throw new TypeError('bad base64 in the node answer');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function varint(value) {
  let v = BigInt(value);
  if (v < 0n || v > U64_MAX) throw new RangeError('varint out of range');
  const out = [];
  do {
    let b = Number(v & 127n);
    v >>= 7n;
    if (v) b |= 128;
    out.push(b);
  } while (v);
  return out;
}

// Encoders for one field each. Join them with concat().
export const uintField = (field, value) => [...varint(field << 3), ...varint(value)];
export const bytesField = (field, bytes) => [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
export const stringField = (field, text) => bytesField(field, [...new TextEncoder().encode(text)]);
export const addressField = (field, address) => {
  if (!isAddress(address)) throw new TypeError(`not a Koinos address: ${String(address).slice(0, 40)}`);
  return bytesField(field, [...base58Decode(address)]);
};
export const encode = (...parts) => toBase64Url(Uint8Array.from(parts.flat()));

// Decodes one message into [[field, value]] in order: value is a BigInt (varint) or Uint8Array
// (length-delimited). Fixed 32/64-bit fields are skipped safely; group wire types are refused.
export function decodeFields(bytes) {
  const out = [];
  let i = 0;
  const readVarint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (i >= bytes.length) throw new Error('bad protobuf: cut off');
      const b = bytes[i++];
      result |= BigInt(b & 127) << shift;
      if (!(b & 128)) break;
      shift += 7n;
      if (shift > 63n) throw new Error('bad protobuf: varint too long');
    }
    if (result > U64_MAX) throw new Error('bad protobuf: number too large');
    return result;
  };
  while (i < bytes.length) {
    const key = readVarint();
    const field = Number(key >> 3n);
    const type = Number(key & 7n);
    if (field === 0) throw new Error('bad protobuf: field 0');
    if (type === 0) out.push([field, readVarint()]);
    else if (type === 2) {
      const len = Number(readVarint());
      if (i + len > bytes.length) throw new Error('bad protobuf: cut off');
      out.push([field, bytes.slice(i, i + len)]);
      i += len;
    } else if (type === 1 || type === 5) {
      const len = type === 1 ? 8 : 4;
      if (i + len > bytes.length) throw new Error('bad protobuf: cut off');
      i += len;
    } else throw new Error(`bad protobuf: wire type ${type}`);
  }
  return out;
}

// Last value of each field (protobuf's rule for repeated non-repeated fields), plus lists.
export function fieldMap(bytes) {
  const one = new Map();
  const all = new Map();
  for (const [f, v] of decodeFields(bytes)) {
    one.set(f, v);
    if (!all.has(f)) all.set(f, []);
    all.get(f).push(v);
  }
  return {
    uint: (f) => {
      const v = one.get(f);
      if (v === undefined) return 0n;
      if (typeof v !== 'bigint') throw new Error(`bad protobuf: field ${f} is not a number`);
      return v;
    },
    bytes: (f) => {
      const v = one.get(f);
      if (v === undefined) return new Uint8Array(0);
      if (!(v instanceof Uint8Array)) throw new Error(`bad protobuf: field ${f} is not bytes`);
      return v;
    },
    string: (f) => new TextDecoder('utf-8', { fatal: true }).decode(fieldMapBytes(one, f)),
    address: (f) => {
      const v = fieldMapBytes(one, f);
      if (v.length !== 25) throw new Error(`bad protobuf: field ${f} is not an address`);
      return base58Encode(v);
    },
    list: (f) => (all.get(f) || []).map((v) => {
      if (!(v instanceof Uint8Array)) throw new Error(`bad protobuf: field ${f} is not a message`);
      return v;
    }),
  };
}

function fieldMapBytes(map, f) {
  const v = map.get(f);
  if (v === undefined) return new Uint8Array(0);
  if (!(v instanceof Uint8Array)) throw new Error(`bad protobuf: field ${f} is not bytes`);
  return v;
}
