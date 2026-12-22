// Koinos Tools shared DAO voting (template "koinos-tools-dao-voting/3"). MIT licensed.
//
// ONE contract holds every DAO (Carl, 2026-12-08): it is uploaded once, then anyone makes a DAO in it with one
// cheap call (create_dao), instead of paying to upload a contract per DAO. Each DAO has its own number, token and
// rules, fixed when it is made. Its creator gets no special powers.
//  - Holders of the DAO's token who hold at least `proposal_threshold` can start a yes/no vote (a proposal),
//    with a title, an optional link, a start (now, or up to 7 days later) and an end (min_days to max_days).
//  - To vote, a holder LOCKS tokens in the proposal: the vote counts exactly the tokens locked. Locked tokens
//    can't be moved to another wallet and voted again, so nobody can vote twice with the same tokens.
//  - A voter can change yes / no / abstain and add more tokens while voting is open. Withdrawing before the
//    last hour takes the tokens AND the vote back. From 24 hours after the end, withdrawing returns the tokens and
//    the vote stays counted in the final result.
//  - Late votes (/3): a vote in the last hour that changes the result (passed or not) moves the end to an hour
//    from then, at most 72 hours past the first end, so the other side gets an hour to answer. Near that limit a
//    vote that would make it PASS is refused (NO always gets an hour after a late pass); a vote that stops it from
//    passing is taken and the end goes to the limit (that fails safe: ask again). In the last hour locked
//    tokens can't be taken back, and every vote stays locked 24 hours after the end, so tokens bought to swing a
//    vote can't be sold right after it.
//  - Result after the end: "turnout too low" unless yes + no + abstain reach `quorum`; otherwise "passed" when
//    yes is more than `pass_bps` / 10000 of yes + no (5000 = a simple majority), else "rejected".
//  - Every locked token is booked to one DAO, proposal and voter, and only ever goes back to that voter. DAOs
//    that use the same token share the contract's balance of it, but each transfer in and out is checked to the
//    unit, so one DAO's token can never pay out another's.
//  - No owner, no fee, and the rules and code can never change: authorize() refuses every upload and every
//    transaction signed with the contract key, and only this contract's own code moves the tokens it holds.
//  - Tokens that charge a fee on transfers are refused, so every vote is fully backed.
//
// Voting choices, tallies and events follow the A Few Pools roadmap votes contract by Carl (bawcejawn); the
// reentrancy lock and authorize() follow the A Few Pools votes and pool contracts. Carl released those parts
// under MIT for Koinos Tools (2026-12-05).

import { System, Storage, Protobuf, Arrays, authority } from "@koinos/sdk-as";
import { dao } from "./proto";

export const TEMPLATE = "koinos-tools-dao-voting/3";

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
const MAX_START_DELAY_HOURS: u32 = 168;
const MAX_LIST: u32 = 50;
const LATE_MS: u64 = HOUR_MS;            // a result change in the last hour moves the end to an hour from then
const MAX_EXTEND_MS: u64 = 72 * HOUR_MS;  // but never more than 72 hours past the first end
const HOLD_MS: u64 = DAY_MS;              // votes stay locked this long after the end

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

const INFO_SPACE_ID = 0;      // dao_count
const DAOS_SPACE_ID = 1;      // dao (8 bytes, big endian) -> dao
const PROPOSALS_SPACE_ID = 2; // dao + id -> proposal
const BALLOTS_SPACE_ID = 3;   // dao + id + voter -> ballot
const LOCK_SPACE_ID = 4;
const SETUP_SPACE_ID = 5;     // the set-up proof (AB-125)

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function proposalKey(dao: u64, id: u64): Uint8Array {
  const k = new Uint8Array(16);
  k.set(idKey(dao), 0);
  k.set(idKey(id), 8);
  return k;
}

