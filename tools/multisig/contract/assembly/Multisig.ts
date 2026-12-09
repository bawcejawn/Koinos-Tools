// Koinos Tools 2-of-3 multisig wallet (template "koinos-tools-multisig/1"). MIT licensed.
//
// A wallet with 3 owners (wallet addresses). Nothing leaves it unless 2 of the 3 owners agree:
//  - An owner proposes what the wallet should do: up to 5 contract calls (for example "send 100 KOIN to
//    this address"). Proposing counts as that owner's approval.
//  - A second owner approves it, and the calls run at once, in that same transaction (paid for with the
//    approving owner's Mana). If one call fails, nothing happens and the proposal stays open.
//  - An owner can take back their approval while a proposal waits; the owner who proposed it can cancel it;
//    a proposal that is not approved in time (1 minute to 30 days, chosen when proposing) can not run.
//  - Owners are swapped only by the wallet itself, through an approved proposal (replace_owner). After a
//    swap, proposals that were waiting can not run any more (approvals given under the old owners never
//    count again): propose them again.
//  - The code is locked when it is set up: after initialize, authorize() refuses everything except the
//    wallet's own calls, so the key of the wallet's address can never upload new code or move what it holds.
//
// Proof of a clean start: initialize refuses unless every storage space is empty (code uploaded to this
// address earlier could have written fake proposals), and saves its own transaction id and block height.
// Pages check that transaction on the chain: exactly this code uploaded with all switches on, then
// initialize, not reverted. A copy without such a transaction is not trusted.
// While the calls of a proposal run, every method that changes anything refuses to run (a called contract
// can not call back in), except replace_owner, which only the wallet itself may call.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { multisig } from "./proto";

export const TEMPLATE = "koinos-tools-multisig/1";
export const OWNERS: i32 = 3;
export const THRESHOLD: u32 = 2;
export const MIN_LIFE_MS: u64 = 60 * 1000; // a proposal can be approved for at least 1 minute ...
export const MAX_LIFE_MS: u64 = 30 * 24 * 3600 * 1000; // ... and at most 30 days
export const MAX_CALLS: u32 = 5;
const MAX_ARGS_BYTES: i32 = 4096;
const MAX_TOTAL_ARGS_BYTES: i32 = 4096; // all calls of one proposal together: it must fit the read buffer (index.ts)
const LIST_BYTES: i32 = 32768; // a page of proposals stops before about this many bytes of call arguments
const MAX_LIST: u32 = 20;
const REPLACE_OWNER_ENTRY: u32 = 0xe67d169a; // first 4 bytes of sha256("replace_owner"); a test checks it
// Token methods whose first field is the account whose coins move (KCS-4 / KCS-5): transfer, approve, burn,
// transfer_from, set_approval_for_all. A test checks each against sha256(name).
const TRANSFER_ENTRY: u32 = 0x27f576ca;
const APPROVE_ENTRY: u32 = 0x74e21680;
const BURN_ENTRY: u32 = 0x859facc5;
const TRANSFER_FROM_ENTRY: u32 = 0x86c8ccd7;
const APPROVAL_FOR_ALL_ENTRY: u32 = 0x20442216;

const INFO_SPACE_ID = 0;
const PROPOSALS_SPACE_ID = 1;
const GUARD_SPACE_ID = 2;

const WAITING: u32 = 0;
const DONE: u32 = 1;
const CANCELLED: u32 = 2;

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

function u64v(v: u64): multisig.uint64 {
  const o = new multisig.uint64();
  o.value = v;
  return o;
}

