// The one shared world, with no network code: who digs where, every hole, rocks, rounds and running totals.
import { Ledger } from './ledger.js';
import { BAG, FULL_ROCKS, listRoot, usualDay } from './rules.js';
import { CHUNK, WIDTH, chunkKey, sparkle } from './ground.js';

export { CHUNK, WIDTH };
export const STEP_MS = 330;  // digging one block of earth (the page takes 345, so a late message is never refused)
export const FALL_MS = 80;   // moving through a hole that is already there
const SAVE_UP_MS = 6_000;    // moves a slow connection may send late
const ROCK_EVERY = 10;       // blocks of earth per rock; a sparkle gives one at once
const DAY_MS = 86_400_000;

export class World {
  // startMs: when the release started (the token contract's own time). limits.areas: how much ground is
  // kept; past that, what nobody dug in for the longest time caves in and is new earth again. limits.perIp: players a day at full worth from
  // one connection (0 = no limit), walletsPerIp: past this many the rest find no rocks at all, so nobody fills the books with
  // throwaway wallets. High enough for a school or a family.
  constructor({ startMs, now = Date.now, limits = {}, chunks = new Map() } = {}) {
    this.now = now;
    this.startMs = startMs ?? now();
    this.limits = { perIp: 20, walletsPerIp: 60, areas: 200_000, ...limits };
    this.players = new Map(); // address -> player, for everyone who ever dug
    this.chunks = chunks;     // chunk key -> bitmap of dug blocks, the longest untouched first
    this.changed = new Set(); // areas to write to disk
    this.fresh = [];          // blocks dug since the last takeFresh()
    this.ips = new Map();
    this.books = new Ledger({ startMs: this.startMs });  // what players see at once
    this.final = new Ledger({ startMs: this.startMs });  // the same, only up to blocks that can no longer be replaced: the only totals posted
    this.recent = [];           // opened, not final yet: { round, seed, time }
    this.roundNo = 0;
    this.lastMs = 0;
    this.inRound = new Map();
    this.locked = null;
    this.usual = 0;
    this.nextId = 1;
    this.camp = 0;
  }

  day() { return Math.floor(this.now() / DAY_MS); }

  isDug(c, r) {
    if (r < 0) return true;
    const bits = this.chunks.get(chunkKey(c, r));
    if (!bits) return false;
    const i = (c % CHUNK) + (r % CHUNK) * CHUNK;
    return ((bits[i >> 3] >> (i & 7)) & 1) === 1;
  }

  _dig(c, r) {
    const key = chunkKey(c, r);
    let bits = this.chunks.get(key);
    if (bits) this.chunks.delete(key); // back in as the newest
    else {
      bits = new Uint8Array((CHUNK * CHUNK) / 8);
      if (this.chunks.size >= this.limits.areas) {
        const [oldest] = this.chunks.keys();
        this.chunks.delete(oldest);
        this.changed.add(oldest);
      }
    }
    this.chunks.set(key, bits);
    this.changed.add(key);
    const i = (c % CHUNK) + (r % CHUNK) * CHUNK;
    bits[i >> 3] |= 1 << (i & 7);
    this.fresh.push([c, r]);
  }

  takeFresh() { return this.fresh.splice(0); }

  // Newcomers start in groups of 12, a few steps apart, so nobody digs alone.
  _startColumn() {
    if (this.nextId % 12 === 1) this.camp = Math.floor(((this.nextId * 0.618034) % 1) * WIDTH);
    return (this.camp + ((this.nextId * 5) % 12) * 2) % WIDTH;
  }

  /** address must be proven by the caller (a signed greeting). Everyone starts at the surface. */
  join(address, ip = '') {
    let p = this.players.get(address);
    if (!p) this.players.set(address, (p = { address, id: this.nextId, day: -1, rocks: 0, tired: false }));
    p.c = this._startColumn();
    this.nextId += 1;
    Object.assign(p, { ip, r: -1, at: this.now(), gap: 0 });
    return p;
  }

  /** One batch of moves ('d', 'l', 'r'). Time comes from here, so sending faster digs nothing extra. Returns moves done. */
  dig(p, moves) {
    if (typeof moves !== 'string' || moves.length > 200 || /[^dlr]/.test(moves)) throw new Error('bad moves');
    const t = this.now();
    p.at = Math.max(p.at, t - SAVE_UP_MS);
    let done = 0;
    for (const m of moves) {
      let { c, r } = p;
      if (m === 'd' || r < 0) r += 1;
      else c = (c + (m === 'l' ? WIDTH - 1 : 1)) % WIDTH;
      const hollow = this.isDug(c, r);
      const cost = hollow ? FALL_MS : STEP_MS;
      if (p.at + cost > t) break;
      p.at += cost;
      p.c = c;
      p.r = r;
      done += 1;
      if (hollow) continue; // only new earth holds rocks
      this._dig(c, r);
      p.gap += sparkle(c, r) ? ROCK_EVERY : 1;
      if (p.gap < ROCK_EVERY) continue;
      p.gap -= ROCK_EVERY;
      this._rock(p);
    }
    return done;
  }

