// Koinos Tools egg hunt (template "koinos-tools-egg-hunt/2"). MIT licensed.
//
// One contract per owner: a "basket" of eggs. Each egg pays a token (KOIN, UP, any KCS-4 token) to every wallet that
// finds it, once per wallet. The owner keeps eggs full:
//  1. Send tokens to the basket's address with any wallet (a plain transfer). They wait there as "free" tokens.
//  2. fund: move free tokens into an egg (its budget). unfund moves them back to free; withdraw sends free tokens
//     back to the owner. Tokens an egg holds can only leave by a find, or by unfund then withdraw (owner only).
//  3. add_egg / set_egg: the reward rules, which the owner can change at any time (not the egg's token):
//     - mode 0, fixed: every find gets `amount`;
//     - mode 1, shrinking: the first find gets `amount`, each next one `step` less, never below `floor`;
//     - mode 2, a share: each find gets rate_ppm millionths of what the egg holds now (so it shrinks by itself), never
//       below `floor`;
//     plus max_finds (0 = no limit), an end time (0 = never), pause, a page where it hides, a clue, and an optional
//     magic word (only its sha256 is stored; the word becomes public on chain with the first find that uses it).
//  4. find: any wallet, once per egg, signing and paying the transaction itself, calling directly (no contract can
//     find for it), so one transaction finds for one wallet only. min_amount refuses a find whose reward dropped
//     (someone found it first, or the owner changed the reward). If the egg holds less than the reward, the find is
//     refused ("empty, waiting for a refill"): a find never pays part of a reward.
// Nothing on chain can tell one person from many wallets: the rules above (once per wallet, each wallet pays its own
// Mana, the owner's caps) only make farming slow and costly. Keep each egg's budget to what you are happy to give away.
//
// Books: owed[token] = every egg's budget added up. Every write checks who signed FIRST (a smart wallet's authorize may
// run other calls), reads state after that, writes state before calling a token, and after every token call checks
// the basket still holds at least what its eggs are owed. So a token that calls back in, or takes a fee, can never
// pay one egg out of another egg's tokens. Every transfer out must take exactly the amount from the basket: a token
// whose transfers take more (a tax on the sender) just fails, even when free tokens could cover it.
//
// Uploaded with all three authorizes_* switches on. authorize() says no to transactions as the basket, and yes to a
// call only when this contract's own code is the caller (its token transfers in find and withdraw). Nobody, the owner
// included, can move the basket's tokens any other way. New code: only by the shared upgrade rule (Upgrade.ts, Carl
// 2026-12-16): an upgrade wallet set at set up announces the new code's sha256 on chain, and only that code, after a
// 2-day notice, can be uploaded. Baskets other people make are set up with no upgrade wallet: sealed for good.
//
// The set-up signed by the contract key, the direct-call check and the owner hand-over follow the game kit and
// the community polls contract; the token calls follow the airdrop claims contract.

