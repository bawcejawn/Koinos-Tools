// Koinos Tools escrow (template "koinos-tools-escrow/2"). MIT licensed.
//
// Two people swap tokens without trusting each other (OTC and P2P deals):
//  - The MAKER puts tokens in (create) and says what they want for them, which wallet may take the deal
//    (or anyone), and until when.
//  - The TAKER pays exactly what the maker asked (take). In that same step the maker gets the taker's tokens
//    and the taker gets the maker's tokens. Both happen or neither does: nobody can take the tokens and not pay.
//  - Until it is taken, the maker can cancel and get their tokens back at any time. After the deadline the
//    deal can no longer be taken, and ANYONE can send the maker's tokens back to the maker (so they never get
//    stuck, even if the maker loses their keys to the page).
//  - Tokens only ever go to the maker or the taker of their own deal. There is no owner, no fee, no pause and
//    no way to change the code: authorize() refuses every upload and every transaction signed with the contract
//    key, and only this contract's own code can move the tokens it holds.
//  - Tokens that charge a fee on transfers (so less arrives than was sent) are refused, so every deal is always
//    fully backed.
//
// Version 2 (audit 2026-12-08): only deal numbers this contract handed out can be used (AB-101); on a take the
// taker must receive exactly the maker's amount (AB-105); the maker can cancel to another wallet of theirs (AB-106);
// a named taker is listed under their account only once they take the deal, so nobody can fill a stranger's deal
// list (AB-111). Audit 2026-12-09: the busy lock holds the transaction id, so a failure a calling contract ignores
// can't leave it on and freeze every deal (AB-113); a take names the tokens and amounts the taker reviewed, and is
// refused unless they match (AB-114). Version 1 stays live for its existing deals (no new deals: the pages stop
// them); its source is at Koinos Tools commit 40696fb.
//
// Tokens are contracts: a deal's tokens run their own code inside the transaction of whoever takes or cancels it.
// A token the maker picks could, for example, ask for the taker's other tokens. The page warns and needs a tick for
// any token not on the verified list; anyone calling this contract directly must check the tokens themselves (AB-108).
//
// Safety patterns (reentrancy lock, authorize that allows only the contract's own calls, upload refused,
// checked token calls) follow the A Few Pools pool and votes contracts by Carl (bawcejawn), released by him
// under MIT for Koinos Tools.

import { System, Storage, Protobuf, Arrays, authority } from "@koinos/sdk-as";
import { escrow } from "./proto";

export const TEMPLATE = "koinos-tools-escrow/2";

const OPEN: u32 = 1;
const DONE: u32 = 2;
const CANCELLED: u32 = 3;

const MAX_DAYS: u32 = 366;
const DAY_MS: u64 = 24 * 3600 * 1000;
const MAX_LIST: u32 = 50;
const MAX_NOTE: i32 = 100;

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

const DEALS_SPACE_ID = 0;   // id (8 bytes, big endian) -> deal
const COUNT_SPACE_ID = 1;   // number of deals made
const ACCOUNT_SPACE_ID = 2; // account (25 bytes) + id -> nothing (an index: deals an account made or took)
const LOCK_SPACE_ID = 3;    // the transaction changing a deal (no reentry; see txId)

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function keyId(k: Uint8Array, at: i32): u64 {
  let v: u64 = 0;
  for (let i = 0; i < 8; i++) v = (v << 8) | u64(k[at + i]);
  return v;
}

function accountKey(account: Uint8Array, id: u64): Uint8Array {
  const k = new Uint8Array(33);
  k.set(account, 0);
  k.set(idKey(id), 25);
  return k;
}

