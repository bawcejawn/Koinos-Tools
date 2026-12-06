// Koinos Tools hash time lock for cross-chain swaps (template "koinos-tools-htlc/2"). MIT licensed.
//
// The Koinos half of a swap between Koinos and another chain (an "atomic swap"):
//  - The SENDER locks tokens (lock) for one RECEIVER, with a hashlock: the SHA-256 of a 32-byte secret that only
//    the person who started the swap knows, and a deadline.
//  - Before the deadline, anyone who shows the secret (claim) sends the tokens to the receiver, and the secret
//    becomes public on this chain. The other side of the swap uses that same secret to claim on the other chain.
//  - From the deadline on, anyone can send the tokens back to the sender (refund). They can never go anywhere else.
//  - A swap fee: the receiver of a lock gets the amount less 0.15% (FEE_BPS), at most the token's cap. The fee is
//    fixed when the lock is made, taken only on a claim (a refund pays none) and sent to fee_to in the claim itself,
//    so the claimer pays for it and the fee address never sends anything. fee_to and the caps are set once, in the
//    deploy transaction (set_fees, signed by the contract key), before any lock; empty fee_to = no fee.
//  - No owner, and the code can never change: authorize() refuses every upload and every transaction signed
//    with the contract key after the deploy, and only this contract's own code moves the tokens it holds.
//  - Tokens that keep a fee on transfers are refused, so every lock is fully backed.
//
// Built on the ideas of Koinos Atomic Swaps by fbslo (github.com/fbslo/koinos-atomic-swaps, MIT), with the
// safety patterns of this repo's escrow (reentrancy lock taken first, exact balance checks, authorize that allows
// only the contract's own calls), which follow the A Few Pools contracts by Carl (bawcejawn), released under MIT.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { htlc } from "./proto";

export const TEMPLATE = "koinos-tools-htlc/2";
const FEE_BPS: u64 = 15; // 0.15% of each lock, paid by its receiver
const MAX_CAPS = 20;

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
const BUSY_SPACE_ID = 2;   // 1 while a lock is being changed (no reentry)
const FEES_SPACE_ID = 3;   // fee_to and the caps (set once)

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

export class Htlc {
  contractId: Uint8Array = System.getContractId();

  locks: Storage.Map<Uint8Array, htlc.lock> = new Storage.Map(
    this.contractId, LOCKS_SPACE_ID, htlc.lock.decode, htlc.lock.encode, () => new htlc.lock()
  );
  count: Storage.Obj<htlc.uint64> = new Storage.Obj(
    this.contractId, COUNT_SPACE_ID, htlc.uint64.decode, htlc.uint64.encode, () => new htlc.uint64()
  );
  busy: Storage.Obj<htlc.uint64> = new Storage.Obj(
    this.contractId, BUSY_SPACE_ID, htlc.uint64.decode, htlc.uint64.encode, () => new htlc.uint64()
  );
  fees: Storage.Obj<htlc.fees> = new Storage.Obj(
    this.contractId, FEES_SPACE_ID, htlc.fees.decode, htlc.fees.encode, () => new htlc.fees()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    System.require(this.busy.get()!.value == 0, "busy: try again");
    const one = new htlc.uint64();
    one.value = 1;
    this.busy.put(one);
  }

  _exit(): void {
    this.busy.put(new htlc.uint64());
  }

