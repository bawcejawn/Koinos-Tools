// Koinos Tools community polls (template "koinos-tools-polls/1"). MIT licensed.
//
// One contract per community. Its owner asks questions; every wallet gives each question one thumbs up or down.
//  - Free except Mana: no fee, and the contract never holds or moves tokens.
//  - A wallet signs its own vote. It can change it or take it back at any time.
//  - Only the owner opens questions (open_item). Each question has a rule, fixed for good at its first vote:
//      mode 0: one wallet, one vote.
//      mode 1: a vote counts the voter's balance of one token, read when the wallet votes. Tokens can move after
//              that, so anyone can call recount(voter, item) to read that balance again (a wallet holding none
//              loses its vote). The totals are advisory: they are as fresh as the last recount.
//  - The owner can hand the owner role to another wallet (propose_owner, then accept_owner signed by it).
//  - New code needs TWO keys: the owner announces it (announce_upgrade); after a 24-hour notice (so voters see the
//    warning first: audit AB-034), within the next 24 hours, ONE upload paid by the owner wallet AND signed by the
//    poll address's own key. Nobody can act as the poll otherwise.
//
// Rebuilt for Koinos Tools from the design of Carl's (bawcejawn) A Few Pools Roadmap votes contract: the two voting
// modes, the rule that locks at the first vote, recount, the owner hand-over and the two-key upgrade. The one-time
// initialize signed by the contract key comes from that contract (released under MIT for Koinos Tools, 2026-12-05);
// the reentrancy lock and the direct-call check follow the Koinos Tools DAO voting contract.

import { System, Storage, Protobuf, Arrays, Crypto, authority, chain, value } from "@koinos/sdk-as";
import { polls } from "./proto";

export const TEMPLATE = "koinos-tools-polls/1";

const NONE: u32 = 0;
const UP: u32 = 1;
const DOWN: u32 = 2;
const ONE_WALLET: u32 = 0;
const TOKEN_BALANCE: u32 = 1;

const MAX_LIST: u32 = 50;
const UPGRADE_NOTICE_MS: u64 = 24 * 3600 * 1000; // an announced upload waits this long, so the page warning shows first
const UPGRADE_WINDOW_MS: u64 = 24 * 3600 * 1000;
const BALANCE_OF: u32 = 0x5c721497;

