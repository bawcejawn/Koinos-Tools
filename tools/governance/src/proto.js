// A small protobuf reader and writer: just what the governance tracker needs (varints, bytes and
// nested messages). Works in browsers and in Node.js 22+, no dependencies. Every read is bounds
// checked, so a bad answer from a node throws instead of returning made-up values.

export class ProtoError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProtoError';
  }
}

const MAX_U64 = (1n << 64n) - 1n;

// Reads fields one by one. Unknown fields are skipped, as protobuf allows.
export class Reader {
  constructor(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new ProtoError('expected bytes');
    this.bytes = bytes;
    this.pos = 0;
  }

  get done() {
    return this.pos >= this.bytes.length;
  }

  varint() {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (this.pos >= this.bytes.length) throw new ProtoError('message ends in the middle of a number');
      const byte = this.bytes[this.pos];
      this.pos += 1;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        if (result > MAX_U64) throw new ProtoError('number is too large');
        return result;
      }
      shift += 7n;
    }
    throw new ProtoError('number is too long');
  }

  // { field, wire } of the next field.
  tag() {
    const key = this.varint();
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    if (field < 1 || field > 536_870_911) throw new ProtoError('bad field number');
    return { field, wire };
  }

  bytesField() {
    const length = this.varint();
    if (length > BigInt(this.bytes.length - this.pos)) throw new ProtoError('field is longer than the message');
    const start = this.pos;
    this.pos += Number(length);
    return this.bytes.subarray(start, this.pos);
  }

  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 2) this.bytesField();
    else if (wire === 1 || wire === 5) {
      const n = wire === 1 ? 8 : 4;
      if (this.pos + n > this.bytes.length) throw new ProtoError('message ends in the middle of a field');
      this.pos += n;
    } else throw new ProtoError(`unsupported field type ${wire}`);
  }
}

// Reads a whole message: handlers[field](reader, wire) for known fields, the rest are skipped.
// A known field with the wrong wire type is an error.
export function readMessage(bytes, handlers) {
  const reader = new Reader(bytes);
  while (!reader.done) {
    const { field, wire } = reader.tag();
    const handler = handlers[field];
    if (!handler) {
      reader.skip(wire);
      continue;
    }
    const expected = handler.wire;
    if (wire !== expected) throw new ProtoError(`field ${field} has the wrong type`);
    handler.read(reader);
  }
}

export const varintField = (read) => ({ wire: 0, read: (r) => read(r.varint()) });
export const bytesField = (read) => ({ wire: 2, read: (r) => read(r.bytesField()) });

// Writes fields in order. Zero numbers and empty bytes are left out, as proto3 does.
export class Writer {
  constructor() {
    this.parts = [];
  }

  rawVarint(value) {
    let n = BigInt(value);
    if (n < 0n || n > MAX_U64) throw new ProtoError('number out of range');
    const out = [];
    do {
      let byte = Number(n & 0x7fn);
      n >>= 7n;
      if (n) byte |= 0x80;
      out.push(byte);
    } while (n);
    this.parts.push(Uint8Array.from(out));
    return this;
  }

  uint64(field, value) {
    if (BigInt(value) === 0n) return this;
    return this.rawVarint((BigInt(field) << 3n) | 0n).rawVarint(value);
  }

  bytes(field, value) {
    if (!value || value.length === 0) return this;
    this.rawVarint((BigInt(field) << 3n) | 2n).rawVarint(value.length);
    this.parts.push(Uint8Array.from(value));
    return this;
  }

  finish() {
    const length = this.parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(length);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

// Text forms of bytes.
export function toHex(bytes) {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function fromHex(text) {
  if (typeof text !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(text)) throw new ProtoError('not a hex string');
  const out = new Uint8Array((text.length - 2) / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(text.slice(2 + i * 2, 4 + i * 2), 16);
  return out;
}

// base64 and base64url (Koinos nodes use base64url), with or without padding.
export function fromBase64(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(text)) throw new ProtoError('not base64');
  const std = text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (std.length % 4 === 1) throw new ProtoError('not base64');
  const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// base64url WITH its = padding: Koinos nodes refuse arguments without it ("Unable to translate
// request"), and koilib writes it the same way.
export function toBase64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

// Koinos addresses and contract ids are base58 text of their bytes.
export function toBase58(bytes) {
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

export function fromBase58(text) {
  if (typeof text !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(text)) throw new ProtoError('not base58');
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(B58.indexOf(c));
  const out = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of text) {
    if (c !== '1') break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}
