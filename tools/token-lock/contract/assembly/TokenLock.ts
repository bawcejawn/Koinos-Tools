// Koinos Tools token lock (template "koinos-tools-token-lock/3"). MIT licensed.
//
// One contract that holds tokens under fixed, public rules that nobody can change:
//  - Locks: tokens (or pool shares, for a liquidity lock) that unlock all at once on a date, or bit by bit
//    between a start and an end date (vesting), with an optional cliff before which nothing unlocks.
//    Locks can not be cancelled or shortened. Only the lock's wallet (beneficiary) can hand the lock to
//    another wallet, or keep an all-at-once lock locked for longer.
//  - Staking pools: anyone can start a pool for a stake token and a reward token. The pool's admin adds
//    rewards, paid out over a time to everyone staking, in proportion to what they stake. The admin
//    can NOT take rewards or stakes back, or stop a payout. While nobody stakes, the payout clock waits.
//    Pool options (template /2), fixed when the pool is made and shown by get_pool:
//      - a start date (rewards are paid from then; staking may begin before);
//      - a schedule: even, or decaying (the payout rate halves 2 to 8 times over the time; more early);
//      - a lock time per stake (up to 1 year from a wallet's last stake). With "early exit" a wallet may
//        still leave early, but gives up its unclaimed rewards, which go back into the payout for the
//        others; and it can claim rewards only once its lock time is over;
//      - a minimum stake, a most per wallet and a most in all. The admin can only loosen these;
//      - a bonus token: a second reward token with its own even payout, claimed on its own.
//  - No owner. The code is locked when it is set up: after initialize, authorize() refuses everything,
//    so the key of the lock's address can never upload new code or move tokens held here.
//
// Deposits: create_lock / stake / fund_pool / fund_bonus take the tokens from the calling wallet themselves
// (tokens with approve need an approve for this contract in the SAME transaction; the page does this). Only
// what really arrives counts, so tokens already here, like the KOIN the upload left or tokens sent here by
// mistake, are owed to nobody and stay here: no deposit can book them (AB-030). Tokens with a fee or tax on
// transfers can't be used.
//
// Proof of a clean start: initialize refuses unless every storage space is empty (code uploaded to this
// address earlier could have written fake records), and saves its own transaction id and block height.
// Pages check that transaction on the chain: exactly this code uploaded with all switches on, then
// initialize, not reverted. A copy without such a transaction is not trusted.
// Every method that changes anything refuses to run inside another of its own calls (a token's code,
// called during a deposit or payout, can not call back in).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { token_lock } from "./proto";

export const TEMPLATE = "koinos-tools-token-lock/3";
export const MAX_START_DELAY_MS: u64 = 365 * 24 * 3600 * 1000; // a pool can start at most 1 year ahead
export const MAX_STAKE_LOCK_MS: u64 = 365 * 24 * 3600 * 1000; // a stake can be locked at most 1 year
export const MAX_DECAY_STEPS: u32 = 8;
export const MAX_LOCK_MS: u64 = 100 * 365 * 24 * 3600 * 1000; // a lock can end at most 100 years ahead
export const MIN_REWARD_MS: u64 = 60 * 1000; // rewards are paid over 1 minute ...
export const MAX_REWARD_MS: u64 = 5 * 365 * 24 * 3600 * 1000; // ... to 5 years
// KCS token entry points (sha256 of the name, first 4 bytes).
const BALANCE_OF_ENTRY: u32 = 0x5c721497;
const TRANSFER_ENTRY: u32 = 0x27f576ca;
const MAX_LIST: u32 = 50;
// Rewards per staked unit are counted in 10^18ths. With total rewards ever added to a pool capped at
// 2^64 - 1, every product below stays under 2^125 (see fund_pool).
const SCALE: u128 = u128.from<u64>(1000000000000000000);
const TWO_63: u64 = 1 << 63;

const INFO_SPACE_ID = 0;
const LOCKS_SPACE_ID = 1;
const BY_TOKEN_SPACE_ID = 2;
const BY_BENEFICIARY_SPACE_ID = 3;
const POOLS_SPACE_ID = 4;
const STAKES_SPACE_ID = 5;
const HELD_SPACE_ID = 6;
const GUARD_SPACE_ID = 7;
const START_TOLERANCE_MS: u64 = 10 * 60 * 1000; // a vesting start may be at most 10 minutes in the past

// rate * ms / total for a pool's counters (rate * ms stays under 2^125, see SCALE). A total of exactly 2^63 is divided
// by a shift, never by as-bignum: keep it so (the e2e test stakes that much).
function perStaked(rate: u128, ms: u64, total: u64): u128 {
  if (total == TWO_63) return (rate * u128.fromU64(ms)) >> 63;
  return u128.muldiv(rate, u128.fromU64(ms), u128.fromU64(total));
}

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function validText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = <u8>((id >> (<u64>(56 - 8 * i))) & 0xff);
  return k;
}

function keyId(k: Uint8Array, at: i32): u64 {
  let id: u64 = 0;
  for (let i = 0; i < 8; i++) id = (id << 8) | <u64>k[at + i];
  return id;
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  const k = new Uint8Array(a.length + b.length);
  k.set(a, 0);
  k.set(b, a.length);
  return k;
}