const SETTINGS_SPACE_ID = 0;
const ITEMS_SPACE_ID = 1;   // id (8 bytes, big endian) -> item
const VOTES_SPACE_ID = 2;   // id + voter -> choice
const UPGRADE_SPACE_ID = 3; // when the owner last announced an upgrade (0 = none)
const LOCK_SPACE_ID = 4;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function voteKey(id: u64, voter: Uint8Array): Uint8Array {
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

export class Polls {
  contractId: Uint8Array = System.getContractId();

  settings: Storage.Obj<polls.settings> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, polls.settings.decode, polls.settings.encode, () => new polls.settings()
  );
  items: Storage.Map<Uint8Array, polls.item> = new Storage.Map(
    this.contractId, ITEMS_SPACE_ID, polls.item.decode, polls.item.encode, () => new polls.item()
  );
  votes: Storage.Map<Uint8Array, polls.choice> = new Storage.Map(
    this.contractId, VOTES_SPACE_ID, polls.choice.decode, polls.choice.encode, () => new polls.choice()
  );
  upgrade: Storage.Obj<polls.uint64> = new Storage.Obj(
    this.contractId, UPGRADE_SPACE_ID, polls.uint64.decode, polls.uint64.encode, () => new polls.uint64()
  );
  lock: Storage.Obj<polls.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, polls.busy_lock.decode, polls.busy_lock.encode, () => new polls.busy_lock()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new polls.busy_lock();
    l.transaction = id;
    this.lock.put(l);
  }

  _exit(): void {
    this.lock.remove();
  }

  _ready(): polls.settings {
    const s = this.settings.get()!;
    System.require(s.owner.length > 0, "this poll is not set up yet");
    return s;
  }

  // The chain's authority check passes for ANY contract running inside a transaction the account signed, so a
  // contract the person called for something else could act for them here. Allow only a direct call (no calling
  // contract) or a call by the account itself (a smart wallet, such as a multisig owner).
  _requireAuthority(account: Uint8Array, who: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "the " + who + " must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, account), "not signed by the " + who);
  }

  _requireOwner(): polls.settings {
    const s = this._ready();
    this._requireAuthority(s.owner, "owner");
    return s;
  }

  _balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const a = new polls.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, polls.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance");
    return Protobuf.decode<polls.uint64>(res.res.object!, polls.uint64.decode).value;
  }

  _get(id: u64): polls.item {
    const it = this.items.get(idKey(id))!;
    System.require(it.id != 0 && it.id == id, "no question with that number");
    return it;
  }

  // checks a rule; for mode 1 the token must answer balance_of, so a typo is caught now
  _checkRule(mode: u32, token: Uint8Array): void {
    if (mode == ONE_WALLET) {
      System.require(token.length == 0, "a one-wallet question has no token");
      return;
    }
    System.require(mode == TOKEN_BALANCE, "mode must be 0 (one wallet, one vote) or 1 (token balance)");
    System.require(isAddress(token) && !Arrays.equal(token, this.contractId), "token must be a token contract address");
    this._balanceOf(token, this.contractId);
  }

  _itemEvent(it: polls.item, owner: Uint8Array): void {
    System.event("polls.item_event", Protobuf.encode(it, polls.item.encode), [owner]);
  }

  _settingsEvent(s: polls.settings, also: Uint8Array): void {
    const imp: Uint8Array[] = [s.owner];
    if (s.pending_owner.length > 0) imp.push(s.pending_owner);
    if (also.length > 0 && !Arrays.equal(also, s.owner) && !Arrays.equal(also, s.pending_owner)) imp.push(also);
    System.event("polls.settings_event", Protobuf.encode(s, polls.settings.encode), imp);
  }

  _upgradeInfo(at: u64): polls.upgrade_info {
    const u = new polls.upgrade_info();
    u.announced_at = at;
    u.allowed_from = at == 0 ? 0 : at + UPGRADE_NOTICE_MS;
    u.allowed_until = at == 0 ? 0 : at + UPGRADE_NOTICE_MS + UPGRADE_WINDOW_MS;
    return u;
  }

  _setUpgrade(at: u64, impacted: Uint8Array[]): polls.upgrade_info {
    const v = new polls.uint64();
    v.value = at;
    this.upgrade.put(v);
    const u = this._upgradeInfo(at);
    System.event("polls.upgrade_event", Protobuf.encode(u, polls.upgrade_info.encode), impacted);
    return u;
  }

  // Moves one wallet's vote on one question from `was` to (choice, weight), keeping the totals right.
  _apply(it: polls.item, voter: Uint8Array, was: polls.choice, choice: u32, weight: u64): polls.choice {
    if (choice == NONE) weight = 0;
    if (was.value == UP) { System.require(it.up >= was.weight, "totals out of step"); it.up -= was.weight; }
    else if (was.value == DOWN) { System.require(it.down >= was.weight, "totals out of step"); it.down -= was.weight; }
    if (choice == UP) { System.require(it.up + weight >= it.up, "total too large"); it.up += weight; }
    else if (choice == DOWN) { System.require(it.down + weight >= it.down, "total too large"); it.down += weight; }
    if (was.value == NONE && choice != NONE) { it.voters += 1; it.locked = true; }
    else if (was.value != NONE && choice == NONE) { System.require(it.voters > 0, "totals out of step"); it.voters -= 1; }
    this.items.put(idKey(it.id), it);
    const key = voteKey(it.id, voter);
    const now = new polls.choice();
    now.value = choice;
    now.weight = weight;
    if (choice == NONE) this.votes.remove(key);
    else this.votes.put(key, now);
    const e = new polls.vote_event();
    e.item = it.id;
    e.voter = voter;
    e.choice = choice;
    e.weight = weight;
    System.event("polls.vote_event", Protobuf.encode(e, polls.vote_event.encode), [voter]);
    return now;
  }

  // ---------- reads ----------

  get_settings(): polls.settings {
    return this.settings.get()!;
  }

  get_item(args: polls.id_args): polls.item {
    return this._get(args.id);
  }

  get_items(args: polls.list_args): polls.items {
    const s = this.settings.get()!;
    const out = new polls.items();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = s.item_count;
    if (count == 0) return out;
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.items.length) < limit) {
      out.items.push(this.items.get(idKey(id))!);
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_vote(args: polls.voter_args): polls.choice {
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    return this.votes.get(voteKey(args.item, args.voter))!;
  }

  get_upgrade(): polls.upgrade_info {
    return this._upgradeInfo(this.upgrade.get()!.value);
  }

  // ---------- set up ----------

  initialize(args: polls.initialize_args): polls.empty_object {
    this._enter();
    const s = this.settings.get()!;
    System.require(s.owner.length == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the poll address's own signature (the deploy transaction)");
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isAddress(args.owner) && !Arrays.equal(args.owner, this.contractId), "owner must be another Koinos address, not the poll itself");
    const n = new polls.settings();
    n.name = args.name;
    n.owner = args.owner;
    n.template = TEMPLATE;
    this.settings.put(n);
    this._exit();
    this._settingsEvent(n, new Uint8Array(0));
    return new polls.empty_object();
  }

  // ---------- owner: questions ----------

  open_item(args: polls.open_args): polls.item {
    this._enter();
    const s = this._requireOwner();
    System.require(plainText(args.question, 1, 120), "question: 1 to 120 plain characters");
    System.require(plainText(args.link, 0, 200), "link: at most 200 plain characters");
    if (args.link.length > 0) System.require(args.link.startsWith("https://"), "link must start with https://");
    this._checkRule(args.mode, args.token);
    const it = new polls.item();
    it.id = s.item_count + 1;
    it.question = args.question;
    it.link = args.link;
    it.mode = args.mode;
    it.token = args.token;
    const now = this._now();
    it.opened_at = now > 0 ? now : 1;
    s.item_count = it.id;
    this.settings.put(s);
    this.items.put(idKey(it.id), it);
    this._exit();
    this._itemEvent(it, s.owner);
    return it;
  }

  set_rule(args: polls.rule_args): polls.item {
    this._enter();
    const s = this._requireOwner();
    const it = this._get(args.item);
    System.require(!it.locked, "people already voted on this question: its rule can't change (open a new question)");
    this._checkRule(args.mode, args.token);
    it.mode = args.mode;
    it.token = args.token;
    this.items.put(idKey(it.id), it);
    this._exit();
    this._itemEvent(it, s.owner);
    return it;
  }

  // ---------- voting ----------

  vote(args: polls.vote_args): polls.choice {
    this._enter();
    this._ready();
    const it = this._get(args.item);
    System.require(isAddress(args.voter) && !Arrays.equal(args.voter, this.contractId), "voter must be a Koinos address");
    System.require(args.choice <= DOWN, "choice must be 0 (take back), 1 (thumbs up) or 2 (thumbs down)");
    this._requireAuthority(args.voter, "voter");
    let weight: u64 = 0;
    if (args.choice != NONE) {
      if (it.mode == TOKEN_BALANCE) {
        // the token is asked under the lock, so a token that calls back in gets "busy"
        weight = this._balanceOf(it.token, args.voter);
        System.require(weight > 0, "this question counts a token: hold some of it to vote");
      } else weight = 1;
    }
    const was = this.votes.get(voteKey(it.id, args.voter))!;
    System.require(!(was.value == NONE && args.choice == NONE), "you have no vote on this question to take back");
    const r = this._apply(it, args.voter, was, args.choice, weight);
    this._exit();
    return r;
  }

  recount(args: polls.voter_args): polls.choice {
    this._enter();
    this._ready();
    const it = this._get(args.item);
    System.require(isAddress(args.voter), "voter must be a Koinos address");
    System.require(it.mode == TOKEN_BALANCE, "only token-weighted questions are recounted");
    const was = this.votes.get(voteKey(it.id, args.voter))!;
    System.require(was.value != NONE, "this wallet has no vote on this question");
    const weight = this._balanceOf(it.token, args.voter);
    const r = this._apply(it, args.voter, was, weight == 0 ? NONE : was.value, weight);
    this._exit();
    return r;
  }

  // ---------- owner role ----------

  propose_owner(args: polls.address): polls.settings {
    this._enter();
    const s = this._requireOwner();
    const prev = s.pending_owner;
    if (args.value.length > 0) {
      System.require(isAddress(args.value) && !Arrays.equal(args.value, this.contractId), "owner must be another Koinos address, not the poll itself");
      s.pending_owner = args.value;
    } else s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    this._exit();
    this._settingsEvent(s, prev);
    return s;
  }

  // The offered wallet takes the owner role. Any announced upgrade is cancelled, so the old owner's
  // announcement can't be used under the new owner.
  accept_owner(): polls.settings {
    this._enter();
    const s = this._ready();
    System.require(s.pending_owner.length > 0, "no owner offer");
    this._requireAuthority(s.pending_owner, "offered owner");
    const old = s.owner;
    s.owner = s.pending_owner;
    s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    const hadUpgrade = this.upgrade.get()!.value != 0;
    this._exit();
    this._settingsEvent(s, old);
    if (hadUpgrade) this._setUpgrade(0, [this.contractId, old, s.owner]);
    return s;
  }

  // ---------- upgrades: two keys ----------

  announce_upgrade(): polls.upgrade_info {
    this._enter();
    const s = this._requireOwner();
    const now = this._now();
    this._exit();
    return this._setUpgrade(now > 0 ? now : 1, [this.contractId, s.owner]);
  }

  cancel_upgrade(): polls.upgrade_info {
    this._enter();
    const s = this._requireOwner();
    this._exit();
    return this._setUpgrade(0, [this.contractId, s.owner]);
  }

  // Uploaded with all three authorizes_* switches on. Nobody can call contracts or send transactions as the poll
  // (it holds nothing). New code only inside an announced window, in a transaction PAID BY THE OWNER WALLET and
  // signed by the poll address's own key; one announcement allows one upload.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    // only the chain itself asks; a direct call to authorize can't use up the owner's announcement
    if (System.getCaller().caller_privilege != chain.privilege.kernel_mode) return new authority.authorize_result(false);
    if (args.type == authority.authorization_type.contract_upload) {
      const a = this.upgrade.get()!.value;
      const now = this._now();
      // never in the announcing transaction or its notice period (AB-034)
      if (a == 0 || now < a + UPGRADE_NOTICE_MS || now > a + UPGRADE_NOTICE_MS + UPGRADE_WINDOW_MS) return new authority.authorize_result(false);
      const s = this.settings.get()!;
      if (s.owner.length == 0) return new authority.authorize_result(false);
      const payer = System.getTransactionField("header.payer");
      if (!payer || !Arrays.equal(payer.bytes_value, s.owner)) return new authority.authorize_result(false);
      if (!this._signedByContractKey()) return new authority.authorize_result(false);
      this._setUpgrade(0, [this.contractId, s.owner]);
      return new authority.authorize_result(true);
    }
    return new authority.authorize_result(false);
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
}
