// An independent checker: works out every round again from its own Koinos node, and signs the list of finds only when its
// own answer is the same. Several people each run one; the token contract needs enough of their signatures.
//
// Every round's list is locked on the chain first, and the block two later opens it, so the luck does not exist yet when
// the list is fixed. A checker needs no clock and no good timing: one that was away, or starts again, just reads on.
// What checkers stop: changed or cancelled rounds, wrong sums, more than the curve, more than 20 minutes a day at full
// worth for one wallet. What they can't see: whether a real person dug. Whoever runs the server could still add made-up
// players, inside those limits. A server that hides a list stops the payouts, which everyone sees.
import { buildTree, postText } from './finds.js';
import { Ledger } from './ledger.js';
import { listRoot } from './rules.js';

export const OPENS_AFTER = 2; // blocks between the one that locks a list and the one that opens it

export class Checker {
  // signer: this checker's own key. chain: chainReader(...) on the checker's OWN Koinos node. where: { chainId, contract }.
  // game: the wallet that locks the game's rounds. startMs: the token contract's start.
  constructor({ signer, chain, where, game, startMs }) {
    Object.assign(this, { signer, chain, where, game });
    this.books = new Ledger({ startMs });
    this.queue = Promise.resolve();
  }

  get n() { return this.books.n; }

  // One thing at a time: a server that asks twice at once must not mix two rounds up.
  _turn(job) {
    const r = this.queue.then(job);
    this.queue = r.catch(() => {});
    return r;
  }

  /** The next round: { round: { n, ms, list }, height } (where its list was locked). Takes it only as the chain has it. */
  add({ round, height }) {
    return this._turn(async () => {
      if (round.n <= this.n) return;
      if (round.n !== this.n + 1) throw new Error(`I am at list ${this.n}`);
      const mine = { n: round.n, ms: round.ms, list: round.list };
      const root = listRoot(mine);
      if ((await this.chain.heights()).final < height + OPENS_AFTER) throw new Error('its block can still be replaced');
      const locked = await this.chain.lockedAt(height, { by: this.game, round: round.n });
      if (locked?.root !== root) throw new Error('that is not the list on the chain');
      this.books.play(mine, await this.chain.seedAt(height + OPENS_AFTER), locked.time);
    });
  }

  /**
   * Signs { post, n, root, total } (n: the last round in it) only when this checker's own count is the same and the
   * number is the contract's next one. The same number may be signed again: the contract takes each number once.
   */
  sign({ post, n, root, total }) {
    return this._turn(async () => {
      const { posts } = await this.chain.token();
      if (post !== posts + 1) throw new Error(`the contract's next list is number ${posts + 1}`);
      if (this.n !== n) throw new Error(`I am at list ${this.n}, not ${n}`);
      const mine = buildTree(this.where.contract, this.books.found);
      if (mine.root !== root || mine.total !== BigInt(total)) throw new Error('my own count is different: not signed');
      return this.signer.signHash(postText({ ...this.where, post }, mine));
    });
  }
}