function ballotKey(dao: u64, id: u64, voter: Uint8Array): Uint8Array {
  const k = new Uint8Array(41);
  k.set(idKey(dao), 0);
  k.set(idKey(id), 8);
  k.set(voter, 16);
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

export class DaoVoting {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<dao.info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, dao.info.decode, dao.info.encode, () => new dao.info()
  );
  daos: Storage.Map<Uint8Array, dao.dao_record> = new Storage.Map(
    this.contractId, DAOS_SPACE_ID, dao.dao_record.decode, dao.dao_record.encode, () => new dao.dao_record()
  );
  proposals: Storage.Map<Uint8Array, dao.proposal> = new Storage.Map(
    this.contractId, PROPOSALS_SPACE_ID, dao.proposal.decode, dao.proposal.encode, () => new dao.proposal()
  );
  ballots: Storage.Map<Uint8Array, dao.ballot> = new Storage.Map(
    this.contractId, BALLOTS_SPACE_ID, dao.ballot.decode, dao.ballot.encode, () => new dao.ballot()
  );
  lock: Storage.Obj<dao.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, dao.busy_lock.decode, dao.busy_lock.encode, () => new dao.busy_lock()
  );
  setup: Storage.Obj<dao.setup_info> = new Storage.Obj(
    this.contractId, SETUP_SPACE_ID, dao.setup_info.decode, dao.setup_info.encode, () => new dao.setup_info()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    // nothing runs before initialize proved the address started empty (AB-125)
    System.require(this.setup.get()!.setup_transaction.length > 0, "this DAO contract was never set up: don't use it");
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new dao.busy_lock();
    l.transaction = id;
    this.lock.put(l);
  }

  _exit(): void {
    this.lock.remove();
  }

  _dao(id: u64): dao.dao_record {
    const d = this.daos.get(idKey(id))!;
    System.require(d.id != 0 && d.id == id, "no DAO with that number");
    return d;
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
    const a = new dao.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, dao.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance");
    return Protobuf.decode<dao.uint64>(res.res.object!, dao.uint64.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new dao.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, dao.transfer_args.encode));
    if (res.code != 0) {
      const msg = res.res.error && res.res.error!.message ? res.res.error!.message : "refused";
      System.revert("token transfer failed: " + msg);
    }
  }

  // Tokens in: exactly `amount` must arrive.
  _pull(token: Uint8Array, from: Uint8Array, amount: u64): void {
    const before = this._balanceOf(token, this.contractId);
    this._send(token, from, this.contractId, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(after >= before && after - before == amount, "the token did not deliver the full amount (a fee or tax on transfers?): it can't be used here");
  }

  // Tokens out: exactly `amount` must leave.
  _push(token: Uint8Array, to: Uint8Array, amount: u64): void {
    const before = this._balanceOf(token, this.contractId);
    this._send(token, this.contractId, to, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
  }

  _get(d: u64, id: u64): dao.proposal {
    const p = this.proposals.get(proposalKey(d, id))!;
    System.require(p.id != 0 && p.id == id && p.dao == d, "no proposal with that number in this DAO");
    return p;
  }

  // the result as of now (stored proposals keep result 0; it is always worked out on reading)
  _withResult(p: dao.proposal, s: dao.dao_record, now: u64): dao.proposal {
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

  // would these votes pass if voting ended now? passed when yes / (yes + no) > pass_bps / 10000, that is
  // yes * 10000 > (yes + no) * pass_bps; 10000 means everyone: passed only with some yes and no "no" at all
  _passes(p: dao.proposal, s: dao.dao_record): bool {
    const total = p.yes + p.no + p.abstain;
    if (total < s.quorum || total == 0) return false;
    if (s.pass_bps >= 10000) return p.yes > 0 && p.no == 0;
    return this._moreThan(p.yes, 10000, p.yes + p.no, u64(s.pass_bps));
  }

  // a vote in the last hour that changes passed / not passed moves the end to an hour from then (at most 72 h past
  // the first end). Past that limit a change INTO passing is refused, so NO always gets a full hour after a late
  // pass; a change out of passing is taken and the end goes to the limit (it fails safe: the question can be asked again)
  _lateChange(p: dao.proposal, before: bool, after: bool, now: u64): void {
    if (before == after || now + LATE_MS <= p.end) return;
    let to = now + LATE_MS;
    const most = p.first_end + MAX_EXTEND_MS;
    if (to > most) {
      System.require(before, "voting is closing: a vote that makes it pass this late is refused, so the other side can still answer");
      to = most;
    }
    if (to > p.end) p.end = to;
  }

  // a * b > c * d for u64 values, without overflow (b and d are at most 10000)
  _moreThan(a: u64, b: u64, c: u64, d: u64): bool {
    // split a and c into high and low 32-bit halves
    const aHi = (a >> 32) * b, aLo = (a & 0xffffffff) * b;
    const cHi = (c >> 32) * d, cLo = (c & 0xffffffff) * d;
    // value = hi * 2^32 + lo; normalise the carries of lo into hi
    const aH = aHi + (aLo >> 32), aL = aLo & 0xffffffff;
    const cH = cHi + (cLo >> 32), cL = cLo & 0xffffffff;
    if (aH != cH) return aH > cH;
    return aL > cL;
  }

  _event(p: dao.proposal): void {
    System.event("dao.proposal_event", Protobuf.encode(p, dao.proposal.encode), [p.proposer]);
  }

  // ---------- reads ----------

  get_info(): dao.info {
    const i = this.info.get()!;
    i.template = TEMPLATE;
    const s = this.setup.get()!;
    i.setup_transaction = s.setup_transaction;
    i.setup_height = s.setup_height;
    return i;
  }

  // ---------- set up ----------

  // Once, in the same transaction as the upload (the pages check that: AB-125). Refuses an address whose storage
  // holds anything, so a copy can never start with records planted by other code before this code was uploaded.
  initialize(): dao.empty_object {
    const empty = new Uint8Array(0);
    System.require(
      this.setup.get()!.setup_transaction.length == 0 && this.info.get()!.dao_count == 0 &&
      this.daos.getNext(empty) == null && this.proposals.getNext(empty) == null && this.ballots.getNext(empty) == null &&
      this.lock.get()!.transaction.length == 0,
      "this address already holds data from other code: put the DAO contract on a NEW, empty account"
    );
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the DAO contract with all three 'authorizes' options on, so its key can never act for it"
    );
    const n = new dao.setup_info();
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.setup.put(n);
    return new dao.empty_object();
  }

  get_dao(args: dao.dao_args): dao.dao_record {
    return this._dao(args.dao);
  }

  get_daos(args: dao.dao_list_args): dao.daos {
    const out = new dao.daos();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = this.info.get()!.dao_count;
    if (count == 0) return out;
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.daos.length) < limit) {
      out.daos.push(this.daos.get(idKey(id))!);
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_proposal(args: dao.proposal_args): dao.proposal {
    return this._withResult(this._get(args.dao, args.id), this._dao(args.dao), this._now());
  }

  get_proposals(args: dao.list_args): dao.proposals {
    const s = this._dao(args.dao);
    const out = new dao.proposals();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = s.proposal_count;
    if (count == 0) return out;
    const now = this._now();
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.proposals.length) < limit) {
      out.proposals.push(this._withResult(this.proposals.get(proposalKey(s.id, id))!, s, now));
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_ballot(args: dao.voter_args): dao.ballot {
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    return this.ballots.get(ballotKey(args.dao, args.proposal, args.voter))!;
  }

  // ---------- making a DAO ----------

  create_dao(args: dao.create_args): dao.dao_record {
    this._enter();
    System.require(isAddress(args.creator), "creator must be a Koinos address");
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token must be a token contract address");
    System.require(args.quorum > 0, "quorum must be more than 0");
    System.require(args.min_days >= 1 && args.min_days <= args.max_days && args.max_days <= 90, "voting days: at least 1, at most 90");
    System.require(args.pass_bps >= 5000 && args.pass_bps <= 10000, "pass_bps: 5000 (more than half) to 10000 (everyone)");
    this._requireAuthority(args.creator, "creator");
    // the token must answer balance_of, so a typo is caught now
    this._balanceOf(args.token, this.contractId);
    const i = this.info.get()!;
    System.require(i.dao_count < u64.MAX_VALUE, "too many DAOs");
    const n = new dao.dao_record();
    n.id = i.dao_count + 1;
    n.name = args.name;
    n.token = args.token;
    n.proposal_threshold = args.proposal_threshold;
    n.quorum = args.quorum;
    n.min_days = args.min_days;
    n.max_days = args.max_days;
    n.pass_bps = args.pass_bps;
    n.creator = args.creator;
    n.created_at = this._now();
    i.dao_count = n.id;
    this.info.put(i);
    this.daos.put(idKey(n.id), n);
    this._exit();
    System.event("dao.dao_event", Protobuf.encode(n, dao.dao_record.encode), [args.creator]);
    return n;
  }

  // ---------- proposals and votes ----------

  propose(args: dao.propose_args): dao.proposal {
    this._enter();
    const s = this._dao(args.dao);
    System.require(isAddress(args.proposer), "proposer must be a Koinos address");
    System.require(plainText(args.title, 1, 100), "title: 1 to 100 plain characters");
    System.require(plainText(args.link, 0, 200), "link: at most 200 plain characters");
    if (args.link.length > 0) System.require(args.link.startsWith("https://"), "link must start with https://");
    System.require(args.start_delay_hours <= MAX_START_DELAY_HOURS, "voting can start at most 7 days later");
    System.require(args.days >= s.min_days && args.days <= s.max_days, "voting days are outside this DAO's rules");
    this._requireAuthority(args.proposer, "proposer");
    if (s.proposal_threshold > 0) {
      System.require(this._balanceOf(s.token, args.proposer) >= s.proposal_threshold, "you need to hold at least the proposal threshold of the DAO's token");
    }
    const now = this._now();
    const p = new dao.proposal();
    p.id = s.proposal_count + 1;
    p.dao = s.id;
    p.proposer = args.proposer;
    p.title = args.title;
    p.link = args.link;
    p.start = now + u64(args.start_delay_hours) * HOUR_MS;
    p.end = p.start + u64(args.days) * DAY_MS;
    p.first_end = p.end;
    p.created_at = now;
    s.proposal_count = p.id;
    this.daos.put(idKey(s.id), s);
    this.proposals.put(proposalKey(s.id, p.id), p);
    this._exit();
    this._event(p);
    return this._withResult(p, s, now);
  }

  vote(args: dao.vote_args): dao.ballot {
    this._enter();
    const s = this._dao(args.dao);
    const p = this._get(s.id, args.proposal);
    const now = this._now();
    System.require(now >= p.start, "voting has not started yet");
    System.require(now < p.end, "voting has ended");
    System.require(isAddress(args.voter) && !Arrays.equal(args.voter, this.contractId), "voter must be a Koinos address");
    System.require(args.choice >= YES && args.choice <= ABSTAIN, "choice must be 1 (yes), 2 (no) or 3 (abstain)");
    this._requireAuthority(args.voter, "voter");
    const before = this._passes(p, s);

    const key = ballotKey(s.id, p.id, args.voter);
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
    this._lateChange(p, before, this._passes(p, s), now);
    this.proposals.put(proposalKey(s.id, p.id), p);
    this.ballots.put(key, b);
    this._exit();
    this._voteEvent(s.id, p.id, args.voter, b);
    return b;
  }

  withdraw(args: dao.voter_args): dao.ballot {
    this._enter();
    const s = this._dao(args.dao);
    const p = this._get(s.id, args.proposal);
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    const key = ballotKey(s.id, p.id, args.voter);
    const b = this.ballots.get(key)!;
    System.require(b.locked > 0, "nothing locked on this proposal");
    const now = this._now();
    const amount = b.locked;
    if (now < p.end) {
      // before the end only the voter can do this, and the vote goes too; never in the last hour, so a big vote
      // can't leave in the final block and a free vote-then-withdraw loop can't keep moving the end
      System.require(now + LATE_MS < p.end, "in the last hour of a vote, locked tokens stay until it ends");
      this._requireAuthority(args.voter, "voter");
      this._untally(p, b.choice, b.weight);
      if (b.weight > 0) p.voters -= 1;
      b.choice = 0;
      b.weight = 0;
      this.proposals.put(proposalKey(s.id, p.id), p);
    }
    // from 24 hours after the end anyone may send a voter's tokens back to that voter; the vote stays counted
    else System.require(now >= p.end + HOLD_MS, "votes stay locked for 24 hours after voting ends");
    b.locked = 0;
    this.ballots.put(key, b);
    this._push(s.token, args.voter, amount);
    this._exit();
    this._voteEvent(s.id, p.id, args.voter, b);
    return b;
  }

  _tally(p: dao.proposal, choice: u32, w: u64): void {
    // keep yes + no + abstain + w within u64, so reading the result can never overflow
    const sum = p.yes + p.no;
    System.require(sum >= p.yes && sum + p.abstain >= sum && sum + p.abstain + w >= sum + p.abstain, "total too large");
    if (choice == YES) { System.require(p.yes + w >= p.yes, "total too large"); p.yes += w; }
    else if (choice == NO) { System.require(p.no + w >= p.no, "total too large"); p.no += w; }
    else if (choice == ABSTAIN) { System.require(p.abstain + w >= p.abstain, "total too large"); p.abstain += w; }
  }

  _untally(p: dao.proposal, choice: u32, w: u64): void {
    if (choice == YES) { System.require(p.yes >= w, "totals out of step"); p.yes -= w; }
    else if (choice == NO) { System.require(p.no >= w, "totals out of step"); p.no -= w; }
    else if (choice == ABSTAIN) { System.require(p.abstain >= w, "totals out of step"); p.abstain -= w; }
  }

  _voteEvent(d: u64, id: u64, voter: Uint8Array, b: dao.ballot): void {
    const e = new dao.vote_event();
    e.dao = d;
    e.proposal = id;
    e.voter = voter;
    e.choice = b.choice;
    e.locked = b.locked;
    System.event("dao.vote_event", Protobuf.encode(e, dao.vote_event.encode), [voter]);
  }

  // ---------- authority ----------

  // Uploaded with all three authorizes_* switches on: only this contract's own code may act for its address;
  // no new code, ever; no transactions as the DAO.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    return new authority.authorize_result(false);
  }
}
