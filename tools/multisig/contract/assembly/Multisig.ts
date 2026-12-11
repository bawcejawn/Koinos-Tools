// Koinos Tools 2-of-3 multisig wallet (template "koinos-tools-multisig/2"). MIT licensed.
//
// A wallet with 3 owners (wallet addresses). Nothing leaves it unless 2 of the 3 owners agree:
//  - An owner proposes what the wallet should do: up to 5 contract calls (for example "send 100 KOIN to
//    this address"). Proposing counts as that owner's approval.
//  - A second owner approves the EXACT calls: approve carries the sha256 of the calls the owner reviewed, and the
//    wallet refuses it unless that matches what is stored (audit AB-121: a lying node can't make an owner approve
//    calls they never saw).
//  - With 2 approvals the proposal is ready, and anyone can run it (execute). The run is a transaction the WALLET
//    pays for (payer = the wallet, its own Mana), signed only by a throwaway key that holds nothing: never by an
//    owner (audit AB-032). A plain wallet's signature counts for every contract a transaction calls, so a proposal
//    run inside an owner's signed transaction could reach that owner's own coins; here no owner signs it. The
//    wallet pays only for that one call, at most RUN_RC_LIMIT, and at most once every 2 minutes per proposal.
//    If one call fails, nothing happens and the proposal stays ready.
//  - An owner can take back their approval while a proposal waits; the owner who proposed it can cancel it;
//    a proposal that is not run in time (1 minute to 30 days, chosen when proposing) can not run.
//  - Owners are swapped only by the wallet itself, through an approved proposal (replace_owner). After a
//    swap, proposals that were waiting can not run any more (approvals given under the old owners never
//    count again): propose them again.
//  - The code is locked when it is set up: after initialize, authorize() refuses everything except the
//    wallet's own calls while a proposal runs, and paying for a run of a ready proposal, so the key of the
//    wallet's address can never upload new code or move what it holds.
//
// Proof of a clean start: initialize refuses unless every storage space is empty (code uploaded to this
// address earlier could have written fake proposals), and saves its own transaction id and block height.
// Pages check that transaction on the chain: exactly this code uploaded with all switches on, then
// initialize, not reverted. A copy without such a transaction is not trusted.
// While the calls of a proposal run, every method that changes anything refuses to run (a called contract
// can not call back in), except replace_owner, which only the wallet itself may call.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value, protocol } from "@koinos/sdk-as";
import { multisig } from "./proto";

export const TEMPLATE = "koinos-tools-multisig/2";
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
const EXECUTE_ENTRY: u32 = 0xbe6bdfe8; // first 4 bytes of sha256("execute"); a test checks it
export const RUN_RC_LIMIT: u64 = 1_000_000_000; // the wallet pays at most 10 KOIN of Mana for one run
export const RETRY_MS: u64 = 2 * 60 * 1000; // and pays for a run of the same proposal at most once every 2 minutes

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

// sha256 as 32 bytes (the hash system call answers a multihash: 0x12 0x20 + the digest).
function sha256(data: Uint8Array): Uint8Array {
  const h = System.hash(Crypto.multicodec.sha2_256, data)!;
  if (h.length == 34 && h[0] == 0x12 && h[1] == 0x20) return h.slice(2);
  return h;
}

// The hash an owner's approve must carry: sha256 of the proposal's calls, encoded as a call_list.
export function callsHash(calls: multisig.call[]): Uint8Array {
  const l = new multisig.call_list();
  l.calls = calls;
  return sha256(Protobuf.encode(l, multisig.call_list.encode));
}

// The addresses that signed this transaction.
function signers(): Uint8Array[] {
  const out: Uint8Array[] = [];
  const field = System.getTransactionField("signatures");
  if (!field || !field.message_value) return out;
  const signatures = Protobuf.decode<value.list_type>(field.message_value!.value!, value.list_type.decode);
  const id = System.getTransactionField("id")!.bytes_value;
  for (let i = 0; i < signatures.values.length; i++) {
    const publicKey = System.recoverPublicKey(signatures.values[i].bytes_value, id);
    if (publicKey) out.push(Crypto.addressFromPublicKey(publicKey!));
  }
  return out;
}