import { System, Storage, Protobuf, Arrays, Crypto, StringBytes, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { egghunt } from "./proto";
import { Upgrade } from "./Upgrade";

export const TEMPLATE = "koinos-tools-egg-hunt/2";

const FIXED: u32 = 0;
const SHRINKING: u32 = 1;
const SHARE: u32 = 2;
const MAX_RATE_PPM: u32 = 100000; // a share is at most 10% of what the egg holds
const PPM: u64 = 1000000;
const MAX_FINDS: u32 = 1000000;
const MAX_LIST: u32 = 50;
const MAX_TITLE: i32 = 40;
const MAX_CLUE: i32 = 120;
const MAX_PAGE: i32 = 80;
const MAX_CODE: i32 = 64;

const SETTINGS_SPACE_ID = 0;
const EGGS_SPACE_ID = 1;  // id (8 bytes, big end first) -> egg
const FINDS_SPACE_ID = 2; // id (8 bytes) + finder (25 bytes) -> what it got
const OWED_SPACE_ID = 3;  // token -> every egg's budget for that token added up

// KCS-4 entry points (the first 4 bytes of sha256 of the name)
const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function findKey(id: u64, finder: Uint8Array): Uint8Array {
  const k = new Uint8Array(33);
  k.set(idKey(id), 0);
  k.set(finder, 8);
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

// A site path like /mana-calculator/ (letters, digits, - _ . / ? = &), or empty.
function validPage(p: string): bool {
  if (p.length == 0) return true;
  if (p.length > MAX_PAGE || p.charCodeAt(0) != 47) return false;
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c == 45 || c == 95 || c == 46 || c == 47 || c == 63 || c == 61 || c == 38;
    if (!ok) return false;
  }
  return true;
}

function sha256(data: Uint8Array): Uint8Array {
  const h = System.hash(Crypto.multicodec.sha2_256, data);
  System.require(h != null, "could not hash the magic word");
  // The chain answers a multihash (0x12, 0x20, then the 32 bytes); keep the 32 bytes.
  let d = h!;
  if (h!.length == 34) {
    System.require(h![0] == 0x12 && h![1] == 0x20, "could not hash the magic word");
    d = h!.subarray(2);
  }
  System.require(d.length == 32, "could not hash the magic word");
  return d;
}

function now(): u64 {
  const t = System.getHeadInfo().head_block_time;
  System.require(t > 0, "no block time");
  return t;
}

function ended(e: egghunt.egg, t: u64): bool {
  return e.ends != 0 && t >= e.ends;
}

// A shrinking egg with no floor whose reward has stepped down to nothing: a refill would not help.
function ranOut(e: egghunt.egg): bool {
  if (e.mode != SHRINKING || e.floor != 0) return false;
  return u128.fromU64(e.step) * u128.fromU64(<u64>e.finds) >= u128.fromU64(e.amount);
}

// What the next find of an egg would pay now, or 0 (paused, ended, every find made, or the egg holds too little).
function nextReward(e: egghunt.egg, t: u64): u64 {
  if (e.paused || ended(e, t)) return 0;
  if (e.max_finds != 0 && e.finds >= e.max_finds) return 0;
  let r: u64 = 0;
  if (e.mode == FIXED) {
    r = e.amount;
  } else if (e.mode == SHRINKING) {
    const less = u128.fromU64(e.step) * u128.fromU64(<u64>e.finds);
    const a = u128.fromU64(e.amount);
    r = less < a ? (a - less).toU64() : 0;
    if (r < e.floor) r = e.floor;
  } else if (e.mode == SHARE) {
    r = u128.muldiv(u128.fromU64(e.budget), u128.fromU64(<u64>e.rate_ppm), u128.fromU64(PPM)).toU64();
    if (r < e.floor) r = e.floor;
  }
  if (r == 0 || r > e.budget) return 0;
  return r;
}

// ---------- small KCS-4 calls ----------

function balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
  const a = new egghunt.balance_of_args();
  a.owner = owner;
  const r = System.call(token, BALANCE_OF, Protobuf.encode(a, egghunt.balance_of_args.encode));
  System.require(r.code == 0 && r.res.object != null, "the token did not answer balance_of");
  return Protobuf.decode<egghunt.uint64>(r.res.object!, egghunt.uint64.decode).value;
}

// Older tokens answer {value: bool}; newer ones answer nothing.
function transfer(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
  const a = new egghunt.transfer_args();
  a.from = from;
  a.to = to;
  a.value = amount;
  const r = System.call(token, TRANSFER, Protobuf.encode(a, egghunt.transfer_args.encode));
  System.require(r.code == 0, "the token refused the transfer");
  if (r.res.object != null && r.res.object!.length > 0) {
    System.require(Protobuf.decode<egghunt.boole>(r.res.object!, egghunt.boole.decode).value, "the token refused the transfer");
  }
}

export class EggHunt {
  contractId: Uint8Array = System.getContractId();
  upgrade: Upgrade = new Upgrade(this.contractId);

