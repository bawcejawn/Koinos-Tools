// Koinos Tools hash time lock for cross-chain swaps (template "koinos-tools-htlc/3"). MIT licensed.
//
// The Koinos half of a swap between Koinos and another chain (an "atomic swap"):
//  - The SENDER locks tokens (lock) for one RECEIVER, with a hashlock: the SHA-256 of a 32-byte secret that only
//    the person who started the swap knows, and a deadline.
//  - Before the deadline, anyone who shows the secret (claim) sends the tokens to the receiver, and the secret
//    becomes public on this chain. The receiver can instead claim into another wallet of theirs (claim_to, AB-136),
//    for when their own address can't receive the token. The other side of the swap uses that same secret to claim on the other chain.
//  - From the deadline on, anyone can send the tokens back to the sender (refund), or the sender can send them to
//    another wallet of theirs (refund_to, AB-115). They can never go anywhere else.
//  - A claim records what the receiver's balance really went up by (received, AB-115); it never fails for it.
//  - No owner, no fee, and the code can never change: authorize() refuses every upload and every transaction
//    signed with the contract key, and only this contract's own code moves the tokens it holds.
//  - Tokens that keep a fee on transfers are refused, so every lock is fully backed.
//  - A sender locks with a hashlock only once (version 3, AB-149): one secret can never open two locks of the same
//    sender, so a taker who reopens an offer and locks again is refused instead of losing the second lock.
//
// Built on the ideas of Koinos Atomic Swaps by fbslo (github.com/fbslo/koinos-atomic-swaps, MIT), with the
// safety patterns of this repo's escrow (reentrancy lock taken first, exact balance checks, authorize that allows
// only the contract's own calls), which follow the A Few Pools contracts by Carl (bawcejawn), released under MIT.

import { System, Storage, Protobuf, Arrays, Crypto, authority } from "@koinos/sdk-as";
import { htlc } from "./proto";

export const TEMPLATE = "koinos-tools-htlc/3";

const LOCKED: u32 = 1;
const CLAIMED: u32 = 2;
const REFUNDED: u32 = 3;

const MAX_DAYS: u32 = 30;
const DAY_MS: u64 = 24 * 3600 * 1000;
// a deadline at least this far ahead, so the other side has time to check and lock
const MIN_MS: u64 = 3600 * 1000;

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

const LOCKS_SPACE_ID = 0;  // id (8 bytes, big endian) -> lock
const COUNT_SPACE_ID = 1;  // number of locks made
const BUSY_SPACE_ID = 2;   // the transaction changing a lock (no reentry; see txId)
const USED_SPACE_ID = 3;   // sender (25 bytes) + hashlock (32 bytes) -> the lock id that used it (AB-149)

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

// The busy lock holds the id of the transaction that took it (audit AB-113, as AB-014/028/029 for gifts, token lock,
// multisig and polls). Koinos keeps a called contract's storage writes when it ends in a failure its caller ignores
// (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain flag left on by such a failure would freeze every lock.
// A lock left by an earlier transaction never blocks; only a call back in during the same transaction is refused.
// Our own exits after the lock is taken are System.revert (System.require is one), never System.fail. A failure
// can still be caught when it comes from a system call such as System.checkAuthority (a wallet's authorize() ending
// in System.fail): that is the AB-113 path, and it is safe only because nothing but this lock is written before the
// authority check. Keep it that way: no state write before _requireAuthority.
function txId(): Uint8Array {
  const v = System.getTransactionField("id");
  System.require(v != null && v!.bytes_value.length > 0, "could not read this transaction's id");
  return v!.bytes_value;
}

export class Htlc {
  contractId: Uint8Array = System.getContractId();

  locks: Storage.Map<Uint8Array, htlc.lock> = new Storage.Map(
    this.contractId, LOCKS_SPACE_ID, htlc.lock.decode, htlc.lock.encode, () => new htlc.lock()
  );
  count: Storage.Obj<htlc.uint64> = new Storage.Obj(
    this.contractId, COUNT_SPACE_ID, htlc.uint64.decode, htlc.uint64.encode, () => new htlc.uint64()
  );
  busy: Storage.Obj<htlc.busy_lock> = new Storage.Obj(
    this.contractId, BUSY_SPACE_ID, htlc.busy_lock.decode, htlc.busy_lock.encode, () => new htlc.busy_lock()
  );
  used: Storage.Map<Uint8Array, htlc.uint64> = new Storage.Map(
    this.contractId, USED_SPACE_ID, htlc.uint64.decode, htlc.uint64.encode, null
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    const id = txId();
    System.require(!Arrays.equal(this.busy.get()!.transaction, id), "busy: try again");
    const l = new htlc.busy_lock();
    l.transaction = id;
    this.busy.put(l);
  }

