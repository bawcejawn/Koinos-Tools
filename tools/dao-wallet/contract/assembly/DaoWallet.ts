// Koinos Tools DAO wallet (template "koinos-tools-dao-wallet/2"). MIT licensed.
//
// ONE community per contract (Carl, 2026-12-22): a shared wallet with no key. Anyone can send it tokens (its
// treasury). Holders of the DAO's token start a vote that names exactly ONE payment (token, receiver, amount). To vote,
// a holder LOCKS tokens in the proposal: the vote counts exactly the tokens locked, so nobody can vote twice with the
// same tokens. After the vote ends, passed, and a waiting time is over, anyone can press pay: the contract sends
// exactly that payment, once. Rules are fixed at set-up and can never change:
//  - result: "turnout too low" unless yes + no + abstain reach quorum; otherwise "passed" when yes is more than
//    pass_bps / 10000 of yes + no (10000 = some yes and no "no" at all), else "rejected" (as the shared DAO).
//  - late votes: a vote or withdrawal in the last hour that flips the result (passing or not) moves the end to an
//    hour from then, at most 72 hours past the first end, so nobody can win by voting in the final seconds.
//  - waiting time: pay only after delay_hours past the end (everyone sees a payment coming before it can happen).
//    During it, every vote stays locked (borrowed tokens can't leave right after voting yes) and holders can still
//    vote NO on a passed proposal; a vote cast then stays locked for delay_hours more (so borrowed tokens can't veto
//    and leave either); pay checks the result again. Then pay_window_days to pay; after that the vote expires and
//    the tokens stay. A vote that can no longer pass frees its tokens at once (except those late NO votes).
//  - in the last hour of a vote, locked tokens can't be taken back (a free yes-then-withdraw loop can't keep
//    moving the end).
//  - proposing: the proposer locks proposal_threshold tokens (the bond) until the waiting time ends, so one bag
//    passed from wallet to wallet can't start vote after vote.
//  - caps: one payment is at most cap_bps of the treasury of its token; payments of one token in ANY 30 days (a
//    rolling window, kept per day and counted until the END of the day it was paid, so never less than 30 days) are at most month_cap_bps of that token's treasury plus what those payments took. A bad vote
//    can't empty the wallet at once. Below 10000 the last tokens only leave in ever smaller payments, on purpose.
//  - the treasury of a token = what this contract holds of it MINUS every token of it locked for votes (`locked`).
//    A payment can never touch a locked vote: it is refused unless, after it, the contract still holds every locked
//    token, and the token must take exactly the amount (a token that takes more from the sender is refused).
//  - one action at a time: every action takes a busy lock that holds the transaction id, before any read, so nothing
//    a token or a smart wallet runs during an action can call back into another one (audit 2026-12-21).
//  - no owner, no fee, sealed: authorize() refuses every upload and every transaction signed with the contract key,
//    and allows a call in the contract's name only from its own code (the token transfers in withdraw and pay).
//
// Voting choices, tallies, results and the lock come from the Koinos Tools shared DAO contract
// (tools/dao-voting/contract), whose voting parts follow the A Few Pools votes contract by Carl (bawcejawn),
// released under MIT for Koinos Tools (2026-12-05).

import { System, Storage, Protobuf, Arrays, Crypto, authority } from "@koinos/sdk-as";
import { dao_wallet } from "./proto";

export const TEMPLATE = "koinos-tools-dao-wallet/2";

const YES: u32 = 1;
const NO: u32 = 2;
const ABSTAIN: u32 = 3;

const NOT_STARTED: u32 = 0;
const VOTING: u32 = 1;
const PASSED: u32 = 2;
const REJECTED: u32 = 3;
const LOW_TURNOUT: u32 = 4;

const HOUR_MS: u64 = 3600 * 1000;
const DAY_MS: u64 = 24 * HOUR_MS;
const MONTH_MS: u64 = 30 * DAY_MS;
const MAX_START_DELAY_HOURS: u32 = 168;
const MAX_LIST: u32 = 50;
const LATE_MS: u64 = HOUR_MS;           // a flip in the last hour moves the end to an hour from then
const MAX_EXTEND_MS: u64 = 72 * HOUR_MS; // but never more than 72 hours past the first end

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

