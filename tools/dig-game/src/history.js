// Every final round and where its list was locked, one line each, in a file: what the checkers read. Nothing is kept in
// memory but where each line starts.
import { closeSync, fstatSync, fsyncSync, ftruncateSync, openSync, readSync, writeSync } from 'node:fs';

export class History {
  constructor(path) {
    closeSync(openSync(path, 'a')); // makes it when it is not there
    this.fd = openSync(path, 'r+'); // not 'a+': Windows can't cut a file opened for adding
    this.starts = [0];
    const { size } = fstatSync(this.fd);
    const part = Buffer.alloc(1 << 20);
    for (let at = 0; at < size;) {
      const got = readSync(this.fd, part, 0, part.length, at);
      for (let i = 0; i < got; i += 1) if (part[i] === 10) this.starts.push(at + i + 1);
      at += got;
    }
    ftruncateSync(this.fd, this.starts[this.starts.length - 1]); // half a line from a crash: the server adds that round again
  }

  get length() { return this.starts.length - 1; }

  /** Round n is line n. */
  add(entry) {
    if (entry.round.n !== this.length + 1) throw new Error(`list ${entry.round.n} came after list ${this.length}`);
    const line = Buffer.from(`${JSON.stringify(entry)}\n`);
    if (writeSync(this.fd, line, 0, line.length, this.starts[this.length]) !== line.length) { ftruncateSync(this.fd, this.starts[this.length]); throw new Error('the rounds file is full'); }
    fsyncSync(this.fd);
    this.starts.push(this.starts[this.length] + line.length);
  }

  get(n) {
    const [from, to] = [this.starts[n - 1], this.starts[n]];
    if (to === undefined) return null;
    const b = Buffer.alloc(to - from);
    readSync(this.fd, b, 0, b.length, from);
    return JSON.parse(b);
  }

  close() { closeSync(this.fd); }
}