  _rock(p) {
    const day = this.day();
    if (p.day !== day) {
      p.day = day;
      p.rocks = 0;
      const k = `${day}|${p.ip}`;
      p.nth = (this.ips.get(k) ?? 0) + 1;
      this.ips.set(k, p.nth);
    }
    if (this.limits.walletsPerIp > 0 && p.nth > this.limits.walletsPerIp) return;
    let e = this.inRound.get(p.address);
    if (!e) this.inRound.set(p.address, (e = { rocks: 0, tenths: 10 }));
    if (e.rocks >= BAG) return;
    if (!e.rocks) {
      p.tired = p.rocks + BAG > FULL_ROCKS || (this.limits.perIp > 0 && p.nth > this.limits.perIp);
      e.tenths = p.tired ? 1 : 10;
    }
    e.rocks += 1;
    p.rocks += 1;
  }

  bagOf(p) { return this.inRound.get(p.address)?.rocks ?? 0; }

  /** Closes the round. Its fingerprint goes on the chain next; the block after that opens it. */
  lock() {
    if (this.locked) throw new Error('open the last list first');
    const list = [...this.inRound].filter(([, e]) => e.rocks).map(([who, e]) => [who, e.rocks, e.tenths]).sort(([a], [b]) => (a < b ? -1 : 1));
    this.inRound = new Map();
    this.roundNo += 1;
    const round = { n: this.roundNo, ms: (this.lastMs = Math.max(this.lastMs, this.now() - this.startMs)), list };
    this.locked = { ...round, root: listRoot(round) };
    const today = `${this.day()}|`;
    if (this.ips.size > 10_000) for (const k of this.ips.keys()) if (!k.startsWith(today)) this.ips.delete(k);
    return this.locked;
  }

  /** Opens the locked list as soon as its block exists. time: of the block that holds its fingerprint. */
  open(seed, time) {
    const round = this.locked;
    if (!round) throw new Error('nothing is locked');
    const r = this.books.play(round, seed, time);
    this.recent.push({ round, seed, time });
    this.locked = null;
    if (r.why) this._giveBack(round);
    else if (round.list.length) this.usual = usualDay(r);
    return { ...r, round };
  }

  // A round that does not count uses up nobody's 20 minutes.
  _giveBack(round) { for (const [who, rocks] of round.list) { const p = this.players.get(who); if (p) p.rocks = Math.max(0, p.rocks - rocks); } }

  /**
   * Called when the oldest open round's block can no longer be replaced. A block is very rarely swapped for another in
   * its first minutes; then what players saw is worked out again from the final one. Returns true if that happened.
   */
  settle(n, seed, time) {
    const [first] = this.recent;
    if (first?.round.n !== n) throw new Error(`list ${n} is not the next to settle`);
    this.recent.shift();
    this.final.play(first.round, seed, time);
    if (first.time === time && Buffer.compare(Buffer.from(first.seed), Buffer.from(seed)) === 0) return false;
    this.books = this.final.copy();
    for (const r of this.recent) this.books.play(r.round, r.seed, r.time);
    return true;
  }

  /** Everything needed to go on after a restart, a locked round too, but for the ground (src/ground-file.js). Rocks still in a bag are lost. */
  save() {
    const books = (b) => ({ pots: b.pots, n: b.n, total: String(b.total), found: [...b.found].map(([a, u]) => [a, String(u)]), days: [...b.days] });
    return {
      locked: this.locked, startMs: this.startMs, roundNo: this.roundNo, lastMs: this.lastMs, nextId: this.nextId, usual: this.usual, final: books(this.final),
      recent: this.recent.map((r) => ({ ...r, seed: Buffer.from(r.seed).toString('hex') })),
      players: [...this.players.values()].map(({ address, id, day, rocks, nth, ip, looks }) => ({ address, id, day, rocks, nth, ip, looks })),
      ips: [...this.ips],
    };
  }

  static load(saved, options = {}) {
    const w = new World({ ...options, startMs: saved.startMs });
    Object.assign(w, { roundNo: saved.roundNo, lastMs: saved.lastMs, nextId: saved.nextId, usual: saved.usual, locked: saved.locked });
    const f = saved.final;
    w.final = new Ledger({ startMs: saved.startMs, days: new Map(f.days), pots: f.pots, n: f.n, total: BigInt(f.total), found: new Map(f.found.map(([a, u]) => [a, BigInt(u)])) });
    w.recent = saved.recent.map((r) => ({ ...r, seed: Buffer.from(r.seed, 'hex') }));
    w.books = w.final.copy();
    for (const r of w.recent) w.books.play(r.round, r.seed, r.time);
    for (const p of saved.players) w.players.set(p.address, { ...p, tired: false, c: 0, r: -1, at: 0, gap: 0 });
    w.ips = new Map(saved.ips);
    return w;
  }

  foundBy(address) { return this.books.found.get(address) ?? 0n; }
}