// The transaction's operations.
function txOps(): Array<protocol.operation> {
  const out = new Array<protocol.operation>();
  const f = System.getTransactionField("operations");
  if (f == null || f.message_value == null) return out;
  const list = Protobuf.decode<value.list_type>(f.message_value!.value!, value.list_type.decode);
  for (let i = 0; i < list.values.length; i++) {
    const m = list.values[i].message_value;
    if (m == null) return new Array<protocol.operation>();
    out.push(Protobuf.decode<protocol.operation>(m.value!, protocol.operation.decode));
  }
  return out;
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

  approve(args: multisig.approve_args): multisig.empty_object {
    const i = this.ready();
    this.enter();
    this.requireOwner(i, args.owner);
    const p = this.load(args.id);
    this.requireOpen(p);
    System.require(Arrays.equal(args.calls_hash, callsHash(p.calls)),
      "these are not the calls you reviewed: read the proposal again (from a node you trust) before approving");
    System.require(indexOf(p.approvals, args.owner) < 0, "you already approved this proposal");
    p.approvals.push(args.owner);
    this.proposals.put(idKey(p.id), p);
    this.emit("approved", p.id, args.owner);
    if (this.countApprovals(i, p) >= THRESHOLD) this.emit("ready", p.id, args.owner);
    this.leave();
    return new multisig.empty_object();
  }

  // Why a proposal can't run now ("" = it can). Shared by execute and by authorize (paying for the run).
  whyNotRunnable(i: multisig.wallet_info, p: multisig.proposal | null): string {
    if (p == null) return "no proposal with that number";
    if (p.status != WAITING) return "this proposal is no longer waiting (it ran or was cancelled)";
    if (this.now() > p.expires_ms) return "this proposal ran out of time: propose it again";
    if (p.owners_version != i.owners_version) return "the owners changed since this was proposed: propose it again";
    if (this.countApprovals(i, p) < THRESHOLD) return "this proposal needs 2 owners' approval first";
    return "";
  }

  // The run: straight from a transaction (never through a contract) that the wallet pays for and no owner signs.
  execute(args: multisig.id_args): multisig.empty_object {
    const i = this.ready();
    this.enter();
    System.require(System.getCaller().caller.length == 0, "run a proposal straight from a transaction, not through a contract");
    const payer = System.getTransactionField("header.payer");
    System.require(payer != null && Arrays.equal(payer!.bytes_value, this.contractId),
      "a proposal runs only in a transaction the wallet pays for (payer = the wallet), so no owner has to sign it");
    const who = signers();
    for (let k = 0; k < who.length; k++) {
      System.require(indexOf(i.owners, who[k]) < 0 && !Arrays.equal(who[k], this.contractId),
        "an owner must never sign the run: use a throwaway key (the page makes one)");
    }
    const found = this.proposals.get(idKey(args.id));
    const why = this.whyNotRunnable(i, found != null && found!.id == args.id && args.id > 0 ? found : null);
    System.require(why.length == 0, why);
    const p = found!;
    // The calls run first and the proposal is marked done only once every one of them worked (audit AB-029): a
    // failed call reverts the whole transaction, so a proposal is never left marked done but half run. It can't
    // run twice: the lock refuses any call back into the wallet during this transaction.
    for (let k = 0; k < p.calls.length; k++) {
      const c = p.calls[k];
      const r = System.call(c.contract_id, c.entry_point, c.args);
      if (r.code != 0) {
        const msg = r.res.error && r.res.error!.message.length > 0 ? r.res.error!.message : "unknown error";
        // revert, never fail (audit AB-029)
        System.revert(`call ${k + 1} of the proposal failed: ${msg}`);
      }
    }
    p.status = DONE;
    p.done_ms = this.now();
    p.done_by = who.length > 0 ? who[0] : new Uint8Array(0);
    this.proposals.put(idKey(p.id), p);
    this.emit("done", p.id, p.done_by);
    this.leave();
    return new multisig.empty_object();
  }

  // The chain asks before the wallet pays for a transaction. Yes only for one run of a ready proposal: a single
  // operation, execute on this wallet, no owner's signature, Mana limit at most RUN_RC_LIMIT, and no other paid
  // try of that proposal in the last 2 minutes (the try is noted even if the run then fails, so a run that keeps
  // failing can't burn the wallet's Mana).
  paysForRun(i: multisig.wallet_info): bool {
    if (System.getCaller().caller.length != 0) return false;
    const payer = System.getTransactionField("header.payer");
    if (payer == null || !Arrays.equal(payer.bytes_value, this.contractId)) return false;
    const rc = System.getTransactionField("header.rc_limit");
    if (rc == null || rc.uint64_value > RUN_RC_LIMIT) return false;
    // Signers before operations: the operations of a big transaction (an upload) don't fit the read buffer, and a
    // read that doesn't fit stops authorize, which the chain also treats as "no".
    const who = signers();
    if (who.length == 0) return false;
    for (let k = 0; k < who.length; k++) {
      if (indexOf(i.owners, who[k]) >= 0 || Arrays.equal(who[k], this.contractId)) return false;
    }
    const ops = txOps();
    if (ops.length != 1 || ops[0].call_contract == null) return false;
    const c = ops[0].call_contract!;
    if (!Arrays.equal(c.contract_id, this.contractId) || c.entry_point != EXECUTE_ENTRY) return false;
    const id = Protobuf.decode<multisig.id_args>(c.args, multisig.id_args.decode).id;
    if (id == 0) return false;
    const p = this.proposals.get(idKey(id));
    if (p == null || p!.id != id || this.whyNotRunnable(i, p).length > 0) return false;
    const now = this.now();
    if (p!.last_try_ms > 0 && now < p!.last_try_ms + RETRY_MS) return false;
    p!.last_try_ms = now;
    this.proposals.put(idKey(id), p!);
    return true;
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
  // calls (made while an approved proposal runs), and paying for a run. Never a signature, so the address's key
  // is useless.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    // Only while one of its own proposals runs (the wallet holds its busy lock in this transaction), and only for
    // a call the wallet itself makes (audit AB-036).
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      return new authority.authorize_result(Arrays.equal(args.call!.caller, this.contractId) && this.held());
    }
    // Paying for one run of a ready proposal (see paysForRun).
    if (args.type == authority.authorization_type.transaction_application) return new authority.authorize_result(this.paysForRun(i));
    return new authority.authorize_result(false);
  }
}