  _exit(): void {
    this.busy.remove();
  }

  _balance(token: Uint8Array): u64 {
    return this._balanceOf(token, this.contractId);
  }

  _balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const a = new htlc.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, htlc.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance: is it a token?");
    return Protobuf.decode<htlc.uint64>(res.res.object!, htlc.uint64.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new htlc.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, htlc.transfer_args.encode));
    if (res.code != 0) {
      const msg = res.res.error && res.res.error!.message ? res.res.error!.message : "refused";
      System.revert("token transfer failed: " + msg);
    }
  }

  // Tokens in: exactly `amount` must arrive (tokens that keep a fee are refused).
  _pull(token: Uint8Array, from: Uint8Array, amount: u64): void {
    const before = this._balance(token);
    this._send(token, from, this.contractId, amount);
    const after = this._balance(token);
    System.require(after >= before && after - before == amount, "this token did not deliver the full amount (a fee or tax on transfers?): it can't be used here");
  }

  // Tokens out: exactly `amount` must leave (protects every other lock in the same token). Answers what `to`'s
  // balance really went up by (AB-115: a token that taxes transfers out could short the receiver). A claim RECORDS
  // that amount instead of failing: a failed claim still shows the secret, so the other side could take their half
  // and the receiver would get nothing at all (owner decision, 2026-12-10). The two reads of `to`'s balance give a
  // token no new power: the same token already runs the transfer, which can refuse just as well.
  _push(token: Uint8Array, to: Uint8Array, amount: u64): u64 {
    const before = this._balance(token);
    const toBefore = this._balanceOf(token, to);
    this._send(token, this.contractId, to, amount);
    const after = this._balance(token);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
    const toAfter = this._balanceOf(token, to);
    return toAfter > toBefore ? toAfter - toBefore : 0;
  }

  // Only lock numbers 1..count are ever read or changed (audit AB-101): a hidden record above the count, written by
  // other code uploaded to the account before this code, is never used. Such code could also have written the count
  // itself, so the address to use must still be pinned or its history checked.
  _get(id: u64): htlc.lock {
    System.require(id >= 1 && id <= this.count.get()!.value, "no lock with that number");
    const l = this.locks.get(idKey(id))!;
    System.require(l.id != 0 && l.id == id, "no lock with that number");
    return l;
  }

  _event(name: string, l: htlc.lock): void {
    const impacted: Uint8Array[] = [l.receiver, l.sender];
    System.event(name, Protobuf.encode(l, htlc.lock.encode), impacted);
  }

  // ---------- reads ----------

  get_info(): htlc.info {
    const r = new htlc.info();
    r.template = TEMPLATE;
    r.lock_count = this.count.get()!.value;
    r.max_days = MAX_DAYS;
    return r;
  }

  get_lock(args: htlc.lock_id_args): htlc.lock {
    return this._get(args.id);
  }

  // ---------- actions ----------

  // Every change takes the busy lock FIRST, before any read and before any authority check: checking a smart
  // wallet's authority runs its authorize(), which could otherwise call back in.
  lock(args: htlc.lock_args): htlc.lock {
    this._enter();
    System.require(isAddress(args.sender) && isAddress(args.receiver), "sender and receiver must be Koinos addresses");
    System.require(!Arrays.equal(args.sender, args.receiver), "the receiver must be someone else");
    System.require(!Arrays.equal(args.sender, this.contractId) && !Arrays.equal(args.receiver, this.contractId), "the lock contract itself can't be a side");
    System.require(isAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token must be a token contract address");
    System.require(args.amount > 0, "the amount must be more than 0");
    System.require(args.hashlock.length == 32, "hashlock must be 32 bytes (a SHA-256)");
    const now = this._now();
    System.require(args.deadline >= now + MIN_MS, "the deadline must be at least 1 hour away");
    System.require(args.deadline - now <= u64(MAX_DAYS) * DAY_MS, "the deadline can be at most 30 days away");
    // The chain's authority check passes for ANY contract running inside a transaction the sender signed: allow
    // only a direct call, or a call by the sender itself (a smart wallet).
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, args.sender), "the sender must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.sender), "not signed by the sender");
    // AB-149: one lock per sender and hashlock (written only after the authority check, see txId)
    const usedKey = new Uint8Array(57);
    usedKey.set(args.sender, 0);
    usedKey.set(args.hashlock, 25);
    System.require(this.used.get(usedKey) == null, "you locked with this hashlock before: one lock per secret");

    const id = this.count.get()!.value + 1;
    const c = new htlc.uint64();
    c.value = id;
    this.count.put(c);

    const l = new htlc.lock();
    l.id = id;
    l.sender = args.sender;
    l.receiver = args.receiver;
    l.token = args.token;
    l.amount = args.amount;
    l.hashlock = args.hashlock;
    l.deadline = args.deadline;
    l.state = LOCKED;
    l.created_at = now;
    this.locks.put(idKey(id), l);
    const usedBy = new htlc.uint64();
    usedBy.value = id;
    this.used.put(usedKey, usedBy);

    this._pull(l.token, l.sender, l.amount);
    this._exit();
    this._event("htlc.locked_event", l);
    return l;
  }

  // Before the deadline, the right secret: what both claims check.
  _checkClaim(l: htlc.lock, secret: Uint8Array): void {
    System.require(l.state == LOCKED, "this lock is already closed");
    System.require(this._now() < l.deadline, "the deadline has passed: this lock can only be refunded now");
    System.require(secret.length == 32, "the secret must be 32 bytes");
    const digest = System.hash(Crypto.multicodec.sha2_256, secret)!;
    // the chain answers a multihash: 0x12 (SHA-256), 0x20 (32 bytes), then the digest
    System.require(digest.length == 34 && digest[0] == 0x12 && digest[1] == 0x20, "unexpected hash from the chain");
    System.require(Arrays.equal(digest.slice(2), l.hashlock), "wrong secret");
  }

  _claimTo(l: htlc.lock, secret: Uint8Array, to: Uint8Array): htlc.lock {
    l.state = CLAIMED;
    l.secret = secret;
    l.closed_at = this._now();
    this.locks.put(idKey(l.id), l);
    l.received = this._push(l.token, to, l.amount);
    this.locks.put(idKey(l.id), l);
    this._exit();
    this._event("htlc.claimed_event", l);
    return l;
  }

  // Anyone may claim (a helper can do it for the receiver): the tokens can only go to the receiver.
  claim(args: htlc.claim_args): htlc.lock {
    this._enter();
    const l = this._get(args.id);
    this._checkClaim(l, args.secret);
    return this._claimTo(l, args.secret, l.receiver);
  }

  // The receiver only, before the deadline: claim into `to`, another wallet of theirs, for when the receiver's own
  // address can't receive the token (for example a stablecoin that froze it), so the swap still completes (AB-136).
  claim_to(args: htlc.claim_to_args): htlc.lock {
    this._enter();
    const l = this._get(args.id);
    this._checkClaim(l, args.secret);
    System.require(isAddress(args.to) && !Arrays.equal(args.to, this.contractId), "send it to a Koinos address");
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, l.receiver), "the receiver must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, l.receiver), "not signed by the receiver");
    l.claimed_to = args.to;
    return this._claimTo(l, args.secret, args.to);
  }

  // From the deadline on, anyone may refund: the tokens can only go back to the sender.
  refund(args: htlc.lock_id_args): htlc.lock {
    this._enter();
    const l = this._get(args.id);
    System.require(l.state == LOCKED, "this lock is already closed");
    System.require(this._now() >= l.deadline, "not yet: refunds open at the deadline");

    l.state = REFUNDED;
    l.closed_at = this._now();
    this.locks.put(idKey(l.id), l);
    this._push(l.token, l.sender, l.amount);
    this._exit();
    this._event("htlc.refunded_event", l);
    return l;
  }

  // The sender only, from the deadline on: refund to `to`, another wallet of theirs, for when the sender's own
  // address can't receive the token any more (for example a stablecoin that froze it) (AB-115).
  refund_to(args: htlc.refund_to_args): htlc.lock {
    this._enter();
    const l = this._get(args.id);
    System.require(l.state == LOCKED, "this lock is already closed");
    System.require(this._now() >= l.deadline, "not yet: refunds open at the deadline");
    System.require(isAddress(args.to) && !Arrays.equal(args.to, this.contractId), "send it to a Koinos address");
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, l.sender), "the sender must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, l.sender), "not signed by the sender");

    l.state = REFUNDED;
    l.closed_at = this._now();
    l.refunded_to = args.to;
    this.locks.put(idKey(l.id), l);
    this._push(l.token, args.to, l.amount);
    this._exit();
    this._event("htlc.refunded_event", l);
    return l;
  }

  // ---------- authority ----------

  // Uploaded with authorizes_call_contract, authorizes_transaction_application and authorizes_upload_contract
  // on, so the chain asks this function, and:
  //  - contract_call: only this contract's own code may move its tokens;
  //  - upload_contract: always refused, so the code can never change;
  //  - transaction_application: refused (nobody can send transactions as the lock contract).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    return new authority.authorize_result(false);
  }
}
