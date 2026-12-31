// The dug ground on disk: one fixed-size record per 64x64 area, written again only when that area changed. So a round's
// save costs the same in a small world and in a huge one.
import { closeSync, fstatSync, ftruncateSync, openSync, readSync, writeSync } from 'node:fs';
import { CHUNK } from './ground.js';

const BITS = (CHUNK * CHUNK) / 8;
const SIZE = 8 + BITS; // column, row, holes

export class GroundFile {
  constructor(path) {
    closeSync(openSync(path, 'a')); // makes it when it is not there
    this.fd = openSync(path, 'r+');
    this.slots = new Map(); // area -> which record
    this.free = [];
    this.next = Math.floor(fstatSync(this.fd).size / SIZE);
  }

  /** Every area on disk: Map(area -> holes). */
  load() {
    const chunks = new Map();
    const b = Buffer.alloc(SIZE);
    for (let i = 0; i < this.next; i += 1) {
      readSync(this.fd, b, 0, SIZE, i * SIZE);
      const key = `${b.readUInt32BE(0)},${b.readUInt32BE(4)}`;
      if (this.slots.has(key)) { this.free.push(i); continue; }
      this.slots.set(key, i);
      chunks.set(key, new Uint8Array(b.subarray(8)));
    }
    return chunks;
  }

  /** Writes the changed areas; one that caved in gives its record to a new one. */
  save(chunks, changed) {
    for (const key of changed) if (!chunks.has(key) && this.slots.has(key)) { this.free.push(this.slots.get(key)); this.slots.delete(key); }
    const b = Buffer.alloc(SIZE);
    for (const key of changed) {
      const bits = chunks.get(key);
      if (!bits) continue;
      if (!this.slots.has(key)) this.slots.set(key, this.free.pop() ?? this.next++);
      const [c, r] = key.split(',').map(Number);
      b.writeUInt32BE(c, 0);
      b.writeUInt32BE(r, 4);
      b.set(bits, 8);
      if (writeSync(this.fd, b, 0, SIZE, this.slots.get(key) * SIZE) !== SIZE) throw new Error('the ground file is full');
    }
    changed.clear();
  }

  /** For a new world: ground of an old one must not come back. */
  clear() { ftruncateSync(this.fd, 0); this.next = 0; }

  close() { closeSync(this.fd); }
}