  settings: Storage.Obj<egghunt.settings> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, egghunt.settings.decode, egghunt.settings.encode, () => new egghunt.settings()
  );
  eggs: Storage.Map<Uint8Array, egghunt.egg> = new Storage.Map(
    this.contractId, EGGS_SPACE_ID, egghunt.egg.decode, egghunt.egg.encode, null
  );
  finds: Storage.Map<Uint8Array, egghunt.uint64> = new Storage.Map(
    this.contractId, FINDS_SPACE_ID, egghunt.uint64.decode, egghunt.uint64.encode, null
  );
  owed: Storage.Map<Uint8Array, egghunt.uint64> = new Storage.Map(
    this.contractId, OWED_SPACE_ID, egghunt.uint64.decode, egghunt.uint64.encode, () => new egghunt.uint64()
  );

  // ---------- helpers ----------

  _sealed(): bool {
    const meta = System.getContractMetadata(this.contractId);
    return meta != null && meta!.authorizes_upload_contract && meta!.authorizes_call_contract && meta!.authorizes_transaction_application;
  }

  _ready(): egghunt.settings {
    const s = this.settings.get()!;
    System.require(s.owner.length > 0, "this basket is not set up yet");
    return s;
  }

  // The chain's authority check passes for ANY contract running inside a transaction the account signed, so a
  // contract the person called for something else could act for them here. Allow only a direct call (no calling
  // contract) or a call by the account itself (a smart wallet).
  _requireAuthority(account: Uint8Array, who: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "the " + who + " must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, account), "not signed by the " + who);
  }

  // Checks the owner signed, then reads the settings again (the owner's smart wallet may have changed them).
  _requireOwner(): egghunt.settings {
    this._requireAuthority(this._ready().owner, "owner");
    System.require(this._sealed(), "this basket's code is not sealed, so it cannot be used");
    return this._ready();
  }

  _mustGet(id: u64): egghunt.egg {
    const e = this.eggs.get(idKey(id));
    System.require(e != null, "no egg with that number");
    return e!;
  }

  _owed(token: Uint8Array): u64 {
    return this.owed.get(token)!.value;
  }

  _setOwed(token: Uint8Array, v: u64): void {
    const o = new egghunt.uint64();
    o.value = v;
    this.owed.put(token, o);
  }

  // After every token call: the basket must still hold at least what its eggs are owed.
  _checkBooks(token: Uint8Array): void {
    System.require(balanceOf(token, this.contractId) >= this._owed(token), "the basket's books do not add up for this token (a fee or tax on transfers?): nothing was changed");
  }

  _eggEvent(e: egghunt.egg, owner: Uint8Array): void {
    System.event("egghunt.egg_event", Protobuf.encode(e, egghunt.egg.encode), [owner]);
  }

  _settingsEvent(s: egghunt.settings, also: Uint8Array): void {
    const imp: Uint8Array[] = [s.owner];
    if (s.pending_owner.length > 0) imp.push(s.pending_owner);
    if (also.length > 0 && !Arrays.equal(also, s.owner) && !Arrays.equal(also, s.pending_owner)) imp.push(also);
    System.event("egghunt.settings_event", Protobuf.encode(s, egghunt.settings.encode), imp);
  }

  // The reward rules (shared by add_egg and set_egg). Writes them onto e.
  _applyRules(e: egghunt.egg, a: egghunt.egg_args, t: u64): void {
    System.require(plainText(a.title, 1, MAX_TITLE), "title: 1 to 40 plain letters, numbers, spaces or signs");
    System.require(plainText(a.clue, 0, MAX_CLUE), "clue: at most 120 plain letters, numbers, spaces or signs");
    System.require(validPage(a.page), "page: empty, or a site path like /mana-calculator/ (at most 80 characters)");
    System.require(a.code_hash.length == 0 || a.code_hash.length == 32, "magic word: give its sha256 (32 bytes), or nothing");
    System.require(a.max_finds <= MAX_FINDS, "at most 1,000,000 finds");
    System.require(a.max_finds == 0 || a.max_finds >= e.finds, "the most finds can't be lower than the finds already made");
    System.require(a.ends == 0 || a.ends > t, "the end time must be in the future (or 0 for never)");
    if (a.mode == FIXED) {
      System.require(a.amount > 0, "the reward must be more than 0");
      System.require(a.step == 0 && a.floor == 0 && a.rate_ppm == 0, "a fixed reward takes no step, floor or share");
    } else if (a.mode == SHRINKING) {
      System.require(a.amount > 0, "the first reward must be more than 0");
      System.require(a.step > 0, "a shrinking reward needs a step more than 0");
      System.require(a.floor <= a.amount, "the lowest reward can't be more than the first");
      System.require(a.rate_ppm == 0, "a shrinking reward takes no share");
    } else if (a.mode == SHARE) {
      System.require(a.rate_ppm >= 1 && a.rate_ppm <= MAX_RATE_PPM, "the share must be 1 to 100,000 millionths (up to 10%) of what the egg holds");
      System.require(a.amount == 0 && a.step == 0, "a share reward takes no fixed amount or step");
    } else {
      System.require(false, "unknown reward kind");
    }
    e.title = a.title;
    e.clue = a.clue;
    e.page = a.page;
    e.mode = a.mode;
    e.amount = a.amount;
    e.step = a.step;
    e.floor = a.floor;
    e.rate_ppm = a.rate_ppm;
    e.max_finds = a.max_finds;
    e.ends = a.ends;
    e.paused = a.paused;
    e.code_hash = a.code_hash;
  }

  _info(e: egghunt.egg, finder: Uint8Array, t: u64): egghunt.find_info {
    const out = new egghunt.find_info();
    out.egg = e;
    const got = this.finds.get(findKey(e.id, finder));
    if (got != null) {
      out.found = true;
      out.got = got.value;
    } else {
      out.next = nextReward(e, t);
    }
    return out;
  }

  // ---------- reads ----------

  get_settings(): egghunt.settings {
    const s = this.settings.get()!;
    s.sealed = this._sealed();
    return s;
  }

  get_egg(args: egghunt.id_args): egghunt.egg {
    return this._mustGet(args.id);
  }

  get_eggs(args: egghunt.get_eggs_args): egghunt.egg_list {
    const out = new egghunt.egg_list();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    let key = idKey(args.after_id);
    while (<u32>out.eggs.length < limit) {
      const next = this.eggs.getNext(key);
      if (next == null) break;
      out.eggs.push(next.value);
      key = next.key!;
    }
    return out;
  }

  get_find(args: egghunt.finder_args): egghunt.find_info {
    System.require(isAddress(args.finder), "finder must be a Koinos address");
    return this._info(this._mustGet(args.id), args.finder, now());
  }

  get_token(args: egghunt.token_args): egghunt.token_info {
    System.require(isAddress(args.token), "token must be a Koinos address");
    const out = new egghunt.token_info();
    out.token = args.token;
    out.balance = balanceOf(args.token, this.contractId);
    out.owed = this._owed(args.token);
    out.free = out.balance > out.owed ? out.balance - out.owed : 0;
    return out;
  }

  // ---------- set up ----------

  initialize(args: egghunt.initialize_args): egghunt.empty_object {
    const s = this.settings.get()!;
    System.require(s.owner.length == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the basket address's own signature (the deploy transaction)");
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isAddress(args.owner) && !Arrays.equal(args.owner, this.contractId), "owner must be another Koinos address, not the basket itself");
    const n = new egghunt.settings();
    n.name = args.name;
    n.owner = args.owner;
    n.template = TEMPLATE;
    this.settings.put(n);
    this.upgrade.init(args.upgrader);
    this._settingsEvent(n, new Uint8Array(0));
    return new egghunt.empty_object();
  }

  // ---------- the owner ----------

  add_egg(args: egghunt.egg_args): egghunt.egg {
    const s = this._requireOwner();
    System.require(args.id == 0, "a new egg gets its number from the basket: leave id at 0");
    System.require(isAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token must be a token contract");
    const meta = System.getContractMetadata(args.token);
    System.require(meta != null && meta!.hash.length > 0, "token must be a token contract");
    const t = now();
    const e = new egghunt.egg();
    this._applyRules(e, args, t);
    s.eggs += 1;
    e.id = s.eggs;
    e.token = args.token;
    e.created = t;
    this.settings.put(s);
    this.eggs.put(idKey(e.id), e);
    this._eggEvent(e, s.owner);
    return e;
  }

  set_egg(args: egghunt.egg_args): egghunt.egg {
    const s = this._requireOwner();
    const e = this._mustGet(args.id);
    System.require(args.token.length == 0 || Arrays.equal(args.token, e.token), "an egg's token can't change: make a new egg");
    this._applyRules(e, args, now());
    this.eggs.put(idKey(e.id), e);
    this._eggEvent(e, s.owner);
    return e;
  }

  fund(args: egghunt.amount_args): egghunt.egg {
    const s = this._requireOwner();
    const e = this._mustGet(args.id);
    System.require(args.amount > 0, "amount must be more than 0");
    const owed = this._owed(e.token);
    const balance = balanceOf(e.token, this.contractId);
    // The token's code ran: read the books again, so a token that calls back in can't make one send-in count twice.
    const owedNow = this._owed(e.token);
    const again = this._mustGet(args.id);
    System.require(owedNow == owed && again.budget == e.budget, "the basket changed while checking: try again");
    System.require(balance >= owed && args.amount <= balance - owed, "the basket doesn't have that many free tokens: send them to the basket's address first");
    System.require(e.budget <= u64.MAX_VALUE - args.amount, "amount too large");
    e.budget += args.amount;
    this._setOwed(e.token, owed + args.amount);
    this.eggs.put(idKey(e.id), e);
    this._fundsEvent(e, args.amount, true, s.owner);
    return e;
  }

  unfund(args: egghunt.amount_args): egghunt.egg {
    const s = this._requireOwner();
    const e = this._mustGet(args.id);
    System.require(args.amount > 0 && args.amount <= e.budget, "amount must be more than 0 and at most what the egg holds");
    const owed = this._owed(e.token);
    System.require(owed >= args.amount, "the basket's books do not add up for this token");
    e.budget -= args.amount;
    this._setOwed(e.token, owed - args.amount);
    this.eggs.put(idKey(e.id), e);
    this._fundsEvent(e, args.amount, false, s.owner);
    return e;
  }

  withdraw(args: egghunt.withdraw_args): egghunt.token_info {
    const s = this._requireOwner();
    System.require(isAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token must be a token contract");
    const meta = System.getContractMetadata(args.token);
    System.require(meta != null && meta!.hash.length > 0, "token must be a token contract");
    System.require(args.amount > 0, "amount must be more than 0");
    const owed = this._owed(args.token);
    const before = balanceOf(args.token, this.contractId);
    System.require(this._owed(args.token) == owed, "the basket changed while checking: try again");
    System.require(before >= owed && args.amount <= before - owed, "that is more than the basket's free tokens (tokens in eggs can't be withdrawn: unfund them first)");
    transfer(args.token, this.contractId, s.owner, args.amount);
    const after = balanceOf(args.token, this.contractId);
    System.require(after == before - args.amount, "the token took more or less than the amount from the basket (a fee or tax on transfers?): nothing was changed");
    this._checkBooks(args.token);
    const ev = new egghunt.withdraw_event();
    ev.token = args.token;
    ev.amount = args.amount;
    ev.to = s.owner;
    System.event("egghunt.withdraw_event", Protobuf.encode(ev, egghunt.withdraw_event.encode), [s.owner]);
    const out = new egghunt.token_info();
    out.token = args.token;
    out.balance = after;
    out.owed = this._owed(args.token);
    out.free = after > out.owed ? after - out.owed : 0;
    return out;
  }

  // ---------- everyone ----------

  find(args: egghunt.find_args): egghunt.find_info {
    System.require(isAddress(args.finder) && !Arrays.equal(args.finder, this.contractId), "finder must be a Koinos address");
    // The wallet itself, directly, paying for its own transaction: one transaction finds for one wallet.
    const caller = System.getCaller().caller;
    System.require(caller.length == 0, "find an egg directly from your wallet, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.finder), "only the finding wallet can find: it must sign");
    const payer = System.getTransactionField("header.payer");
    System.require(payer != null && Arrays.equal(payer!.bytes_value, args.finder), "the finding wallet must pay for its own find: one wallet per transaction");
    this._ready();
    const e = this._mustGet(args.id);
    const k = findKey(e.id, args.finder);
    System.require(!this.finds.has(k), "this wallet already found this egg");
    if (e.code_hash.length > 0) {
      System.require(args.code.length > 0 && args.code.length <= MAX_CODE, "this egg needs its magic word");
      System.require(Arrays.equal(sha256(StringBytes.stringToBytes(args.code)), e.code_hash), "that is not this egg's magic word");
    }
    const t = now();
    System.require(!e.paused, "this egg is paused");
    System.require(!ended(e, t), "this egg's hunt has ended");
    System.require(e.max_finds == 0 || e.finds < e.max_finds, "every find of this egg has been made");
    System.require(!ranOut(e), "this egg's rewards have run out (each find got less, down to nothing)");
    System.require(e.finds < u32.MAX_VALUE && e.paid <= u64.MAX_VALUE - e.budget, "this egg can take no more finds");
    const r = nextReward(e, t);
    System.require(r > 0, "this egg is empty for now: it is waiting for a refill");
    System.require(r >= args.min_amount, "the reward dropped (someone found it first, or it changed): look again and try again");
    const owed = this._owed(e.token);
    System.require(owed >= r, "the basket's books do not add up for this token");
    // State first, then the token call.
    const got = new egghunt.uint64();
    got.value = r;
    this.finds.put(k, got);
    e.finds += 1;
    e.budget -= r;
    e.paid += r;
    this.eggs.put(idKey(e.id), e);
    this._setOwed(e.token, owed - r);
    const before = balanceOf(e.token, this.contractId);
    transfer(e.token, this.contractId, args.finder, r);
    const after = balanceOf(e.token, this.contractId);
    System.require(before >= r && after == before - r, "the token took more or less than the reward from the basket (a fee or tax on transfers?): nothing was changed");
    this._checkBooks(e.token);
    const ev = new egghunt.found_event();
    ev.id = e.id;
    ev.finder = args.finder;
    ev.amount = r;
    ev.token = e.token;
    ev.finds = e.finds;
    System.event("egghunt.found_event", Protobuf.encode(ev, egghunt.found_event.encode), [args.finder]);
    return this._info(this._mustGet(e.id), args.finder, t);
  }

  // ---------- owner role ----------

  propose_owner(args: egghunt.address): egghunt.settings {
    const s = this._requireOwner();
    const prev = s.pending_owner;
    if (args.value.length > 0) {
      System.require(isAddress(args.value) && !Arrays.equal(args.value, this.contractId), "owner must be another Koinos address, not the basket itself");
      s.pending_owner = args.value;
    } else s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    this._settingsEvent(s, prev);
    return s;
  }

  accept_owner(): egghunt.settings {
    const offered = this._ready().pending_owner;
    System.require(offered.length > 0, "no owner offer");
    this._requireAuthority(offered, "offered owner");
    const s = this._ready();
    System.require(Arrays.equal(s.pending_owner, offered), "the owner offer changed: try again");
    const old = s.owner;
    s.owner = s.pending_owner;
    s.pending_owner = new Uint8Array(0);
    this.settings.put(s);
    this._settingsEvent(s, old);
    return s;
  }

  // ---------- sealed ----------

  // Uploaded with all three authorizes_* switches on, so the chain asks this contract before anything is done as the
  // basket. Transactions as the basket: never. New code: only by the upgrade rule. A call as the basket (a token
  // transfer out): only when this contract's own code is the caller, which happens only in find and withdraw above.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const r = new authority.authorize_result(false);
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      r.value = Arrays.equal(args.call!.caller, this.contractId);
    }
    if (args.type == authority.authorization_type.contract_upload) r.value = this.upgrade.allowsUpload();
    return r;
  }

  _fundsEvent(e: egghunt.egg, amount: u64, added: bool, owner: Uint8Array): void {
    const ev = new egghunt.funds_event();
    ev.id = e.id;
    ev.token = e.token;
    ev.amount = amount;
    ev.budget = e.budget;
    ev.added = added;
    System.event("egghunt.funds_event", Protobuf.encode(ev, egghunt.funds_event.encode), [owner]);
  }

  // true if the transaction carries a signature by this contract's own key (as in the game kit and community polls)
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