function indexOf(list: Uint8Array[], a: Uint8Array): i32 {
  for (let i = 0; i < list.length; i++) if (Arrays.equal(list[i], a)) return i;
  return -1;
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

// True if `needle` appears anywhere in `hay`.
function containsBytes(hay: Uint8Array, needle: Uint8Array): bool {
  if (needle.length == 0 || hay.length < needle.length) return false;
  for (let s = 0; s <= hay.length - needle.length; s++) {
    let k = 0;
    while (k < needle.length && hay[s + k] == needle[k]) k++;
    if (k == needle.length) return true;
  }
  return false;
}

// Reads one varint at `pos[0]` into `out[0]`, only if written in its shortest form (no padded copies).
function readVarint(b: Uint8Array, pos: i32[], out: u64[]): bool {
  let v: u64 = 0;
  let shift: u32 = 0;
  let p = pos[0];
  const start = p;
  while (true) {
    if (p >= b.length || shift > 63) return false;
    const x = b[p++];
    if (shift == 63 && x > 1) return false;
    v |= (<u64>(x & 0x7f)) << shift;
    if ((x & 0x80) == 0) {
      if (x == 0 && p - start > 1) return false;
      break;
    }
    shift += 7;
  }
  pos[0] = p;
  out[0] = v;
  return true;
}

// True only if `args` is plain protobuf with field 1 present exactly once as a 25-byte value equal to `self`, every
// field number used at most once, and only varint (0) or length-delimited (2) fields.
function fromIsSelfOnly(args: Uint8Array, self: Uint8Array): bool {
  const seen = new Set<u64>();
  const pos: i32[] = [0];
  const out: u64[] = [0];
  let from = false;
  while (pos[0] < args.length) {
    if (!readVarint(args, pos, out)) return false;
    const field = out[0] >> 3;
    const wire = out[0] & 7;
    if (field == 0 || seen.has(field)) return false;
    seen.add(field);
    if (wire == 0) {
      if (field == 1 || !readVarint(args, pos, out)) return false;
    } else if (wire == 2) {
      if (!readVarint(args, pos, out)) return false;
      const len = out[0];
      if (len > <u64>(args.length - pos[0])) return false;
      const start = pos[0];
      pos[0] = start + <i32>len;
      if (field == 1) {
        if (len != 25 || !Arrays.equal(args.slice(start, start + 25), self)) return false;
        from = true;
      }
    } else {
      return false;
    }
  }
  return from;
}

// A proposal's calls run inside the final approver's own signed transaction, and a plain wallet's signature counts
// for every contract in it (audit AB-032). So a call may never name an owner's own coins: a token call
// (transfer, approve, burn, transfer_from, set_approval_for_all) must move the wallet's own coins (its first
// field is this wallet), and any other call may not name an owner at all. Swapping an owner (a call to the
// wallet itself) is the one exception.
function checkCall(self: Uint8Array, owners: Uint8Array[], c: multisig.call): void {
  if (Arrays.equal(c.contract_id, self)) return;
  const e = c.entry_point;
  if (e == TRANSFER_ENTRY || e == APPROVE_ENTRY || e == BURN_ENTRY || e == TRANSFER_FROM_ENTRY || e == APPROVAL_FOR_ALL_ENTRY) {
    // Field 1 (from/owner) must be this wallet, written once (0x0a 0x19 <address>). Every field is read, because a
    // protobuf decoder keeps the LAST copy of a repeated field: "0a19<wallet> 0a19<owner>" would name the owner.
    System.require(fromIsSelfOnly(c.args, self),
      "a proposal can only move the wallet's own coins, never an owner's: the token call must name this wallet as from/owner, once");
    return;
  }
  for (let k = 0; k < owners.length; k++) {
    System.require(!containsBytes(c.args, owners[k]), "a proposal's call can't name an owner: it would run in that owner's own signed transaction");
  }
}

export class Multisig {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<multisig.wallet_info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, multisig.wallet_info.decode, multisig.wallet_info.encode, () => new multisig.wallet_info()
  );
  proposals: Storage.Map<Uint8Array, multisig.proposal> = new Storage.Map(
    this.contractId, PROPOSALS_SPACE_ID, multisig.proposal.decode, multisig.proposal.encode, () => new multisig.proposal()
  );
  guard: Storage.Obj<multisig.busy_lock> = new Storage.Obj(
    this.contractId, GUARD_SPACE_ID, multisig.busy_lock.decode, multisig.busy_lock.encode, () => new multisig.busy_lock()
  );

  // No re-entry: a contract called by a proposal can not call back into a method that changes anything.
  // The lock is per transaction: see txId.
  enter(): void {
    const id = txId();
    System.require(!Arrays.equal(this.guard.get()!.transaction, id), "the wallet is busy: a called contract tried to call back in");
    const l = new multisig.busy_lock();
    l.transaction = id;
    this.guard.put(l);
  }

  // True while this transaction holds the lock (an approved proposal is running).
  held(): bool {
    return Arrays.equal(this.guard.get()!.transaction, txId());
  }

  leave(): void {
    this.guard.remove();
  }

  ready(): multisig.wallet_info {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the wallet is not set up yet");
    return i;
  }

  now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  // The owner must be one of the 3 owners and must have signed (or authorized) this transaction.
  // Called straight from the owner's transaction (or by the owner's own smart wallet), never through another
  // contract: a plain wallet's signature authorizes every contract in the transaction it signs, so without
  // this a dApp the owner signs for could approve a proposal in their name.
  requireOwner(i: multisig.wallet_info, owner: Uint8Array): void {
    System.require(isAddress(owner) && indexOf(i.owners, owner) >= 0, "only one of the wallet's 3 owners can do this");
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, owner), "owners must call the wallet directly, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, owner);
  }

  load(id: u64): multisig.proposal {
    const p = this.proposals.get(idKey(id));
    System.require(p != null && p!.id == id && id > 0, "no proposal with that number");
    return p!;
  }

  requireOpen(p: multisig.proposal): void {
    System.require(p.status == WAITING, "this proposal is no longer waiting (it ran or was cancelled)");
    System.require(this.now() <= p.expires_ms, "this proposal ran out of time: propose it again");
    System.require(p.owners_version == this.info.get()!.owners_version, "the owners changed since this was proposed: propose it again");
  }

  // Approvals that still count: only from wallets that are owners now.
  countApprovals(i: multisig.wallet_info, p: multisig.proposal): u32 {
    let n: u32 = 0;
    for (let k = 0; k < p.approvals.length; k++) if (indexOf(i.owners, p.approvals[k]) >= 0) n++;
    return n;
  }

  emit(kind: string, id: u64, owner: Uint8Array): void {
    const e = new multisig.proposal_event();
    e.kind = kind;
    e.id = id;
    e.owner = owner;
    System.event("multisig.proposal_event", Protobuf.encode(e, multisig.proposal_event.encode), [owner, this.contractId]);
  }

  // ---------- reading ----------

  get_info(): multisig.wallet_info {
    return this.info.get()!;
  }

  get_proposal(args: multisig.id_args): multisig.proposal {
    return this.load(args.id);
  }

  get_proposals(args: multisig.list_args): multisig.proposal_list {
    const out = new multisig.proposal_list();
    const count = this.info.get()!.proposal_count;
    let id = args.start == 0 || args.start > count ? count : args.start;
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    let bytes: i32 = 0;
    while (id > 0 && <u32>out.proposals.length < limit) {
      const p = this.proposals.get(idKey(id));
      if (p != null) {
        let size: i32 = 300;
        for (let k = 0; k < p!.calls.length; k++) size += p!.calls[k].args.length + 40;
        // Always at least one; then stop before the page gets too big for a node to return.
        if (out.proposals.length > 0 && bytes + size > LIST_BYTES) break;
        bytes += size;
        out.proposals.push(p!);
      }
      id--;
    }
    return out;
  }

  // ---------- proposals ----------

  propose(args: multisig.propose_args): multisig.uint64 {
    const i = this.ready();
    this.enter();
    this.requireOwner(i, args.proposer);
    System.require(validText(args.title, 1, 80), "title: 1 to 80 plain letters, numbers, spaces or signs");
    System.require(args.calls.length >= 1 && <u32>args.calls.length <= MAX_CALLS, "a proposal makes 1 to 5 calls");
    let total: i32 = 0;
    for (let k = 0; k < args.calls.length; k++) {
      const c = args.calls[k];
      System.require(isAddress(c.contract_id), "each call needs a contract address");
      System.require(c.args.length <= MAX_ARGS_BYTES, "a call's arguments are too long");
      total += c.args.length;
      System.require(total <= MAX_TOTAL_ARGS_BYTES, "the calls' arguments are too long together (4096 bytes at most)");
      if (Arrays.equal(c.contract_id, this.contractId)) {
        System.require(c.entry_point == REPLACE_OWNER_ENTRY, "the wallet can only call itself to swap an owner");
      }
      checkCall(this.contractId, i.owners, c);
    }
    System.require(args.life_ms >= MIN_LIFE_MS && args.life_ms <= MAX_LIFE_MS, "a proposal can wait 1 minute to 30 days");

    const id = i.proposal_count + 1;
    i.proposal_count = id;
    this.info.put(i);

    const p = new multisig.proposal();
    p.id = id;
    p.proposer = args.proposer;
    p.title = args.title;
    p.calls = args.calls;
    p.approvals = [args.proposer];
    p.status = WAITING;
    p.created_ms = this.now();
    p.expires_ms = p.created_ms + args.life_ms;
    p.owners_version = i.owners_version;
    this.proposals.put(idKey(id), p);
    this.emit("proposed", id, args.proposer);
    this.leave();
    return u64v(id);
  }

  approve(args: multisig.owner_args): multisig.empty_object {
    const i = this.ready();
    this.enter();
    this.requireOwner(i, args.owner);
    const p = this.load(args.id);
    this.requireOpen(p);
    System.require(indexOf(p.approvals, args.owner) < 0, "you already approved this proposal");
    p.approvals.push(args.owner);
    this.emit("approved", p.id, args.owner);

    if (this.countApprovals(i, p) >= THRESHOLD) {
      // The calls run first and the proposal is marked done only once every one of them worked (audit AB-029): a
      // failed call reverts the whole transaction, so a proposal is never left marked done but half run. It
      // can't run twice: the lock refuses any call back into approve during this transaction.
      for (let k = 0; k < p.calls.length; k++) {
        const c = p.calls[k];
        checkCall(this.contractId, i.owners, c); // the owners can't have changed (owners_version), checked again anyway
        const r = System.call(c.contract_id, c.entry_point, c.args);
        if (r.code != 0) {
          const why = r.res.error && r.res.error!.message.length > 0 ? r.res.error!.message : "unknown error";
          // revert, never fail: a co-owner that is a contract could ignore a failure and keep a half-run
          // proposal marked done (audit AB-029)
          System.revert(`call ${k + 1} of the proposal failed: ${why}`);
        }
      }
      p.status = DONE;
      p.done_ms = this.now();
      p.done_by = args.owner;
      this.proposals.put(idKey(p.id), p);
      this.emit("done", p.id, args.owner);
    } else {
      this.proposals.put(idKey(p.id), p);
    }
    this.leave();
    return new multisig.empty_object();
  }

  revoke(args: multisig.owner_args): multisig.empty_object {
    const i = this.ready();
    this.enter();
    this.requireOwner(i, args.owner);
    const p = this.load(args.id);
    System.require(p.status == WAITING, "this proposal is no longer waiting (it ran or was cancelled)");
    const at = indexOf(p.approvals, args.owner);
    System.require(at >= 0, "you have not approved this proposal");
    const kept: Uint8Array[] = [];
    for (let k = 0; k < p.approvals.length; k++) if (k != at) kept.push(p.approvals[k]);
    p.approvals = kept;
    this.proposals.put(idKey(p.id), p);
    this.emit("revoked", p.id, args.owner);
    this.leave();
    return new multisig.empty_object();
  }

  cancel(args: multisig.owner_args): multisig.empty_object {
    const i = this.ready();
    this.enter();
    this.requireOwner(i, args.owner);
    const p = this.load(args.id);
    System.require(p.status == WAITING, "this proposal is no longer waiting (it ran or was cancelled)");
    System.require(Arrays.equal(p.proposer, args.owner), "only the owner who proposed it can cancel it");
    p.status = CANCELLED;
    p.done_ms = this.now();
    p.done_by = args.owner;
    this.proposals.put(idKey(p.id), p);
    this.emit("cancelled", p.id, args.owner);
    this.leave();
    return new multisig.empty_object();
  }

  // Only the wallet itself, while an approved proposal runs.
  replace_owner(args: multisig.replace_owner_args): multisig.empty_object {
    const i = this.ready();
    const caller = System.getCaller();
    System.require(Arrays.equal(caller.caller, this.contractId) && this.held(),
      "owners are swapped only by an approved proposal of this wallet");
    const at = indexOf(i.owners, args.old_owner);
    System.require(at >= 0, "the owner to replace is not an owner");
    System.require(isAddress(args.new_owner), "the new owner is not a valid address");
    System.require(!Arrays.equal(args.new_owner, this.contractId), "the wallet can not own itself");
    System.require(indexOf(i.owners, args.new_owner) < 0, "the new owner is already an owner");
    i.owners[at] = args.new_owner;
    i.owners_version = i.owners_version + 1;
    this.info.put(i);
    const e = new multisig.owner_event();
    e.old_owner = args.old_owner;
    e.new_owner = args.new_owner;
    System.event("multisig.owner_event", Protobuf.encode(e, multisig.owner_event.encode), [args.old_owner, args.new_owner]);
    return new multisig.empty_object();
  }

  // ---------- set up ----------

  initialize(args: multisig.initialize_args): multisig.empty_object {
    const i = this.info.get()!;
    System.require(i.template.length == 0, "the wallet is already set up");
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the wallet with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(validText(args.name, 1, 32), "name: 1 to 32 plain letters, numbers, spaces or signs");
    System.require(args.owners.length == OWNERS, "a wallet has exactly 3 owners");
    for (let k = 0; k < args.owners.length; k++) {
      const o = args.owners[k];
      System.require(isAddress(o), "each owner must be a valid address");
      System.require(!Arrays.equal(o, this.contractId), "the wallet can not own itself");
      for (let j = 0; j < k; j++) System.require(!Arrays.equal(o, args.owners[j]), "the 3 owners must be 3 different wallets");
    }
    System.require(
      i.name.length == 0 && i.owners.length == 0 && i.proposal_count == 0 && i.setup_transaction.length == 0 &&
      this.proposals.getNext(new Uint8Array(0)) == null && this.guard.get()!.transaction.length == 0,
      "this address already holds data from other code: set up a wallet on a NEW, empty account"
    );
    const n = new multisig.wallet_info();
    n.template = TEMPLATE;
    n.name = args.name;
    n.owners = args.owners;
    n.threshold = THRESHOLD;
    n.min_life_ms = MIN_LIFE_MS;
    n.max_life_ms = MAX_LIFE_MS;
    n.max_calls = MAX_CALLS;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);
    return new multisig.empty_object();
  }

  // Before set up: only the new address's own key (to upload and initialize). After: only the wallet's own
  // calls (made while an approved proposal runs). Never a signature, so the address's key is useless.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    // Only while one of its own proposals runs (the wallet holds its busy lock in this transaction), and only for
    // a call the wallet itself makes (audit AB-036).
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      return new authority.authorize_result(Arrays.equal(args.call!.caller, this.contractId) && this.held());
    }
    return new authority.authorize_result(false);
  }
}