const SETTINGS_SPACE_ID = 0;  // the rules and the proposal count
const PROPOSALS_SPACE_ID = 1; // id (8 bytes, big endian) -> proposal
const BALLOTS_SPACE_ID = 2;   // id + voter -> ballot
const LOCK_SPACE_ID = 3;      // the transaction inside an action right now (see txId)
const SETUP_SPACE_ID = 4;     // the set-up proof (AB-125)
const LOCKED_SPACE_ID = 5;    // token -> tokens of it locked for votes
const SPENDING_SPACE_ID = 6;  // token -> payments of it in the current 30 days

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

// A Koinos address with a correct checksum (from the Mana Station contract): a typo can't send a payment to a dead
// address.
function isCheckedAddress(a: Uint8Array): bool {
  if (!isAddress(a)) return false;
  const h1 = System.hash(Crypto.multicodec.sha2_256, a.slice(0, 21))!;
  const h2 = System.hash(Crypto.multicodec.sha2_256, h1.slice(2))!;
  for (let k = 0; k < 4; k++) if (h2[2 + k] != a[21 + k]) return false;
  return true;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function ballotKey(id: u64, voter: Uint8Array): Uint8Array {
  const k = new Uint8Array(33);
  k.set(idKey(id), 0);
  k.set(voter, 8);
  return k;
}

function plainText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

// The busy lock holds the id of the transaction that took it (audit AB-001, AB-014, AB-028, AB-029, AB-035).
// Koinos KEEPS a called contract's storage writes when it ends in a failure that its caller ignores
// (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain "busy" flag could stick forever and freeze every
// user. A lock left by an earlier transaction never blocks; only a call back in during the same transaction is
// refused. And every exit after the lock is taken is a System.revert (System.require is one), never System.fail.
function txId(): Uint8Array {
  const v = System.getTransactionField("id");
  System.require(v != null && v!.bytes_value.length > 0, "could not read this transaction's id");
  return v!.bytes_value;
}

// a * b > c * d for u64 values, without overflow (b and d are at most 10000)
function moreThan(a: u64, b: u64, c: u64, d: u64): bool {
  const aHi = (a >> 32) * b, aLo = (a & 0xffffffff) * b;
  const cHi = (c >> 32) * d, cLo = (c & 0xffffffff) * d;
  const aH = aHi + (aLo >> 32), aL = aLo & 0xffffffff;
  const cH = cHi + (cLo >> 32), cL = cLo & 0xffffffff;
  if (aH != cH) return aH > cH;
  return aL > cL;
}

export class DaoWallet {
  contractId: Uint8Array = System.getContractId();

  settings: Storage.Obj<dao_wallet.info> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, dao_wallet.info.decode, dao_wallet.info.encode, () => new dao_wallet.info()
  );
  proposals: Storage.Map<Uint8Array, dao_wallet.proposal> = new Storage.Map(
    this.contractId, PROPOSALS_SPACE_ID, dao_wallet.proposal.decode, dao_wallet.proposal.encode, () => new dao_wallet.proposal()
  );
  ballots: Storage.Map<Uint8Array, dao_wallet.ballot> = new Storage.Map(
    this.contractId, BALLOTS_SPACE_ID, dao_wallet.ballot.decode, dao_wallet.ballot.encode, () => new dao_wallet.ballot()
  );
  lock: Storage.Obj<dao_wallet.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, dao_wallet.busy_lock.decode, dao_wallet.busy_lock.encode, () => new dao_wallet.busy_lock()
  );
  setup: Storage.Obj<dao_wallet.info> = new Storage.Obj(
    this.contractId, SETUP_SPACE_ID, dao_wallet.info.decode, dao_wallet.info.encode, () => new dao_wallet.info()
  );
  locked: Storage.Map<Uint8Array, dao_wallet.uint64> = new Storage.Map(
    this.contractId, LOCKED_SPACE_ID, dao_wallet.uint64.decode, dao_wallet.uint64.encode, () => new dao_wallet.uint64()
  );
  spending: Storage.Map<Uint8Array, dao_wallet.spending> = new Storage.Map(
    this.contractId, SPENDING_SPACE_ID, dao_wallet.spending.decode, dao_wallet.spending.encode, () => new dao_wallet.spending()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _rules(): dao_wallet.info {
    const s = this.settings.get()!;
    System.require(s.token.length == 25, "this DAO wallet was never set up: don't use it");
    return s;
  }

  _enter(): void {
    // nothing runs before initialize proved the address started empty (AB-125)
    System.require(this.setup.get()!.setup_transaction.length > 0, "this DAO wallet was never set up: don't use it");
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new dao_wallet.busy_lock();
    l.transaction = id;
    this.lock.put(l);
  }

  _exit(): void {
    this.lock.remove();
  }

  // The chain's authority check passes for ANY contract running inside a transaction the account signed, so a
  // contract the person called for something else could act for them here. Allow only a direct call (no calling
  // contract) or a call by the account itself (a smart wallet).
  _requireAuthority(account: Uint8Array, who: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "the " + who + " must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, account), "not signed by the " + who);
  }

  _balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const a = new dao_wallet.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, dao_wallet.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance");
    return Protobuf.decode<dao_wallet.uint64>(res.res.object!, dao_wallet.uint64.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new dao_wallet.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, dao_wallet.transfer_args.encode));
    if (res.code != 0) {
      const msg = res.res.error && res.res.error!.message ? res.res.error!.message : "refused";
      System.revert("token transfer failed: " + msg);
    }
  }

  _locked(token: Uint8Array): u64 {
    return this.locked.get(token)!.value;
  }

  _setLocked(token: Uint8Array, v: u64): void {
    const o = new dao_wallet.uint64();
    o.value = v;
    this.locked.put(token, o);
  }

  // Votes in: exactly `amount` must arrive, and it is booked as locked (never treasury).
  _pull(token: Uint8Array, from: Uint8Array, amount: u64): void {
    const before = this._balanceOf(token, this.contractId);
    this._send(token, from, this.contractId, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(after >= before && after - before == amount, "the token did not deliver the full amount (a fee or tax on transfers?): it can't be used here");
    const l = this._locked(token);
    System.require(l <= u64.MAX_VALUE - amount, "too many tokens");
    this._setLocked(token, l + amount);
  }

  // Votes out: exactly `amount` must leave, and it is no longer locked.
  _push(token: Uint8Array, to: Uint8Array, amount: u64): void {
    const l = this._locked(token);
    System.require(l >= amount, "the books do not add up");
    this._setLocked(token, l - amount);
    const before = this._balanceOf(token, this.contractId);
    this._send(token, this.contractId, to, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(before >= amount && after == before - amount, "the token took more or less than the amount sent");
  }

  _get(id: u64): dao_wallet.proposal {
    const p = this.proposals.get(idKey(id))!;
    System.require(p.id != 0 && p.id == id, "no proposal with that number");
    return p;
  }

  // the result as of now (stored proposals keep result 0; it is always worked out on reading)
  _withResult(p: dao_wallet.proposal, s: dao_wallet.info, now: u64): dao_wallet.proposal {
    if (now < p.start) p.result = NOT_STARTED;
    else if (now < p.end) p.result = VOTING;
    else {
      // yes + no + abstain can't overflow: _tally refuses any vote that would make it
      const total = p.yes + p.no + p.abstain;
      if (total < s.quorum || total == 0) p.result = LOW_TURNOUT;
      else p.result = this._passes(p, s) ? PASSED : REJECTED;
    }
    return p;
  }

  // would these votes pass if voting ended now?
  _passes(p: dao_wallet.proposal, s: dao_wallet.info): bool {
    const total = p.yes + p.no + p.abstain;
    if (total < s.quorum || total == 0) return false;
    if (s.pass_bps >= 10000) return p.yes > 0 && p.no == 0;
    return moreThan(p.yes, 10000, p.yes + p.no, u64(s.pass_bps));
  }

  _waitEnds(p: dao_wallet.proposal, s: dao_wallet.info): u64 {
    return p.end + u64(s.delay_hours) * HOUR_MS;
  }

  // a vote in the last hour that flips passing / not passing moves the end to an hour on, at most 72 h past the first
  // end. Near that limit, where a full hour no longer fits, a flip INTO passing is refused (the other side could not
  // answer); a flip that stops it passing is taken and the end goes to the limit (it fails safe: ask again).
  _lateFlip(p: dao_wallet.proposal, before: bool, after: bool, now: u64): void {
    if (before == after || now + LATE_MS <= p.end) return;
    let to = now + LATE_MS;
    const most = p.first_end + MAX_EXTEND_MS;
    if (to > most) {
      System.require(before, "voting is closing: a vote that makes it pass this late is refused, so the other side can still answer");
      to = most;
    }
    if (to > p.end) p.end = to;
  }

  _event(p: dao_wallet.proposal): void {
    System.event("dao_wallet.proposal_event", Protobuf.encode(p, dao_wallet.proposal.encode), [p.proposer]);
  }

  // ---------- reads ----------

  get_info(): dao_wallet.info {
    const i = this.settings.get()!;
    i.template = TEMPLATE;
    const s = this.setup.get()!;
    i.setup_transaction = s.setup_transaction;
    i.setup_height = s.setup_height;
    return i;
  }

  get_proposal(args: dao_wallet.id_args): dao_wallet.proposal {
    return this._withResult(this._get(args.id), this._rules(), this._now());
  }

  get_proposals(args: dao_wallet.list_args): dao_wallet.proposals {
    const s = this._rules();
    const out = new dao_wallet.proposals();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = s.proposal_count;
    if (count == 0) return out;
    const now = this._now();
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.proposals.length) < limit) {
      out.proposals.push(this._withResult(this.proposals.get(idKey(id))!, s, now));
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_ballot(args: dao_wallet.voter_args): dao_wallet.ballot {
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    return this.ballots.get(ballotKey(args.proposal, args.voter))!;
  }

  get_locked(args: dao_wallet.address_args): dao_wallet.uint64 {
    return this.locked.get(args.address)!;
  }

  get_spending(args: dao_wallet.address_args): dao_wallet.spending {
    const now = this._now();
    const all = this.spending.get(args.address)!.payments;
    const out = new dao_wallet.spending();
    for (let i = 0; i < all.length; i++) if (all[i].at + MONTH_MS > now) out.payments.push(all[i]);
    return out;
  }

  // ---------- set up ----------

  // Once, in the same transaction as the upload (the page checks that: AB-125). Refuses an address whose storage
  // holds anything, so a copy can never start with records planted by other code before this code was uploaded.
  initialize(args: dao_wallet.initialize_args): dao_wallet.empty_object {
    const empty = new Uint8Array(0);
    System.require(
      this.setup.get()!.setup_transaction.length == 0 && this.settings.get()!.token.length == 0 &&
      this.proposals.getNext(empty) == null && this.ballots.getNext(empty) == null &&
      this.locked.getNext(empty) == null && this.spending.getNext(empty) == null &&
      this.lock.get()!.transaction.length == 0,
      "this address already holds data from other code: put the DAO wallet on a NEW, empty account"
    );
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the DAO wallet with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isCheckedAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token must be a token contract address (checked)");
    System.require(args.proposal_threshold > 0, "a payment ask must lock some tokens as a bond (proposal_threshold above 0), so nobody can flood the DAO with asks");
    System.require(args.quorum > 0, "quorum must be more than 0");
    System.require(args.min_days >= 1 && args.min_days <= args.max_days && args.max_days <= 90, "voting days: at least 1, at most 90");
    System.require(args.pass_bps >= 5000 && args.pass_bps <= 10000, "pass_bps: 5000 (more than half) to 10000 (everyone)");
    System.require(args.delay_hours >= 24 && args.delay_hours <= 336, "waiting time after a vote: 24 to 336 hours (1 to 14 days)");
    System.require(args.pay_window_days >= 1 && args.pay_window_days <= 30, "time to pay a passed vote: 1 to 30 days");
    System.require(args.cap_bps >= 1 && args.cap_bps <= 10000, "one payment: at most 1 to 10000 (0.01% to all) of the treasury");
    System.require(args.month_cap_bps >= args.cap_bps && args.month_cap_bps <= 10000, "payments in 30 days: at least one payment's cap, at most 10000 (all of it)");
    // the token must answer balance_of, so a typo is caught now
    this._balanceOf(args.token, this.contractId);
    const s = new dao_wallet.info();
    s.name = args.name;
    s.token = args.token;
    s.proposal_threshold = args.proposal_threshold;
    s.quorum = args.quorum;
    s.min_days = args.min_days;
    s.max_days = args.max_days;
    s.pass_bps = args.pass_bps;
    s.delay_hours = args.delay_hours;
    s.pay_window_days = args.pay_window_days;
    s.cap_bps = args.cap_bps;
    s.month_cap_bps = args.month_cap_bps;
    this.settings.put(s);
    const n = new dao_wallet.info();
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.setup.put(n);
    return new dao_wallet.empty_object();
  }

  // ---------- proposals and votes ----------

  propose(args: dao_wallet.propose_args): dao_wallet.proposal {
    this._enter();
    const s = this._rules();
    System.require(isAddress(args.proposer), "proposer must be a Koinos address");
    System.require(plainText(args.title, 1, 100), "title: 1 to 100 plain characters");
    System.require(plainText(args.link, 0, 200), "link: at most 200 plain characters");
    if (args.link.length > 0) System.require(args.link.startsWith("https://"), "link must start with https://");
    System.require(args.start_delay_hours <= MAX_START_DELAY_HOURS, "voting can start at most 7 days later");
    System.require(args.days >= s.min_days && args.days <= s.max_days, "voting days are outside this DAO's rules");
    System.require(isCheckedAddress(args.pay_token) && !Arrays.equal(args.pay_token, this.contractId), "the payment's token must be a token contract address");
    System.require(isCheckedAddress(args.pay_to) && !Arrays.equal(args.pay_to, this.contractId), "the payment must go to a Koinos address (checked) other than this DAO wallet");
    System.require(args.pay_amount > 0, "the payment must be more than 0");
    this._requireAuthority(args.proposer, "proposer");
    // the payment's token must answer balance_of, so a typo (or an address with no contract) is caught now
    this._balanceOf(args.pay_token, this.contractId);
    // the bond: threshold tokens locked until the waiting time ends (exactly that much must arrive)
    if (s.proposal_threshold > 0) this._pull(s.token, args.proposer, s.proposal_threshold);
    // read again after the calls above (nothing can call back in: the lock), then write
    const r = this._rules();
    const now = this._now();
    const p = new dao_wallet.proposal();
    p.id = r.proposal_count + 1;
    p.proposer = args.proposer;
    p.title = args.title;
    p.link = args.link;
    p.start = now + u64(args.start_delay_hours) * HOUR_MS;
    p.end = p.start + u64(args.days) * DAY_MS;
    p.first_end = p.end;
    p.bond = r.proposal_threshold;
    p.created_at = now;
    p.pay_token = args.pay_token;
    p.pay_to = args.pay_to;
    p.pay_amount = args.pay_amount;
    r.proposal_count = p.id;
    this.settings.put(r);
    this.proposals.put(idKey(p.id), p);
    this._exit();
    this._event(p);
    return this._withResult(p, r, now);
  }

  vote(args: dao_wallet.vote_args): dao_wallet.ballot {
    this._enter();
    const s = this._rules();
    const p = this._get(args.proposal);
    const now = this._now();
    System.require(now >= p.start, "voting has not started yet");
    System.require(isAddress(args.voter) && !Arrays.equal(args.voter, this.contractId), "voter must be a Koinos address");
    System.require(args.choice >= YES && args.choice <= ABSTAIN, "choice must be 1 (yes), 2 (no) or 3 (abstain)");
    const open = now < p.end;
    if (!open) {
      // the waiting time: only a NO on a proposal that would pass, so holders can still stop a payment
      System.require(!p.paid && now < this._waitEnds(p, s), "voting has ended");
      System.require(this._passes(p, s), "voting has ended (only a passed vote can still get NO votes while it waits)");
      System.require(args.choice == NO, "voting has ended: while a passed vote waits to be paid, you can only vote no");
    }
    this._requireAuthority(args.voter, "voter");
    const before = this._passes(p, s);

    const key = ballotKey(p.id, args.voter);
    const b = this.ballots.get(key)!;
    System.require(b.locked + args.add >= b.locked, "too many tokens");
    System.require(b.locked + args.add > 0, "lock some tokens to vote");
    // tokens first: nothing is counted unless exactly `add` tokens arrived (the lock blocks reentry meanwhile)
    if (args.add > 0) this._pull(s.token, args.voter, args.add);
    // take the old vote out of the totals, then put the new one in
    this._untally(p, b.choice, b.weight);
    if (b.weight == 0) { System.require(p.voters < u32.MAX_VALUE, "too many voters"); p.voters += 1; }
    b.choice = args.choice;
    b.locked += args.add;
    b.weight = b.locked;
    this._tally(p, b.choice, b.weight);
    if (open) this._lateFlip(p, before, this._passes(p, s), now);
    else {
      // a vote cast in the waiting time stays locked delay_hours more: borrowed tokens can't veto and leave
      const until = now + u64(s.delay_hours) * HOUR_MS;
      if (until > b.locked_until) b.locked_until = until;
    }
    p.result = 0;
    this.proposals.put(idKey(p.id), p);
    this.ballots.put(key, b);
    this._exit();
    this._voteEvent(p.id, args.voter, b);
    return b;
  }

  withdraw(args: dao_wallet.voter_args): dao_wallet.ballot {
    this._enter();
    const s = this._rules();
    const p = this._get(args.proposal);
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    const key = ballotKey(p.id, args.voter);
    const b = this.ballots.get(key)!;
    const now = this._now();
    let amount = b.locked;
    if (now < p.end) {
      // before the end only the voter can do this, and the vote goes too (the proposer's bond stays); never in
      // the last hour, so a free vote-then-withdraw loop can't keep moving the end
      System.require(amount > 0, "nothing locked on this proposal");
      System.require(now + LATE_MS < p.end, "in the last hour of a vote, locked tokens stay until it ends");
      this._requireAuthority(args.voter, "voter");
      this._untally(p, b.choice, b.weight);
      if (b.weight > 0) p.voters -= 1;
      b.choice = 0;
      b.weight = 0;
    } else {
      // a passed vote keeps every vote and the bond locked until the waiting time ends; a vote that can no longer
      // pass (only NO can be added after the end) frees YES and abstain votes and the bond at once. Then anyone may send them back to their
      // owner (the vote stays counted). A NO cast in the waiting time keeps its own, later time.
      // NO votes always wait for the waiting time, so borrowed tokens can't veto and leave at the end
      System.require(now >= this._waitEnds(p, s) || (!this._passes(p, s) && b.choice != NO), "tokens stay locked until the waiting time after the vote is over");
      System.require(now >= b.locked_until, "a vote cast in the waiting time stays locked for the waiting time again");
      if (Arrays.equal(args.voter, p.proposer) && p.bond > 0) {
        amount += p.bond;
        p.bond = 0;
      }
      System.require(amount > 0, "nothing locked on this proposal");
    }
    p.result = 0;
    this.proposals.put(idKey(p.id), p);
    b.locked = 0;
    this.ballots.put(key, b);
    this._push(s.token, args.voter, amount);
    this._exit();
    this._voteEvent(p.id, args.voter, b);
    return b;
  }

  // ---------- paying ----------

  pay(args: dao_wallet.id_args): dao_wallet.proposal {
    this._enter();
    const s = this._rules();
    const p = this._get(args.id);
    System.require(!p.paid, "already paid");
    const now = this._now();
    System.require(this._withResult(p, s, now).result == PASSED, "only a passed vote pays");
    const from = this._waitEnds(p, s);
    System.require(now >= from, "the waiting time after the vote is not over yet");
    System.require(now < from + u64(s.pay_window_days) * DAY_MS, "the time to pay this vote has ended: the tokens stay in the DAO wallet");
    const token = p.pay_token;
    const held = this._balanceOf(token, this.contractId);
    const locked = this._locked(token);
    System.require(held >= locked, "the books do not add up for this token");
    const treasury = held - locked;
    System.require(p.pay_amount <= treasury, "the DAO wallet does not hold that much of this token (tokens locked for votes never count)");
    System.require(!moreThan(p.pay_amount, 10000, treasury, u64(s.cap_bps)), "one payment can be at most this DAO wallet's cap of the treasury");
    // payments in the last 30 days (rolling): the cap counts against the treasury plus what they took
    const old = this.spending.get(token)!.payments;
    const w = new dao_wallet.spending();
    let spent: u64 = 0;
    for (let i = 0; i < old.length; i++) {
      if (old[i].at + MONTH_MS > now) { w.payments.push(old[i]); spent += old[i].amount; }
    }
    System.require(spent <= u64.MAX_VALUE - p.pay_amount && treasury <= u64.MAX_VALUE - spent, "too many tokens");
    System.require(!moreThan(spent + p.pay_amount, 10000, treasury + spent, u64(s.month_cap_bps)), "payments of this token in 30 days would go over this DAO wallet's cap: wait until older payments are 30 days old");
    // one record per day, dated the END of that day: at most 31 records, and each counts at least 30 days
    const day = (now / DAY_MS) * DAY_MS + DAY_MS;
    const n = w.payments.length;
    if (n > 0 && w.payments[n - 1].at == day) {
      w.payments[n - 1].amount += p.pay_amount;
    } else {
      const rec = new dao_wallet.payment();
      rec.at = day;
      rec.amount = p.pay_amount;
      w.payments.push(rec);
    }
    this.spending.put(token, w);
    // state first, then the token call
    p.paid = true;
    p.paid_at = now;
    p.result = 0;
    this.proposals.put(idKey(p.id), p);
    this._send(token, this.contractId, p.pay_to, p.pay_amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(after == held - p.pay_amount, "the token took more or less than the payment: it can't be paid from here");
    System.require(after >= this._locked(token), "a payment can never touch tokens locked for votes");
    // the vote token too, in case the payment's token is another address for it (both read the same balances)
    if (!Arrays.equal(token, s.token)) {
      System.require(this._balanceOf(s.token, this.contractId) >= this._locked(s.token), "a payment can never touch tokens locked for votes");
    }
    this._exit();
    const e = new dao_wallet.paid_event();
    e.proposal = p.id;
    e.token = token;
    e.to = p.pay_to;
    e.amount = p.pay_amount;
    System.event("dao_wallet.paid_event", Protobuf.encode(e, dao_wallet.paid_event.encode), [p.pay_to, p.proposer]);
    return this._withResult(p, s, now);
  }

  _tally(p: dao_wallet.proposal, choice: u32, w: u64): void {
    // keep yes + no + abstain + w within u64, so reading the result can never overflow
    const sum = p.yes + p.no;
    System.require(sum >= p.yes && sum + p.abstain >= sum && sum + p.abstain + w >= sum + p.abstain, "total too large");
    if (choice == YES) { System.require(p.yes + w >= p.yes, "total too large"); p.yes += w; }
    else if (choice == NO) { System.require(p.no + w >= p.no, "total too large"); p.no += w; }
    else if (choice == ABSTAIN) { System.require(p.abstain + w >= p.abstain, "total too large"); p.abstain += w; }
  }

  _untally(p: dao_wallet.proposal, choice: u32, w: u64): void {
    if (choice == YES) { System.require(p.yes >= w, "totals out of step"); p.yes -= w; }
    else if (choice == NO) { System.require(p.no >= w, "totals out of step"); p.no -= w; }
    else if (choice == ABSTAIN) { System.require(p.abstain >= w, "totals out of step"); p.abstain -= w; }
  }

  _voteEvent(id: u64, voter: Uint8Array, b: dao_wallet.ballot): void {
    const e = new dao_wallet.vote_event();
    e.proposal = id;
    e.voter = voter;
    e.choice = b.choice;
    e.locked = b.locked;
    System.event("dao_wallet.vote_event", Protobuf.encode(e, dao_wallet.vote_event.encode), [voter]);
  }

  // ---------- authority ----------

  // Uploaded with all three authorizes_* switches on: only this contract's own code may act for its address;
  // no new code, ever; no transactions as the DAO wallet.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    return new authority.authorize_result(false);
  }
}