  _balance(token: Uint8Array): u64 {
    const a = new htlc.balance_of_args();
    a.owner = this.contractId;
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

  // Tokens out: exactly `amount` must leave (protects every other lock in the same token).
  _push(token: Uint8Array, to: Uint8Array, amount: u64): void {
    const before = this._balance(token);
    this._send(token, this.contractId, to, amount);
    const after = this._balance(token);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
  }

  // 0.15% of amount (no overflow), at most the token's cap; 0 when there is no fee address
  _feeFor(f: htlc.fees, token: Uint8Array, amount: u64): u64 {
    if (f.fee_to.length == 0) return 0;
    let fee = (amount / 10000) * FEE_BPS + ((amount % 10000) * FEE_BPS) / 10000;
    for (let i = 0; i < f.caps.length; i++) {
      if (Arrays.equal(f.caps[i].token, token) && fee > f.caps[i].cap) fee = f.caps[i].cap;
    }
    return fee;
  }

  // true if the transaction carries a signature by this contract's own key (A Few Pools votes, MIT for Koinos Tools)
  _signedByContractKey(): bool {
    const idField = System.getTransactionField("id");
    if (!idField || idField.bytes_value.length == 0) return false;
    const id = idField.bytes_value;
    const sigField = System.getTransactionField("signatures");
    if (!sigField || !sigField.message_value || !sigField.message_value!.value) return false;
    const sigs = Protobuf.decode<value.list_type>(sigField.message_value!.value!, value.list_type.decode);
    for (let i = 0; i < sigs.values.length; i++) {
      const sig = sigs.values[i].bytes_value;
      if (sig.length == 0) continue;
      const pub = System.recoverPublicKey(sig, id);
      if (pub && Arrays.equal(Crypto.addressFromPublicKey(pub), this.contractId)) return true;
    }
    return false;
  }

  _get(id: u64): htlc.lock {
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
    r.fee_to = this.fees.get()!.fee_to;
    r.fee_bps = u32(FEE_BPS);
    return r;
  }

  get_fees(): htlc.fees {
    return this.fees.get()!;
  }

  fee_for(args: htlc.fee_for_args): htlc.uint64 {
    const r = new htlc.uint64();
    r.value = this._feeFor(this.fees.get()!, args.token, args.amount);
    return r;
  }

  // ---------- set up (once, in the deploy transaction) ----------

  set_fees(args: htlc.fees): htlc.empty_object {
    this._enter();
    System.require(!this.fees.get()!.set, "the fees are already set: they never change");
    System.require(this._signedByContractKey(), "set_fees needs the contract address's own signature (the deploy transaction)");
    System.require(args.fee_to.length == 0 || (isAddress(args.fee_to) && !Arrays.equal(args.fee_to, this.contractId)), "fee_to must be a Koinos address (or empty: no fee)");
    System.require(args.caps.length <= MAX_CAPS, "at most 20 caps");
    for (let i = 0; i < args.caps.length; i++) {
      System.require(isAddress(args.caps[i].token) && args.caps[i].cap > 0, "each cap: a token address and more than 0");
      for (let j = 0; j < i; j++) System.require(!Arrays.equal(args.caps[i].token, args.caps[j].token), "each token gets one cap");
    }
    const f = new htlc.fees();
    f.fee_to = args.fee_to;
    f.caps = args.caps;
    f.set = true;
    this.fees.put(f);
    this._exit();
    return new htlc.empty_object();
  }

  get_lock(args: htlc.lock_id_args): htlc.lock {
    return this._get(args.id);
  }

  // ---------- actions ----------

  // Every change takes the busy flag FIRST, before any read and before any authority check: checking a smart
  // wallet's authority runs its authorize(), which could otherwise call back in.
  lock(args: htlc.lock_args): htlc.lock {
    this._enter();
    const fees = this.fees.get()!;
    System.require(fees.set, "this contract was not set up (set_fees)");
    System.require(isAddress(args.sender) && isAddress(args.receiver), "sender and receiver must be Koinos addresses");
    System.require(fees.fee_to.length == 0 || !Arrays.equal(args.receiver, fees.fee_to), "the fee address can't be the receiver");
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
    l.fee = this._feeFor(fees, args.token, args.amount);
    this.locks.put(idKey(id), l);

    this._pull(l.token, l.sender, l.amount);
    this._exit();
    this._event("htlc.locked_event", l);
    return l;
  }

  // Anyone may claim (a helper can do it for the receiver): the tokens can only go to the receiver.
  claim(args: htlc.claim_args): htlc.lock {
    this._enter();
    const l = this._get(args.id);
    System.require(l.state == LOCKED, "this lock is already closed");
    System.require(this._now() < l.deadline, "the deadline has passed: this lock can only be refunded now");
    System.require(args.secret.length == 32, "the secret must be 32 bytes");
    const digest = System.hash(Crypto.multicodec.sha2_256, args.secret)!;
    // the chain answers a multihash: 0x12 (SHA-256), 0x20 (32 bytes), then the digest
    System.require(digest.length == 34 && digest[0] == 0x12 && digest[1] == 0x20, "unexpected hash from the chain");
    System.require(Arrays.equal(digest.slice(2), l.hashlock), "wrong secret");

    l.state = CLAIMED;
    l.secret = args.secret;
    l.closed_at = this._now();
    this.locks.put(idKey(l.id), l);
    this._push(l.token, l.receiver, l.amount - l.fee);
    if (l.fee > 0) this._push(l.token, this.fees.get()!.fee_to, l.fee);
    this._exit();
    this._event("htlc.claimed_event", l);
    return l;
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