function hasPrefix(k: Uint8Array, prefix: Uint8Array): bool {
  if (k.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (k[i] != prefix[i]) return false;
  return true;
}

function u64v(v: u64): token_lock.uint64 {
  const o = new token_lock.uint64();
  o.value = v;
  return o;
}

function hiLo(hi: u64, lo: u64): u128 {
  return new u128(lo, hi);
}

// True if the transaction carries a signature by `address` (Koinos Box System2.isSignedBy, MIT).
function isSignedBy(address: Uint8Array): bool {
  const field = System.getTransactionField("signatures");
  if (!field || !field.message_value) return false;
  const signatures = Protobuf.decode<value.list_type>(field.message_value!.value!, value.list_type.decode);
  const txId = System.getTransactionField("id")!.bytes_value;
  for (let i = 0; i < signatures.values.length; i++) {
    if (signatures.values[i].bytes_value.length != 65) continue;
    const publicKey = System.recoverPublicKey(signatures.values[i].bytes_value, txId);
    if (!publicKey) continue;
    if (Arrays.equal(Crypto.addressFromPublicKey(publicKey!), address)) return true;
  }
  return false;
}

function isContract(address: Uint8Array): bool {
  if (!isAddress(address)) return false;
  const meta = System.getContractMetadata(address);
  return meta != null && meta!.hash.length > 0;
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

export class TokenLock {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<token_lock.lock_info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, token_lock.lock_info.decode, token_lock.lock_info.encode, () => new token_lock.lock_info()
  );
  locks: Storage.Map<Uint8Array, token_lock.lock> = new Storage.Map(
    this.contractId, LOCKS_SPACE_ID, token_lock.lock.decode, token_lock.lock.encode, () => new token_lock.lock()
  );
  byToken: Storage.Map<Uint8Array, token_lock.uint64> = new Storage.Map(
    this.contractId, BY_TOKEN_SPACE_ID, token_lock.uint64.decode, token_lock.uint64.encode, () => new token_lock.uint64()
  );
  byBeneficiary: Storage.Map<Uint8Array, token_lock.uint64> = new Storage.Map(
    this.contractId, BY_BENEFICIARY_SPACE_ID, token_lock.uint64.decode, token_lock.uint64.encode, () => new token_lock.uint64()
  );
  pools: Storage.Map<Uint8Array, token_lock.pool> = new Storage.Map(
    this.contractId, POOLS_SPACE_ID, token_lock.pool.decode, token_lock.pool.encode, () => new token_lock.pool()
  );
  stakes: Storage.Map<Uint8Array, token_lock.stake> = new Storage.Map(
    this.contractId, STAKES_SPACE_ID, token_lock.stake.decode, token_lock.stake.encode, () => new token_lock.stake()
  );
  heldBy: Storage.Map<Uint8Array, token_lock.uint64> = new Storage.Map(
    this.contractId, HELD_SPACE_ID, token_lock.uint64.decode, token_lock.uint64.encode, () => new token_lock.uint64()
  );
  guard: Storage.Obj<token_lock.busy_lock> = new Storage.Obj(
    this.contractId, GUARD_SPACE_ID, token_lock.busy_lock.decode, token_lock.busy_lock.encode, () => new token_lock.busy_lock()
  );

  // No re-entry: a token's code, called during a deposit or a payout, can not call back into a method
  // that changes anything. The lock is per transaction: see txId.
  enter(): void {
    const id = txId();
    System.require(!Arrays.equal(this.guard.get()!.transaction, id), "the token lock is busy: a token tried to call back in");
    const l = new token_lock.busy_lock();
    l.transaction = id;
    this.guard.put(l);
  }

  leave(): void {
    this.guard.remove();
  }

  // Every action in a person's name: only the wallet's own transaction, or its own smart wallet, never
  // another contract. A plain wallet's signature authorizes every contract in the transaction it signs, so
  // without this a dApp the wallet signs for could hand its lock away or act for it in any other way.
  requireDirect(account: Uint8Array): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "call the token lock directly from your own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, account);
  }

  ready(): token_lock.lock_info {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the token lock is not set up yet");
    return i;
  }

  now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  // ---------- held amounts and deposits ----------

  heldOf(tokenId: Uint8Array): u64 {
    return this.heldBy.get(tokenId)!.value;
  }

  setHeld(tokenId: Uint8Array, v: u64): void {
    if (v == 0) this.heldBy.remove(tokenId);
    else this.heldBy.put(tokenId, u64v(v));
  }

  // Token reads and moves end in System.require / System.revert (the whole transaction undone), never the SDK
  // Token helper's catchable System.fail: a caller that ignores a failure must not keep half-done books (review).
  tokenBalance(tokenId: Uint8Array): u64 {
    const a = new token_lock.balance_of_args();
    a.account = this.contractId;
    const res = System.call(tokenId, BALANCE_OF_ENTRY, Protobuf.encode(a, token_lock.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance: is it a token?");
    return Protobuf.decode<token_lock.uint64>(res.res.object!, token_lock.uint64.decode).value;
  }

  tokenSend(tokenId: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64, refused: string): void {
    const t = new token_lock.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(tokenId, TRANSFER_ENTRY, Protobuf.encode(t, token_lock.transfer_args.encode));
    if (res.code != 0) System.revert(refused);
  }

  // Take `amount` of `tokenId` from `from` (the wallet that called; tokens with approve need an approve for
  // this contract in the same transaction). Only what really arrives counts, so tokens already here (the
  // KOIN the upload left, or tokens someone sent by mistake) can never be booked as a deposit (AB-030).
  takeDeposit(tokenId: Uint8Array, amount: u64, kind: string, id: u64, from: Uint8Array): void {
    System.require(amount > 0, "the amount must be more than 0");
    System.require(!Arrays.equal(from, this.contractId), "the token lock can not pay itself");
    const held = this.heldOf(tokenId);
    const before = this.tokenBalance(tokenId);
    System.require(before >= held, "this token's balance here is less than what is owed: it can not be used");
    System.require(held <= U64.MAX_VALUE - amount, "amount too large");
    this.tokenSend(tokenId, from, this.contractId, amount, "the token refused to move the tokens here (approve the token lock in the same transaction first)");
    // Some tokens say "done" without moving, keep a fee, or take extra: only an exact rise counts.
    const after = this.tokenBalance(tokenId);
    System.require(after >= before && after - before == amount, "this token did not deliver the full amount (a fee or tax on transfers?): it can not be used here");
    this.setHeld(tokenId, held + amount);
    const e = new token_lock.deposit_event();
    e.kind = kind;
    e.id = id;
    e.token = tokenId;
    e.from = from;
    e.amount = amount;
    System.event("token_lock.deposit_event", Protobuf.encode(e, token_lock.deposit_event.encode), [from]);
  }

  payOut(tokenId: Uint8Array, to: Uint8Array, amount: u64, kind: string, id: u64): void {
    const held = this.heldOf(tokenId);
    System.require(held >= amount, "owed amount is wrong");
    this.setHeld(tokenId, held - amount);
    const before = this.tokenBalance(tokenId);
    this.tokenSend(tokenId, this.contractId, to, amount, "the token refused the transfer");
    // Some tokens say "failed" without failing the call: only a real drop in the balance counts.
    const after = this.tokenBalance(tokenId);
    System.require(before >= after && before - after == amount, "the token did not send the amount");
    const e = new token_lock.payout_event();
    e.kind = kind;
    e.id = id;
    e.token = tokenId;
    e.to = to;
    e.amount = amount;
    System.event("token_lock.payout_event", Protobuf.encode(e, token_lock.payout_event.encode), [to]);
  }

  // ---------- setup and authority ----------

  initialize(args: token_lock.initialize_args): token_lock.empty_object {
    const i = this.info.get()!;
    System.require(i.template.length == 0, "the token lock is already set up");
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the token lock with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(validText(args.name, 1, 32), "name: 1 to 32 plain letters, numbers, spaces or signs");
    const empty = new Uint8Array(0);
    System.require(
      i.name.length == 0 && i.lock_count == 0 && i.pool_count == 0 && i.setup_transaction.length == 0 &&
      this.locks.getNext(empty) == null && this.byToken.getNext(empty) == null && this.byBeneficiary.getNext(empty) == null &&
      this.pools.getNext(empty) == null && this.stakes.getNext(empty) == null && this.heldBy.getNext(empty) == null &&
      this.guard.get()!.transaction.length == 0,
      "this address already holds data from other code: set up a token lock on a NEW, empty account"
    );
    const n = new token_lock.lock_info();
    n.template = TEMPLATE;
    n.name = args.name;
    n.max_lock_ms = MAX_LOCK_MS;
    n.min_reward_ms = MIN_REWARD_MS;
    n.max_reward_ms = MAX_REWARD_MS;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);
    return new token_lock.empty_object();
  }

  // Before setup: only the lock address's own key (the upload and setup transaction). After setup:
  // nothing in this address's name, except this contract's own calls (paying out what it owes).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      return new authority.authorize_result(Arrays.equal(args.call!.caller, this.contractId));
    }
    return new authority.authorize_result(false);
  }

  get_info(): token_lock.lock_info {
    return this.info.get()!;
  }

  held(args: token_lock.address_args): token_lock.uint64 {
    return u64v(this.heldOf(args.address));
  }

  // ---------- locks ----------

  claimable(l: token_lock.lock, now: u64): u64 {
    if (now < l.cliff_ms) return 0;
    let vested: u64 = l.amount;
    if (now < l.end_ms && l.end_ms > l.start_ms) {
      vested = u128.muldiv(u128.fromU64(l.amount), u128.fromU64(now - l.start_ms), u128.fromU64(l.end_ms - l.start_ms)).toU64();
    }
    return vested > l.claimed ? vested - l.claimed : 0;
  }

  getLockOrFail(id: u64): token_lock.lock {
    const l = this.locks.get(idKey(id));
    System.require(l != null, "no lock with this id");
    return l!;
  }

  withClaimable(l: token_lock.lock): token_lock.lock {
    l.claimable = this.claimable(l, this.now());
    return l;
  }

  lockEvent(l: token_lock.lock): void {
    System.event("token_lock.lock_event", Protobuf.encode(l, token_lock.lock.encode), [l.beneficiary]);
  }

  create_lock(args: token_lock.create_lock_args): token_lock.uint64 {
    const i = this.ready();
    this.enter();
    System.require(isAddress(args.creator), "creator must be an address");
    this.requireDirect(args.creator);
    System.require(isContract(args.token), "the token must be a token contract");
    System.require(!Arrays.equal(args.token, this.contractId), "the token lock can not lock itself");
    System.require(isAddress(args.beneficiary), "the lock's wallet must be an address");
    System.require(!Arrays.equal(args.beneficiary, this.contractId), "the lock's wallet can not be the token lock");
    System.require(validText(args.title, 0, 64), "title: up to 64 plain letters, numbers, spaces or signs");
    const now = this.now();
    const start = args.start_ms == 0 ? now : args.start_ms;
    System.require(start + START_TOLERANCE_MS >= now, "the start date can not be in the past");
    const cliff = args.cliff_ms == 0 ? start : args.cliff_ms;
    System.require(start <= cliff && cliff <= args.end_ms, "dates must be in order: start, cliff, end");
    System.require(args.end_ms > now, "the end date must be in the future");
    System.require(args.end_ms - now <= MAX_LOCK_MS, "the end date can be at most 100 years ahead");

    const id = i.lock_count + 1;
    this.takeDeposit(args.token, args.amount, "lock", id, args.creator);
    i.lock_count = id;
    this.info.put(i);

    const l = new token_lock.lock();
    l.id = id;
    l.token = args.token;
    l.creator = args.creator;
    l.beneficiary = args.beneficiary;
    l.amount = args.amount;
    l.start_ms = start;
    l.cliff_ms = cliff;
    l.end_ms = args.end_ms;
    l.title = args.title;
    l.created_ms = now;
    this.locks.put(idKey(id), l);
    this.byToken.put(join(args.token, idKey(id)), u64v(id));
    this.byBeneficiary.put(join(args.beneficiary, idKey(id)), u64v(id));
    this.lockEvent(l);
    this.leave();
    return u64v(id);
  }

  claim_lock(args: token_lock.id_args): token_lock.uint64 {
    this.ready();
    this.enter();
    const l = this.getLockOrFail(args.id);
    const amount = this.claimable(l, this.now());
    System.require(amount > 0, "nothing has unlocked yet, or it was all claimed");
    l.claimed += amount;
    this.locks.put(idKey(l.id), l);
    this.payOut(l.token, l.beneficiary, amount, "lock", l.id);
    this.lockEvent(l);
    this.leave();
    return u64v(amount);
  }

  set_beneficiary(args: token_lock.set_beneficiary_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const l = this.getLockOrFail(args.id);
    this.requireDirect(l.beneficiary);
    System.require(isAddress(args.beneficiary), "the new wallet must be an address");
    System.require(!Arrays.equal(args.beneficiary, this.contractId), "the new wallet can not be the token lock");
    this.byBeneficiary.remove(join(l.beneficiary, idKey(l.id)));
    l.beneficiary = args.beneficiary;
    this.byBeneficiary.put(join(l.beneficiary, idKey(l.id)), u64v(l.id));
    this.locks.put(idKey(l.id), l);
    this.lockEvent(l);
    this.leave();
    return new token_lock.empty_object();
  }

  extend_lock(args: token_lock.extend_lock_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const l = this.getLockOrFail(args.id);
    this.requireDirect(l.beneficiary);
    System.require(l.cliff_ms == l.end_ms, "only a lock that opens all at once can be extended");
    System.require(l.claimed < l.amount, "this lock is already fully claimed");
    System.require(args.end_ms > l.end_ms, "the new end date must be later than the current one");
    System.require(args.end_ms > this.now(), "the new end date must be in the future");
    System.require(args.end_ms - this.now() <= MAX_LOCK_MS, "the end date can be at most 100 years ahead");
    l.cliff_ms = args.end_ms;
    l.end_ms = args.end_ms;
    this.locks.put(idKey(l.id), l);
    this.lockEvent(l);
    this.leave();
    return new token_lock.empty_object();
  }

  get_lock(args: token_lock.id_args): token_lock.lock {
    return this.withClaimable(this.getLockOrFail(args.id));
  }

  get_locks(args: token_lock.list_args): token_lock.lock_list {
    const out = new token_lock.lock_list();
    const limit: u32 = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const now = this.now();
    let key = idKey(args.start);
    while (<u32>out.locks.length < limit) {
      const next = this.locks.getNext(key);
      if (next == null) break;
      key = next.key!;
      const l = next.value;
      l.claimable = this.claimable(l, now);
      out.locks.push(l);
    }
    return out;
  }

  listBy(index: Storage.Map<Uint8Array, token_lock.uint64>, args: token_lock.list_by_args): token_lock.lock_list {
    const out = new token_lock.lock_list();
    System.require(isAddress(args.address), "address must be an address");
    const limit: u32 = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const now = this.now();
    let key = join(args.address, idKey(args.start));
    while (<u32>out.locks.length < limit) {
      const next = index.getNext(key);
      if (next == null || !hasPrefix(next.key!, args.address)) break;
      key = next.key!;
      const l = this.locks.get(idKey(keyId(key, 25)))!;
      l.claimable = this.claimable(l, now);
      out.locks.push(l);
    }
    return out;
  }

  get_locks_by_token(args: token_lock.list_by_args): token_lock.lock_list {
    return this.listBy(this.byToken, args);
  }

  get_locks_by_beneficiary(args: token_lock.list_by_args): token_lock.lock_list {
    return this.listBy(this.byBeneficiary, args);
  }

  // ---------- staking pools ----------

  getPoolOrFail(id: u64): token_lock.pool {
    const p = this.pools.get(idKey(id));
    System.require(p != null, "no staking pool with this id");
    return p!;
  }

  // Bring a pool's reward counters up to `now`. Before the start date nothing moves. While nobody stakes,
  // the payout ends (and a decaying pool's next halving) move later by the idle time, so no reward is lost
  // to an empty pool.
  update(p: token_lock.pool, now: u64): void {
    if (now <= p.last_update_ms) return;
    const from = p.last_update_ms;
    if (p.total_staked == 0) {
      const idle = now - from;
      if (p.period_end_ms > from) {
        p.period_end_ms += idle;
        if (p.schedule == 1 && p.next_step_ms > from) p.next_step_ms += idle;
      }
      if (p.bonus_period_end_ms > from) p.bonus_period_end_ms += idle;
      p.last_update_ms = now;
      return;
    }
    // Main rewards, segment by segment: a decaying rate halves at each step.
    const end = now < p.period_end_ms ? now : p.period_end_ms;
    let t0 = from;
    let rate = hiLo(p.rate_hi, p.rate_lo);
    let rpt = hiLo(p.rpt_hi, p.rpt_lo);
    while (t0 < end) {
      let segEnd = end;
      if (p.schedule == 1 && p.next_step_ms > t0 && p.next_step_ms < segEnd) segEnd = p.next_step_ms;
      rpt = rpt + perStaked(rate, segEnd - t0, p.total_staked);
      t0 = segEnd;
      if (p.schedule == 1 && t0 == p.next_step_ms && t0 < p.period_end_ms) {
        rate = rate >> 1;
        p.next_step_ms += p.step_ms;
      }
    }
    p.rate_hi = rate.hi;
    p.rate_lo = rate.lo;
    p.rpt_hi = rpt.hi;
    p.rpt_lo = rpt.lo;
    // Bonus rewards: always even.
    const bEnd = now < p.bonus_period_end_ms ? now : p.bonus_period_end_ms;
    if (bEnd > from) {
      const b = hiLo(p.bonus_rpt_hi, p.bonus_rpt_lo) + perStaked(hiLo(p.bonus_rate_hi, p.bonus_rate_lo), bEnd - from, p.total_staked);
      p.bonus_rpt_hi = b.hi;
      p.bonus_rpt_lo = b.lo;
    }
    p.last_update_ms = now;
  }

  stakeKey(id: u64, staker: Uint8Array): Uint8Array {
    return join(idKey(id), staker);
  }

  // Move a stake's earned rewards (main and bonus) into `owed`, at the pool's current counters.
  checkpoint(p: token_lock.pool, s: token_lock.stake): void {
    const rpt = hiLo(p.rpt_hi, p.rpt_lo);
    const paid = hiLo(s.paid_hi, s.paid_lo);
    if (s.staked > 0 && rpt > paid) {
      const earned = u128.muldiv(u128.fromU64(s.staked), rpt - paid, SCALE);
      const sum = u128.fromU64(s.owed) + earned;
      s.owed = sum > u128.fromU64(U64.MAX_VALUE) ? U64.MAX_VALUE : sum.toU64();
    }
    s.paid_hi = rpt.hi;
    s.paid_lo = rpt.lo;
    const brpt = hiLo(p.bonus_rpt_hi, p.bonus_rpt_lo);
    const bpaid = hiLo(s.bonus_paid_hi, s.bonus_paid_lo);
    if (s.staked > 0 && brpt > bpaid) {
      const earned = u128.muldiv(u128.fromU64(s.staked), brpt - bpaid, SCALE);
      const sum = u128.fromU64(s.bonus_owed) + earned;
      s.bonus_owed = sum > u128.fromU64(U64.MAX_VALUE) ? U64.MAX_VALUE : sum.toU64();
    }
    s.bonus_paid_hi = brpt.hi;
    s.bonus_paid_lo = brpt.lo;
  }

  getStake(id: u64, staker: Uint8Array): token_lock.stake {
    const s = this.stakes.get(this.stakeKey(id, staker));
    if (s != null) return s!;
    const n = new token_lock.stake();
    n.pool_id = id;
    n.staker = staker;
    return n;
  }

  poolEvent(p: token_lock.pool): void {
    System.event("token_lock.pool_event", Protobuf.encode(p, token_lock.pool.encode), [p.admin]);
  }

  create_pool(args: token_lock.create_pool_args): token_lock.uint64 {
    const i = this.ready();
    this.enter();
    System.require(isAddress(args.admin), "admin must be an address");
    this.requireDirect(args.admin);
    System.require(isContract(args.stake_token), "the stake token must be a token contract");
    System.require(isContract(args.reward_token), "the reward token must be a token contract");
    System.require(!Arrays.equal(args.stake_token, this.contractId) && !Arrays.equal(args.reward_token, this.contractId), "the token lock is not a token");
    System.require(validText(args.title, 0, 64), "title: up to 64 plain letters, numbers, spaces or signs");
    if (args.bonus_token.length > 0) {
      System.require(isContract(args.bonus_token) && !Arrays.equal(args.bonus_token, this.contractId), "the bonus token must be a token contract");
      System.require(!Arrays.equal(args.bonus_token, args.reward_token), "the bonus token must differ from the reward token");
    }
    const now = this.now();
    System.require(args.start_ms == 0 || args.start_ms <= now + MAX_START_DELAY_MS, "a pool can start at most 1 year ahead");
    System.require(args.schedule <= 1, "schedule: 0 = even, 1 = decaying");
    if (args.schedule == 1) {
      System.require(args.decay_steps >= 2 && args.decay_steps <= MAX_DECAY_STEPS, "a decaying payout halves 2 to 8 times");
    } else {
      System.require(args.decay_steps == 0, "an even payout has no halvings");
    }
    System.require(args.lock_ms <= MAX_STAKE_LOCK_MS, "a stake can be locked at most 1 year");
    System.require(!args.early_exit || args.lock_ms > 0, "early exit needs a lock time");
    System.require(args.max_per_wallet == 0 || args.max_per_wallet >= args.min_stake, "the most per wallet must be at least the minimum stake");
    System.require(args.max_total == 0 || (args.max_total >= args.min_stake && (args.max_per_wallet == 0 || args.max_total >= args.max_per_wallet)), "the most in all must be at least the most per wallet");
    const id = i.pool_count + 1;
    i.pool_count = id;
    this.info.put(i);
    const p = new token_lock.pool();
    p.id = id;
    p.admin = args.admin;
    p.stake_token = args.stake_token;
    p.reward_token = args.reward_token;
    p.title = args.title;
    p.created_ms = now;
    p.start_ms = args.start_ms > now ? args.start_ms : now;
    p.last_update_ms = p.start_ms;
    p.schedule = args.schedule;
    p.decay_steps = args.decay_steps;
    p.lock_ms = args.lock_ms;
    p.early_exit = args.early_exit;
    p.min_stake = args.min_stake;
    p.max_per_wallet = args.max_per_wallet;
    p.max_total = args.max_total;
    p.bonus_token = args.bonus_token;
    this.pools.put(idKey(id), p);
    this.poolEvent(p);
    this.leave();
    return u64v(id);
  }

  // Rewards not paid out yet carry over. New rewards can never slow down or shorten the payout that is
  // running: the end is the later of the old end and start + duration, and the rate must not fall.
  // `amount` includes rewards given back by early leavers (unallocated). Returns the new rate.
  evenRate(oldRate: u128, oldEnd: u64, from: u64, amount: u64, duration: u64): u128 {
    const running = oldEnd > from;
    let left = u128.Zero;
    if (running) left = oldRate * u128.fromU64(oldEnd - from);
    const end = running && oldEnd > from + duration ? oldEnd : from + duration;
    const rate = (u128.fromU64(amount) * SCALE + left) / u128.fromU64(end - from);
    System.require(rate > u128.Zero, "too few rewards for that time");
    System.require(!running || rate >= oldRate, "these rewards would slow down the payout that is running: add more, or pick a shorter time");
    return rate;
  }

  fund_pool(args: token_lock.fund_pool_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    this.requireDirect(p.admin);
    System.require(args.duration_ms >= MIN_REWARD_MS && args.duration_ms <= MAX_REWARD_MS, "pay rewards over 1 minute to 5 years");
    System.require(args.amount > 0 || p.unallocated > 0, "the amount must be more than 0");
    System.require(p.rewards_funded <= U64.MAX_VALUE - args.amount, "this pool can not take more rewards");
    const fresh = p.rewards_funded + args.amount;
    System.require(p.recycled <= U64.MAX_VALUE - fresh && p.unallocated <= U64.MAX_VALUE - fresh - p.recycled, "this pool can not take more rewards");
    if (args.amount > 0) this.takeDeposit(p.reward_token, args.amount, "rewards", p.id, p.admin);
    const now = this.now();
    this.update(p, now);
    const from = now > p.start_ms ? now : p.start_ms;
    const amount = args.amount + p.unallocated;
    if (p.schedule == 1) {
      // A decaying payout starts fresh: rate r for the first step, r/2 the next, ... (sum <= amount).
      System.require(p.period_end_ms <= from, "a decaying pool can get new rewards only after its payout has ended");
      const steps = p.decay_steps;
      const step = args.duration_ms / (steps as u64);
      System.require(step > 0, "too short for that many halvings");
      const parts = u128.fromU64((1 << steps) - 1) * u128.fromU64(step);
      const rate = (u128.fromU64(amount) * SCALE / parts) * u128.fromU64(1 << (steps - 1));
      System.require(rate > u128.Zero, "too few rewards for that time");
      p.rate_hi = rate.hi;
      p.rate_lo = rate.lo;
      p.step_ms = step;
      p.next_step_ms = from + step;
      p.period_end_ms = from + step * (steps as u64);
    } else {
      const end = p.period_end_ms > from && p.period_end_ms > from + args.duration_ms ? p.period_end_ms : from + args.duration_ms;
      const rate = this.evenRate(hiLo(p.rate_hi, p.rate_lo), p.period_end_ms, from, amount, args.duration_ms);
      p.rate_hi = rate.hi;
      p.rate_lo = rate.lo;
      p.period_end_ms = end;
    }
    p.last_update_ms = now > p.last_update_ms ? now : p.last_update_ms;
    p.rewards_funded += args.amount;
    p.recycled += p.unallocated;
    p.unallocated = 0;
    p.reward_reserve += args.amount;
    this.pools.put(idKey(p.id), p);
    this.poolEvent(p);
    this.leave();
    return new token_lock.empty_object();
  }

  fund_bonus(args: token_lock.fund_pool_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    this.requireDirect(p.admin);
    System.require(p.bonus_token.length > 0, "this pool has no bonus token");
    System.require(args.duration_ms >= MIN_REWARD_MS && args.duration_ms <= MAX_REWARD_MS, "pay rewards over 1 minute to 5 years");
    System.require(args.amount > 0 || p.bonus_unallocated > 0, "the amount must be more than 0");
    System.require(p.bonus_funded <= U64.MAX_VALUE - args.amount, "this pool can not take more bonus rewards");
    const fresh = p.bonus_funded + args.amount;
    System.require(p.bonus_recycled <= U64.MAX_VALUE - fresh && p.bonus_unallocated <= U64.MAX_VALUE - fresh - p.bonus_recycled, "this pool can not take more bonus rewards");
    if (args.amount > 0) this.takeDeposit(p.bonus_token, args.amount, "bonus", p.id, p.admin);
    const now = this.now();
    this.update(p, now);
    const from = now > p.start_ms ? now : p.start_ms;
    const end = p.bonus_period_end_ms > from && p.bonus_period_end_ms > from + args.duration_ms ? p.bonus_period_end_ms : from + args.duration_ms;
    const rate = this.evenRate(hiLo(p.bonus_rate_hi, p.bonus_rate_lo), p.bonus_period_end_ms, from, args.amount + p.bonus_unallocated, args.duration_ms);
    p.bonus_rate_hi = rate.hi;
    p.bonus_rate_lo = rate.lo;
    p.bonus_period_end_ms = end;
    p.last_update_ms = now > p.last_update_ms ? now : p.last_update_ms;
    p.bonus_funded += args.amount;
    p.bonus_recycled += p.bonus_unallocated;
    p.bonus_unallocated = 0;
    p.bonus_reserve += args.amount;
    this.pools.put(idKey(p.id), p);
    this.poolEvent(p);
    this.leave();
    return new token_lock.empty_object();
  }

  set_pool_admin(args: token_lock.set_admin_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    this.requireDirect(p.admin);
    System.require(isAddress(args.admin), "the new admin must be an address");
    System.require(!Arrays.equal(args.admin, this.contractId), "the new admin can not be the token lock");
    p.admin = args.admin;
    this.pools.put(idKey(p.id), p);
    this.poolEvent(p);
    this.leave();
    return new token_lock.empty_object();
  }

  // The admin can only make it easier to join: a lower minimum, a higher (or no) most.
  loosen_pool_limits(args: token_lock.pool_limits_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    this.requireDirect(p.admin);
    System.require(args.min_stake <= p.min_stake, "the minimum stake can only go down");
    System.require(p.max_per_wallet == 0 ? args.max_per_wallet == 0 : (args.max_per_wallet == 0 || args.max_per_wallet >= p.max_per_wallet), "the most per wallet can only go up or be removed");
    System.require(p.max_total == 0 ? args.max_total == 0 : (args.max_total == 0 || args.max_total >= p.max_total), "the most in all can only go up or be removed");
    p.min_stake = args.min_stake;
    p.max_per_wallet = args.max_per_wallet;
    p.max_total = args.max_total;
    this.pools.put(idKey(p.id), p);
    this.poolEvent(p);
    this.leave();
    return new token_lock.empty_object();
  }

  stake(args: token_lock.stake_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    System.require(isAddress(args.staker), "staker must be an address");
    System.require(!Arrays.equal(args.staker, this.contractId), "the token lock can not stake");
    // A stake restarts the wallet's lock time, so in a pool with a lock nobody else may stake for it
    // (otherwise anyone could keep someone else's stake locked forever with tiny stakes).
    // The tokens come from the staker's own wallet, so only the staker can stake (AB-030).
    this.requireDirect(args.staker);
    System.require(p.total_staked <= U64.MAX_VALUE - args.amount, "amount too large");
    this.takeDeposit(p.stake_token, args.amount, "stake", p.id, args.staker);
    const now = this.now();
    this.update(p, now);
    const s = this.getStake(p.id, args.staker);
    this.checkpoint(p, s);
    if (!this.stakes.has(this.stakeKey(p.id, args.staker))) p.stakers += 1;
    s.staked += args.amount;
    p.total_staked += args.amount;
    System.require(s.staked >= p.min_stake, "below this pool's minimum stake of " + p.min_stake.toString() + " (in base units)");
    System.require(p.max_per_wallet == 0 || s.staked <= p.max_per_wallet, "over this pool's most per wallet of " + p.max_per_wallet.toString() + " (in base units)");
    System.require(p.max_total == 0 || p.total_staked <= p.max_total, "over this pool's most in all of " + p.max_total.toString() + " (in base units)");
    // The lock time counts from the wallet's last stake (and never from before the pool starts).
    if (p.lock_ms > 0) s.unlock_ms = (now > p.start_ms ? now : p.start_ms) + p.lock_ms;
    this.stakes.put(this.stakeKey(p.id, args.staker), s);
    this.pools.put(idKey(p.id), p);
    this.leave();
    return new token_lock.empty_object();
  }

  // Rewards an early leaver gives up go back into the payout: into the running even payout's rate, or,
  // if none is running (or the pool decays), kept for the admin's next funding. Recycled rewards count
  // against the same 2^64 - 1 cap as funded ones, so the counters can never overflow.
  giveBack(p: token_lock.pool, amount: u64, bonus: bool, now: u64): void {
    if (amount == 0) return;
    const funded = bonus ? p.bonus_funded : p.rewards_funded;
    const recycled = bonus ? p.bonus_recycled : p.recycled;
    const waiting = bonus ? p.bonus_unallocated : p.unallocated;
    const end = bonus ? p.bonus_period_end_ms : p.period_end_ms;
    const room = U64.MAX_VALUE - funded - recycled - waiting;
    const add = amount < room ? amount : room;
    if (!bonus && p.schedule == 0 && end > now && add > 0) {
      const extra = u128.fromU64(add) * SCALE / u128.fromU64(end - now);
      if (extra > u128.Zero) {
        const r = hiLo(p.rate_hi, p.rate_lo) + extra;
        p.rate_hi = r.hi;
        p.rate_lo = r.lo;
        p.recycled += add;
        return;
      }
    }
    if (bonus && end > now && add > 0) {
      const extra = u128.fromU64(add) * SCALE / u128.fromU64(end - now);
      if (extra > u128.Zero) {
        const r = hiLo(p.bonus_rate_hi, p.bonus_rate_lo) + extra;
        p.bonus_rate_hi = r.hi;
        p.bonus_rate_lo = r.lo;
        p.bonus_recycled += add;
        return;
      }
    }
    if (bonus) p.bonus_unallocated += add;
    else p.unallocated += add;
  }

  // Takes stake back only. Rewards are a separate claim, so a broken reward token can never trap a stake.
  unstake(args: token_lock.unstake_args): token_lock.empty_object {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    this.requireDirect(args.staker);
    const s = this.getStake(p.id, args.staker);
    System.require(args.amount > 0, "the amount must be more than 0");
    System.require(args.amount <= s.staked, "that is more than this wallet has staked");
    const now = this.now();
    this.update(p, now);
    this.checkpoint(p, s);
    if (now < s.unlock_ms) {
      System.require(p.early_exit, "these staked tokens are locked until " + s.unlock_ms.toString() + " (ms since 1970)");
      System.require(args.accept_forfeit, "leaving before " + s.unlock_ms.toString() + " (ms since 1970) gives up your unclaimed rewards: confirm you accept that");
      // Leaving early: the unclaimed rewards go back to the others.
      const owed = s.owed;
      const bonusOwed = s.bonus_owed;
      s.owed = 0;
      s.bonus_owed = 0;
      this.giveBack(p, owed, false, now);
      this.giveBack(p, bonusOwed, true, now);
    }
    s.staked -= args.amount;
    p.total_staked -= args.amount;
    this.stakes.put(this.stakeKey(p.id, args.staker), s);
    this.pools.put(idKey(p.id), p);
    this.payOut(p.stake_token, args.staker, args.amount, "unstake", p.id);
    this.leave();
    return new token_lock.empty_object();
  }

  claimOf(args: token_lock.staker_args, bonus: bool): token_lock.uint64 {
    this.ready();
    this.enter();
    const p = this.getPoolOrFail(args.id);
    const s = this.getStake(p.id, args.staker);
    const now = this.now();
    this.update(p, now);
    this.checkpoint(p, s);
    // In a pool with early exit, rewards wait for the lock time: otherwise leaving early would cost nothing.
    System.require(!p.early_exit || now >= s.unlock_ms, "rewards in this pool can be claimed once the stake's lock time is over");
    const owed = bonus ? s.bonus_owed : s.owed;
    const reserve = bonus ? p.bonus_reserve : p.reward_reserve;
    const pay = owed < reserve ? owed : reserve;
    System.require(pay > 0, bonus ? "no bonus rewards to claim yet" : "no rewards to claim yet");
    if (bonus) {
      s.bonus_owed -= pay;
      p.bonus_reserve -= pay;
      p.bonus_paid += pay;
    } else {
      s.owed -= pay;
      p.reward_reserve -= pay;
      p.rewards_paid += pay;
    }
    this.stakes.put(this.stakeKey(p.id, args.staker), s);
    this.pools.put(idKey(p.id), p);
    this.payOut(bonus ? p.bonus_token : p.reward_token, args.staker, pay, bonus ? "bonus" : "rewards", p.id);
    this.leave();
    return u64v(pay);
  }

  claim_rewards(args: token_lock.staker_args): token_lock.uint64 {
    return this.claimOf(args, false);
  }

  claim_bonus(args: token_lock.staker_args): token_lock.uint64 {
    return this.claimOf(args, true);
  }

  get_pool(args: token_lock.id_args): token_lock.pool {
    const p = this.getPoolOrFail(args.id);
    this.update(p, this.now());
    return p;
  }

  get_pools(args: token_lock.list_args): token_lock.pool_list {
    const out = new token_lock.pool_list();
    const limit: u32 = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const now = this.now();
    let key = idKey(args.start);
    while (<u32>out.pools.length < limit) {
      const next = this.pools.getNext(key);
      if (next == null) break;
      key = next.key!;
      const p = next.value;
      this.update(p, now);
      out.pools.push(p);
    }
    return out;
  }

  get_stake(args: token_lock.staker_args): token_lock.stake {
    const p = this.getPoolOrFail(args.id);
    const s = this.getStake(p.id, args.staker);
    this.update(p, this.now());
    this.checkpoint(p, s);
    s.earned = s.owed < p.reward_reserve ? s.owed : p.reward_reserve;
    s.bonus_earned = s.bonus_owed < p.bonus_reserve ? s.bonus_owed : p.bonus_reserve;
    return s;
  }
}