function validNote(n: string): bool {
  if (n.length > MAX_NOTE) return false;
  for (let i = 0; i < n.length; i++) {
    const c = n.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

// The busy lock holds the id of the transaction that took it (audit AB-113, as AB-014/028/029 for gifts, token lock,
// multisig and polls). Koinos keeps a called contract's storage writes when it ends in a failure its caller ignores
// (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain flag left on by such a failure would freeze every deal.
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

export class Escrow {
  contractId: Uint8Array = System.getContractId();

  deals: Storage.Map<Uint8Array, escrow.deal> = new Storage.Map(
    this.contractId, DEALS_SPACE_ID, escrow.deal.decode, escrow.deal.encode, () => new escrow.deal()
  );
  count: Storage.Obj<escrow.uint64> = new Storage.Obj(
    this.contractId, COUNT_SPACE_ID, escrow.uint64.decode, escrow.uint64.encode, () => new escrow.uint64()
  );
  accounts: Storage.Map<Uint8Array, escrow.empty_object> = new Storage.Map(
    this.contractId, ACCOUNT_SPACE_ID, escrow.empty_object.decode, escrow.empty_object.encode, () => new escrow.empty_object()
  );
  lock: Storage.Obj<escrow.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, escrow.busy_lock.decode, escrow.busy_lock.encode, () => new escrow.busy_lock()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new escrow.busy_lock();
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

  _balance(token: Uint8Array): u64 {
    return this._balanceOf(token, this.contractId);
  }

  _balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const a = new escrow.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, escrow.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance: is it a token?");
    return Protobuf.decode<escrow.uint64>(res.res.object!, escrow.uint64.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new escrow.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, escrow.transfer_args.encode));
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

  // Tokens out: exactly `amount` must leave this contract (protects every other deal in the same token). With
  // `exact`, the receiver must also get exactly `amount` (a take: a token that taxes transfers out would short the
  // taker). Giving a maker their own tokens back is not exact, so a deposit can never be stuck by such a token.
  _push(token: Uint8Array, to: Uint8Array, amount: u64, exact: bool): void {
    const before = this._balance(token);
    const toBefore = exact ? this._balanceOf(token, to) : 0;
    this._send(token, this.contractId, to, amount);
    const after = this._balance(token);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
    if (exact) {
      const toAfter = this._balanceOf(token, to);
      System.require(toAfter >= toBefore && toAfter - toBefore == amount, "the taker would not receive the full amount (a tax on transfers?): this token can't be used here");
    }
  }

  // Only deal numbers 1..count are ever read or changed (audit AB-101): a hidden record above the count, written by
  // other code uploaded to the account before this code, is never used. Such code could also have written the count
  // itself, so pages still check that this code was the FIRST upload (checkEscrowHistory) or use a pinned address.
  _get(id: u64): escrow.deal {
    System.require(id >= 1 && id <= this.count.get()!.value, "no deal with that number");
    const d = this.deals.get(idKey(id))!;
    System.require(d.id != 0 && d.id == id, "no deal with that number");
    return d;
  }

  _index(account: Uint8Array, id: u64): void {
    this.accounts.put(accountKey(account, id), new escrow.empty_object());
  }

  _event(name: string, d: escrow.deal): void {
    const impacted: Uint8Array[] = [d.maker];
    if (d.taker.length > 0) impacted.push(d.taker);
    if (d.taken_by.length > 0 && !Arrays.equal(d.taken_by, d.taker)) impacted.push(d.taken_by);
    if (d.cancelled_to.length > 0 && !Arrays.equal(d.cancelled_to, d.maker)) impacted.push(d.cancelled_to);
    System.event(name, Protobuf.encode(d, escrow.deal.encode), impacted);
  }

  // ---------- reads ----------

  get_info(): escrow.info {
    const r = new escrow.info();
    r.template = TEMPLATE;
    r.deal_count = this.count.get()!.value;
    r.max_days = MAX_DAYS;
    return r;
  }

  get_deal(args: escrow.deal_id_args): escrow.deal {
    return this._get(args.id);
  }

  get_deals(args: escrow.list_args): escrow.deals {
    const out = new escrow.deals();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = this.count.get()!.value;
    if (count == 0) return out;
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.deals.length) < limit) {
      out.deals.push(this.deals.get(idKey(id))!);
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_account_deals(args: escrow.account_list_args): escrow.deals {
    System.require(isAddress(args.account), "account must be a Koinos address");
    const out = new escrow.deals();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    // start itself is included, so begin one place beyond it (0 = from the first or the newest)
    let key: Uint8Array;
    if (args.start == 0) key = accountKey(args.account, args.descending ? 0xffffffffffffffff : 0);
    else if (args.descending) key = accountKey(args.account, args.start == 0xffffffffffffffff ? args.start : args.start + 1);
    else key = accountKey(args.account, args.start - 1);
    while (u32(out.deals.length) < limit) {
      const next = args.descending ? this.accounts.getPrev(key) : this.accounts.getNext(key);
      if (!next || next.key!.length != 33 || !Arrays.equal(next.key!.slice(0, 25), args.account)) break;
      out.deals.push(this.deals.get(idKey(keyId(next.key!, 25)))!);
      key = next.key!;
    }
    return out;
  }

  // ---------- actions ----------

  // Every change takes the lock FIRST, before any read and before any authority check: checking a smart
  // wallet's authority runs its authorize(), which could otherwise call back in while a stale copy of a
  // deal is held (independent review finding 1).
  create(args: escrow.create_args): escrow.deal {
    this._enter();
    System.require(isAddress(args.maker), "maker must be a Koinos address");
    System.require(args.taker.length == 0 || isAddress(args.taker), "taker must be a Koinos address, or empty for anyone");
    System.require(!Arrays.equal(args.maker, this.contractId) && !Arrays.equal(args.taker, this.contractId), "the escrow itself can't be a side");
    System.require(!Arrays.equal(args.maker, args.taker), "the taker must be someone else");
    System.require(isAddress(args.give_token) && isAddress(args.get_token), "tokens must be contract addresses");
    System.require(!Arrays.equal(args.give_token, args.get_token), "the two tokens must be different");
    System.require(!Arrays.equal(args.give_token, this.contractId) && !Arrays.equal(args.get_token, this.contractId), "the escrow is not a token");
    System.require(args.give_amount > 0 && args.get_amount > 0, "amounts must be more than 0");
    System.require(validNote(args.note), "note: at most 100 plain characters");
    const now = this._now();
    System.require(args.deadline > now, "the deadline must be in the future");
    System.require(args.deadline - now <= u64(MAX_DAYS) * DAY_MS, "the deadline can be at most 366 days away");
    this._requireAuthority(args.maker, "maker");

    const id = this.count.get()!.value + 1;
    const c = new escrow.uint64();
    c.value = id;
    this.count.put(c);

    const d = new escrow.deal();
    d.id = id;
    d.maker = args.maker;
    d.taker = args.taker;
    d.give_token = args.give_token;
    d.give_amount = args.give_amount;
    d.get_token = args.get_token;
    d.get_amount = args.get_amount;
    d.deadline = args.deadline;
    d.note = args.note;
    d.state = OPEN;
    d.created_at = now;
    this.deals.put(idKey(id), d);
    this._index(d.maker, id); // a named taker is listed only once they take it (AB-111)

    this._pull(d.give_token, d.maker, d.give_amount);
    this._exit();
    this._event("escrow.created_event", d);
    return d;
  }

  take(args: escrow.take_args): escrow.deal {
    this._enter();
    const d = this._get(args.id);
    System.require(d.state == OPEN, "this deal is already closed");
    System.require(this._now() < d.deadline, "this deal's deadline has passed");
    System.require(isAddress(args.taker), "taker must be a Koinos address");
    System.require(!Arrays.equal(args.taker, d.maker), "the maker can't take their own deal: cancel it instead");
    System.require(!Arrays.equal(args.taker, this.contractId), "the escrow itself can't be a side");
    if (d.taker.length > 0) System.require(Arrays.equal(args.taker, d.taker), "this deal is only for one wallet, and it is not this one");
    // the terms the taker reviewed must be the deal's terms (AB-114): a lying node can't change what they pay or get
    System.require(
      Arrays.equal(args.maker, d.maker) &&
      Arrays.equal(args.give_token, d.give_token) && args.give_amount == d.give_amount &&
      Arrays.equal(args.get_token, d.get_token) && args.get_amount == d.get_amount,
      "the deal's terms are not the ones you reviewed: nothing was taken"
    );
    this._requireAuthority(args.taker, "taker");

    d.state = DONE;
    d.taken_by = args.taker;
    d.closed_at = this._now();
    this.deals.put(idKey(d.id), d);
    this._index(args.taker, d.id);

    // the taker pays the maker directly (the maker must receive the full amount, and the escrow's own balance of
    // that token must not move); then the escrow releases the maker's tokens to the taker
    const held = this._balance(d.get_token);
    const makerBefore = this._balanceOf(d.get_token, d.maker);
    this._send(d.get_token, args.taker, d.maker, d.get_amount);
    const makerAfter = this._balanceOf(d.get_token, d.maker);
    System.require(makerAfter >= makerBefore && makerAfter - makerBefore == d.get_amount, "the maker would not receive the full amount (a fee or tax on transfers?): this token can't be used here");
    System.require(this._balance(d.get_token) == held, "the token moved the escrow's balance: it can't be used here");
    this._push(d.give_token, args.taker, d.give_amount, true);
    this._exit();
    this._event("escrow.taken_event", d);
    return d;
  }

  cancel(args: escrow.deal_id_args): escrow.deal {
    this._enter();
    const d = this._get(args.id);
    System.require(d.state == OPEN, "this deal is already closed");
    // before the deadline only the maker can cancel; after it anyone can (the tokens still go to the maker)
    if (this._now() < d.deadline) this._requireAuthority(d.maker, "maker (before the deadline only the maker can cancel)");

    d.state = CANCELLED;
    d.closed_at = this._now();
    d.cancelled_to = d.maker;
    this.deals.put(idKey(d.id), d);
    this._push(d.give_token, d.maker, d.give_amount, false);
    this._exit();
    this._event("escrow.cancelled_event", d);
    return d;
  }

  // The maker only (before or after the deadline): cancel and send the tokens to `to`, another wallet of theirs,
  // for when the maker's own address can't receive the token any more (AB-106).
  cancel_to(args: escrow.cancel_to_args): escrow.deal {
    this._enter();
    const d = this._get(args.id);
    System.require(d.state == OPEN, "this deal is already closed");
    System.require(isAddress(args.to) && !Arrays.equal(args.to, this.contractId), "send it to a Koinos address");
    this._requireAuthority(d.maker, "maker");

    d.state = CANCELLED;
    d.closed_at = this._now();
    d.cancelled_to = args.to;
    this.deals.put(idKey(d.id), d);
    this._push(d.give_token, args.to, d.give_amount, false);
    this._exit();
    this._event("escrow.cancelled_event", d);
    return d;
  }

  // ---------- authority ----------

  // Uploaded with authorizes_call_contract, authorizes_transaction_application and authorizes_upload_contract
  // on, so the chain asks this function, and:
  //  - contract_call: only this contract's own code may move its tokens (not the contract key, not another contract);
  //  - upload_contract: always refused, so the code can never change;
  //  - transaction_application: refused (nobody can send transactions as the escrow).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    return new authority.authorize_result(false);
  }
}
