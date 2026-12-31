// The books: pots, running totals and each day's rocks, worked out from the locked lists and their blocks alone. The game
// and every checker keep their own; the same rounds always give the same answer, also about which rounds don't count.
import { BAG, FULL_ROCKS, emptyPots, openRound } from './rules.js';

const DAY_MS = 86_400_000;
export const LATE_MS = 120_000; // a list that took longer to reach the chain does not count

export class Ledger {
  constructor({ startMs = 0, pots = emptyPots(), found = new Map(), days = new Map(), total = 0n, n = 0 } = {}) {
    Object.assign(this, { startMs, pots: { ...pots }, found: new Map(found), days: new Map(days), total, n }); // days: `day|address` -> full-worth rocks
  }

  copy() { return new Ledger(this); }

  _next(n) { if (n !== this.n + 1) throw new Error(`list ${n} came after list ${this.n}`); }

  // Why a round does not count. Decided before anyone knew the luck: the list and its block's time are all it uses.
  _problem({ ms, list }, time) {
    if (ms < this.pots.at) return 'its time goes backwards';
    if (Math.abs(this.startMs + ms - time) > LATE_MS) return 'it reached the chain too late';
    // around midnight a bag may count for the wrong day: one bag of room
    if (list.some(([who, rocks, tenths]) => tenths === 10 && (this.days.get(this._key(ms, who)) ?? 0) + rocks > FULL_ROCKS + BAG)) return 'more than 20 minutes at full worth';
    return '';
  }

  _key(ms, who) { return `${Math.floor((this.startMs + ms) / DAY_MS)}|${who}`; }

  /** The next round, with its block's seed and the time its list reached the chain. Returns what was found, or { why } when it does not count. */
  play(round, seed, time) {
    this._next(round.n);
    const why = this._problem(round, time);
    if (why) { this.n = round.n; return { why }; } // its tokens stay in the ground
    const day = Math.floor((this.startMs + round.ms) / DAY_MS);
    for (const k of this.days.keys()) { // oldest first
      if (Number(k.split('|')[0]) >= day - 1) break;
      this.days.delete(k);
    }
    for (const [who, rocks, tenths] of round.list) if (tenths === 10) this.days.set(this._key(round.ms, who), (this.days.get(this._key(round.ms, who)) ?? 0) + rocks);
    return this.apply(round, seed);
  }

  apply(round, seed) {
    this._next(round.n);
    const r = openRound(this.pots, round, seed);
    for (const [who, u] of r.got) {
      this.found.set(who, (this.found.get(who) ?? 0n) + u);
      this.total += u;
    }
    this.n = round.n;
    return r;
  }
}
