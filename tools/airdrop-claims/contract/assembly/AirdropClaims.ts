// Koinos Tools airdrop claims (template "koinos-tools-airdrop-claims/6"). MIT licensed.
//
// One shared contract where anyone can set up an airdrop that people claim themselves:
//  1. create: the contract itself pulls the total from the creator (a KCS-4 transfer from the creator, who signs
//     the transaction; the page adds an approve first for tokens that have one) and checks its balance went up by
//     exactly the total. Only what arrives in create counts, so KOIN or tokens that were already here (the upload's
//     spare KOIN, or a mis-send) can never be booked as someone's airdrop (audit AB-012).
//  2. add_recipients: the creator lists addresses and amounts (up to 100 per call), before it opens.
//  3. open: once every token is given to someone, the creator opens it. Nothing can change after that:
//     no more names, no cancel, no taking tokens back.
//     (Before it opens, cancel sends every token back to the creator.)
//  4. claim: anyone can call claim for an address; the tokens only ever go to that address. So a person
//     claims (and pays the Mana) for themselves, or anyone may pay to deliver it for them.
//  5. Expiry, chosen at create: never (0), or an end time. After the end time claims stop for good and the
//     unclaimed tokens can never leave this contract again, except by burn_expired, which anyone can call
//     to destroy them with the token's own burn (the supply goes down). Tokens without a burn stay locked here.
//
//
// First-come airdrops (build 2): no list. Anyone may claim once, for their own wallet, until the claims run out.
//  - mode 1, shrinking: the creator sets the total, the first claim's amount and the number of claims. The first
//    claim gets first_amount, each claim after gets about the same step less (never more than the one before),
//    and the last gets the least. The amounts add up to the total exactly (see shrinkingAmount).
//  - mode 2, a share: each claim gets rate_ppm millionths of what is left (10 = 0.001%), so it shrinks too and
//    never runs out by itself; max_claims (0 = no limit) or the end date stops it.
//  - Anti-bot rules (they slow bots down; nothing on chain can tell one person from many wallets): one claim per
//    wallet per airdrop; the wallet itself must sign, call directly (no contract can claim for it) and pay the
//    transaction, so one transaction claims for one wallet only; nobody can claim in the transaction that opens
//    it (the creator could still claim with other wallets right after it, like any fast bot); optionally only wallets that hold at
//    least min_holding of eligible_token may claim (read at claim time: holders could pass the token on between
//    transactions). The page sends create + open in one transaction; the contract only needs open before claims.
//  - min_amount in claim: refuse if someone claimed first and this claim would now get less.
//  - Once no claim is left (all max_claims made, or a share would be 0), what is left can be burned like after an
//    end date. It never goes back to the creator.
//
// Nobody, including whoever uploaded this contract, can take tokens out another way:
//  - The contract is uploaded with all three "authorizes" options on, and authorize() below says no to every
//    transaction paid as this contract and to every call made as this contract unless this contract's own code
//    made it (claim, cancel and burn_expired). New code only by the shared upgrade rule (Upgrade.ts, Carl
//    2026-12-16): the upgrade wallet set at set up announces the new code's sha256 on chain, and only that code,
//    only after a 2-day notice, can be uploaded. Set up with no upgrade wallet, the code is sealed for good.
//  - create refuses to start while that is not the case (get_info.code_locked).
// Amounts are in the token's smallest unit (like satoshi for KOIN).
// Tokens sent to this contract WITHOUT create (by mistake) are owed to nobody and stay here for good: create
// counts only what it pulls itself. Every payout and burn checks this contract's balance went down by exactly the
// amount, so a token that takes a fee or a tax from the sender can't make one airdrop pay out of another's
// tokens (audit AB-013): such a token is refused at the first payout, and its own airdrop stays in place.

import { System, Storage, Protobuf, Arrays, authority } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { claims } from "./proto";
import { Upgrade } from "./Upgrade";

export const TEMPLATE = "koinos-tools-airdrop-claims/6";
export const MAX_PER_CALL: u32 = 100;
export const MAX_RECIPIENTS: u32 = 100000;
export const MAX_TITLE: i32 = 60;
export const MIN_EXPIRY_MS: u64 = 86400000; // 1 day
export const MAX_EXPIRY_MS: u64 = 315576000000; // 10 years
export const MAX_LIST: u32 = 50;
export const MAX_SCAN: u32 = 50; // entries (measured: a node's read limit fits about 80) one get_claims call looks at (drafts included), so junk can't make reads fail
export const MAX_CLAIMS: u32 = 100000; // claims in a first-come airdrop (mode 1: exactly this many at most)
export const MAX_RATE_PPM: u32 = 100000; // mode 2: at most 10% of what is left per claim
const PPM: u64 = 1000000;

const LIST: u32 = 0;
const SHRINKING: u32 = 1;
const SHARE: u32 = 2;

const FILLING: u32 = 0;
const OPEN: u32 = 1;
const CANCELLED: u32 = 2;

const STATE_SPACE_ID = 0; // next id
const CAMPAIGNS_SPACE_ID = 1; // id (8 bytes, big end first) -> campaign
const CLAIMS_SPACE_ID = 2; // address (25 bytes) + id (8 bytes) -> claim_entry
const LOCKED_SPACE_ID = 3; // token address -> tokens this contract owes for that token
const SETUP_SPACE_ID = 4; // the set-up proof (AB-125)
const LOCK_SPACE_ID = 5; // the transaction inside an action right now (one action at a time: see txId)

// KCS-4 entry points (sha256 of the name, first 4 bytes).
const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;
const BURN: u32 = 0x859facc5;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = <u8>((id >> (<u64>(56 - 8 * i))) & 0xff);
  return k;
}

function keyId(k: Uint8Array, offset: i32): u64 {
  let id: u64 = 0;
  for (let i = 0; i < 8; i++) id = (id << 8) | <u64>k[offset + i];
  return id;
}

function claimKey(address: Uint8Array, id: u64): Uint8Array {
  const k = new Uint8Array(33);
  k.set(address, 0);
  k.set(idKey(id), 25);
  return k;
}

function validTitle(t: string): bool {
  if (t.length > MAX_TITLE) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function now(): u64 {
  return System.getHeadInfo().head_block_time;
}

// This transaction's id (the same for every operation in it).
// Build 6 (audit 2026-12-21): every action that changes something takes a busy lock that holds this id, so no
// action can run inside another one in the same transaction (a smart wallet's authorize() runs while its
// authority is checked). Koinos KEEPS a called contract's storage writes when it ends in a failure its caller
// ignores (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain flag could stick forever: a lock left by an
// earlier transaction never blocks. Every exit after the lock is taken is a System.revert (System.require is one).
function txId(): Uint8Array {
  const v = System.getTransactionField("id");
  System.require(v != null && v!.bytes_value.length > 0, "could not read this transaction's id");
  return v!.bytes_value;
}

function expired(c: claims.campaign): bool {
  return c.expires != 0 && now() >= c.expires;
}

// sum of floor((a*i + b) / m) for i = 0 .. n-1, in a few steps however big n is (the classic "floor sum").
// Every number here stays far below 2^128 for this contract's limits (n <= 100,000, amounts < 2^64).
function floorSum(n: u128, m: u128, a: u128, b: u128): u128 {
  let ans = u128.Zero;
  const one = u128.One;
  const two = u128.fromU64(2);
  while (true) {
    if (a >= m) {
      ans = ans + ((n - one) * n / two) * (a / m);
      a = a % m;
    }
    if (b >= m) {
      ans = ans + n * (b / m);
      b = b % m;
    }
    const yMax = a * n + b;
    if (yMax < m) break;
    n = yMax / m;
    b = yMax % m;
    const t = m;
    m = a;
    a = t;
  }
  return ans;
}

// Mode 1, claim k (0 = the first) of n, first claim a, adding up to total. The exact straight line has claim k get
// a - k*d, with d = P/Q, P = 2*(n*a - total), Q = n*(n-1). In whole units: claim k gets a - ceil(k*P/Q), which is
// never more than the claim before. That leaves R (0 <= R < n) units over; claims 1 .. R get 1 more each, so the
// total is exact and each claim still gets the same as or less than the one before, the first exactly a.
function shrinkingAmount(total: u64, a: u64, n: u32, k: u32): u64 {
  const N = u128.fromU64(<u64>n);
  const A = u128.fromU64(a);
  const T = u128.fromU64(total);
  const P = (N * A - T) * u128.fromU64(2);
  const Q = N * u128.fromU64(<u64>(n - 1));
  const given = N * A - floorSum(N, Q, P, Q - u128.One); // what the claims add up to before the extra units
  const R = T - given;
  const K = u128.fromU64(<u64>k);
  let base = A;
  if (k >= 1 && K <= R) base = base + u128.One;
  const less = (K * P + Q - u128.One) / Q;
  if (less >= base) return 0; // a first claim too big for this many claims: create refuses it (no wrap-around)
  return (base - less).toU64();
}

// What the next claim of a first-come airdrop gets (0 = no claim left).
function nextAmount(c: claims.campaign): u64 {
  if (c.mode == SHRINKING) {
    if (c.claims >= c.max_claims) return 0;
    return shrinkingAmount(c.total, c.first_amount, c.max_claims, c.claims);
  }
  if (c.mode == SHARE) {
    if (c.max_claims != 0 && c.claims >= c.max_claims) return 0;
    const left = c.total - c.claimed - c.burned;
    return u128.muldiv(u128.fromU64(left), u128.fromU64(<u64>c.rate_ppm), u128.fromU64(PPM)).toU64();
  }
  return 0;
}

// Claims can no longer be made: the end date passed, or a first-come airdrop has no claim left.
function finished(c: claims.campaign): bool {
  return expired(c) || (c.mode != LIST && nextAmount(c) == 0);
}

// --- small KCS-4 calls -------------------------------------------------------------------------------

// The tokens a token contract says an account holds. Fails if the token does not answer.
function balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
  const a = new claims.balance_of_args();
  a.owner = owner;
  const r = System.call(token, BALANCE_OF, Protobuf.encode(a, claims.balance_of_args.encode));
  System.require(r.code == 0 && r.res.object != null, "the token did not answer balance_of");
  const b = Protobuf.decode<claims.uint64>(r.res.object!, claims.uint64.decode);
  return b.value;
}

// A KCS-4 transfer or burn that must work. Older tokens answer {value: bool}; newer ones answer nothing.
function mustSucceed(r: System.callReturn, what: string): void {
  System.require(r.code == 0, "the token refused the " + what);
  if (r.res.object != null && r.res.object!.length > 0) {
    const ok = Protobuf.decode<claims.boole>(r.res.object!, claims.boole.decode);
    System.require(ok.value, "the token refused the " + what);
  }
}

function transfer(token: Uint8Array, from: Uint8Array, to: Uint8Array, value: u64): void {
  const a = new claims.transfer_args();
  a.from = from;
  a.to = to;
  a.value = value;
  mustSucceed(System.call(token, TRANSFER, Protobuf.encode(a, claims.transfer_args.encode)), "transfer");
}

// Tokens out of this contract: exactly `value` must leave it, so a token that takes more from the sender (a fee
// or a tax) can never pay one airdrop out of another airdrop's tokens (audit AB-013).
function transferOut(token: Uint8Array, self: Uint8Array, to: Uint8Array, value: u64): void {
  const before = balanceOf(token, self);
  transfer(token, self, to, value);
  const after = balanceOf(token, self);
  System.require(before >= after && before - after == value, "this token took more or less than the amount from the claims contract (a fee or tax on transfers?): it can't be used here");
}

// Tokens in: the contract pulls them from the creator and counts only what arrived (audit AB-012).
function transferIn(token: Uint8Array, self: Uint8Array, from: Uint8Array, value: u64): void {
  const before = balanceOf(token, self);
  transfer(token, from, self, value);
  const after = balanceOf(token, self);
  System.require(after >= before && after - before == value, "this token did not deliver the full total (a fee or tax on transfers?): it can't be used here");
}

function burnOwn(token: Uint8Array, from: Uint8Array, value: u64): void {
  const before = balanceOf(token, from);
  const a = new claims.burn_args();
  a.from = from;
  a.value = value;
  mustSucceed(System.call(token, BURN, Protobuf.encode(a, claims.burn_args.encode)), "burn (this token may have no burn: its unclaimed tokens stay locked here forever)");
  const after = balanceOf(token, from);
  System.require(before >= after && before - after == value, "this token burned more or less than asked: it can't be used here");
}

export class AirdropClaims {
  contractId: Uint8Array = System.getContractId();
  upgrade: Upgrade = new Upgrade(this.contractId);

  state: Storage.Obj<claims.uint64> = new Storage.Obj(
    this.contractId, STATE_SPACE_ID, claims.uint64.decode, claims.uint64.encode, () => new claims.uint64()
  );
  campaigns: Storage.Map<Uint8Array, claims.campaign> = new Storage.Map(
    this.contractId, CAMPAIGNS_SPACE_ID, claims.campaign.decode, claims.campaign.encode, null
  );
  entries: Storage.Map<Uint8Array, claims.claim_entry> = new Storage.Map(
    this.contractId, CLAIMS_SPACE_ID, claims.claim_entry.decode, claims.claim_entry.encode, null
  );
  locked: Storage.Map<Uint8Array, claims.uint64> = new Storage.Map(
    this.contractId, LOCKED_SPACE_ID, claims.uint64.decode, claims.uint64.encode, () => new claims.uint64()
  );
  setup: Storage.Obj<claims.setup_info> = new Storage.Obj(
    this.contractId, SETUP_SPACE_ID, claims.setup_info.decode, claims.setup_info.encode, () => new claims.setup_info()
  );
  lock: Storage.Obj<claims.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, claims.busy_lock.decode, claims.busy_lock.encode, () => new claims.busy_lock()
  );

  // Nothing changes before initialize proved the address started empty (AB-125).
  mustBeSetUp(): void {
    System.require(this.setup.get()!.setup_transaction.length > 0, "this claims contract was never set up: don't use it");
  }

  // Every action that changes something starts here, before any read or authority check.
  _enter(): void {
    this.mustBeSetUp();
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new claims.busy_lock();
    l.transaction = id;
    this.lock.put(l);
  }

  _exit(): void {
    this.lock.remove();
  }

  // Once, in the same transaction as the upload (the pages check that: AB-125). Refuses an address whose storage
  // holds anything, so a copy can never start with airdrops or claims planted by other code.
  initialize(args: claims.initialize_args): claims.empty_object {
    const empty = new Uint8Array(0);
    System.require(
      this.setup.get()!.setup_transaction.length == 0 && this.state.get()!.value == 0 &&
      this.campaigns.getNext(empty) == null && this.entries.getNext(empty) == null && this.locked.getNext(empty) == null &&
      this.lock.get()!.transaction.length == 0,
      "this address already holds data from other code: put the claims contract on a NEW, empty account"
    );
    System.require(this.codeLocked(), "upload the claims contract with all three 'authorizes' options on, so its key can never act for it");
    const n = new claims.setup_info();
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.setup.put(n);
    this.upgrade.init(args.upgrader);
    return new claims.empty_object();
  }

  codeLocked(): bool {
    const meta = System.getContractMetadata(this.contractId);
    return meta != null && meta!.authorizes_upload_contract && meta!.authorizes_call_contract && meta!.authorizes_transaction_application;
  }

  mustGet(id: u64): claims.campaign {
    const c = this.campaigns.get(idKey(id));
    System.require(c != null, "no airdrop with that number");
    return c!;
  }

  save(c: claims.campaign): void {
    this.campaigns.put(idKey(c.id), c);
  }

  owe(token: Uint8Array): u64 {
    return this.locked.get(token)!.value;
  }

  // What is owed for a token goes down by v (never below 0).
  release(token: Uint8Array, v: u64): void {
    const o = this.owe(token);
    System.require(o >= v, "the contract's books do not add up for this token");
    this.setOwe(token, o - v);
  }

  setOwe(token: Uint8Array, v: u64): void {
    const o = new claims.uint64();
    o.value = v;
    this.locked.put(token, o);
  }

  // ---- reads ----

  get_info(): claims.contract_info {
    const i = new claims.contract_info();
    i.template = TEMPLATE;
    i.code_locked = this.codeLocked();
    i.next_id = this.state.get()!.value + 1;
    i.max_recipients_per_call = MAX_PER_CALL;
    i.min_expiry_ms = MIN_EXPIRY_MS;
    i.max_expiry_ms = MAX_EXPIRY_MS;
    i.max_claims = MAX_CLAIMS;
    i.max_rate_ppm = MAX_RATE_PPM;
    const su = this.setup.get()!;
    i.setup_transaction = su.setup_transaction;
    i.setup_height = su.setup_height;
    return i;
  }

  get_campaign(args: claims.id_args): claims.campaign {
    return this.mustGet(args.id);
  }

  get_campaigns(args: claims.get_campaigns_args): claims.campaign_list {
    const out = new claims.campaign_list();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    let key = idKey(args.after_id);
    while (<u32>out.campaigns.length < limit) {
      const next = this.campaigns.getNext(key);
      if (next == null) break;
      out.campaigns.push(next.value);
      key = next.key!;
    }
    return out;
  }

  get_claim(args: claims.claim_args): claims.claim_info {
    System.require(isAddress(args.address), "address must be an address");
    const out = new claims.claim_info();
    out.campaign = this.mustGet(args.id);
    const e = this.entries.get(claimKey(args.address, args.id));
    if (e != null) {
      out.amount = e.amount;
      out.claimed = e.claimed;
    } else if (out.campaign!.mode != LIST && out.campaign!.status == OPEN && !finished(out.campaign!)) {
      out.amount = nextAmount(out.campaign!); // what this address would get if it claimed now
    }
    return out;
  }

  get_claims(args: claims.get_claims_args): claims.claim_list {
    System.require(isAddress(args.address), "address must be an address");
    const out = new claims.claim_list();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const maxScan = args.max_scan == 0 || args.max_scan > MAX_SCAN ? MAX_SCAN : args.max_scan;
    let key = claimKey(args.address, args.after_id);
    let scanned: u32 = 0;
    while (true) {
      if (<u32>out.claims.length >= limit || scanned >= maxScan) {
        out.next_after_id = keyId(key, 25); // more may follow: go on from here
        break;
      }
      const next = this.entries.getNext(key);
      if (next == null) break;
      const k = next.key!;
      if (k.length != 33 || !Arrays.equal(k.subarray(0, 25), args.address)) break;
      scanned += 1;
      const id = keyId(k, 25);
      const c = this.campaigns.get(idKey(id))!;
      key = k;
      if (c.status != OPEN) continue; // drafts and cancelled airdrops are not shown (they still count toward MAX_SCAN)
      const i = new claims.claim_info();
      i.campaign = c;
      i.amount = next.value.amount;
      i.claimed = next.value.claimed;
      out.claims.push(i);
    }
    return out;
  }

  // ---- the creator ----

  // The creator must have signed (or, for a smart wallet, authorized) this transaction AND be calling
  // directly: from the transaction itself, or as the creator's own contract. A plain wallet's signature
  // authorizes every contract inside the transaction it signs, so without the caller check another dApp
  // the creator signs for could add itself to a draft's list and open it.
  requireCreator(creator: Uint8Array, message: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, creator), "the creator must call the claims contract directly, not through another contract");
    System.require(System.checkAccountAuthority(creator), message);
  }

  // The rules of each mode, checked once at create; nothing about them can change afterwards.
  checkMode(args: claims.create_args): void {
    if (args.mode == LIST) {
      System.require(args.first_amount == 0 && args.max_claims == 0 && args.rate_ppm == 0 && args.eligible_token.length == 0 && args.min_holding == 0,
        "a list airdrop takes no first-come settings");
      return;
    }
    System.require(args.mode == SHRINKING || args.mode == SHARE, "unknown airdrop kind");
    if (args.eligible_token.length > 0) {
      System.require(!Arrays.equal(args.eligible_token, this.contractId), "the holders' token must be another contract");
      const m = System.getContractMetadata(args.eligible_token);
      System.require(m != null && m!.hash.length > 0, "the holders' token must be a token contract");
      System.require(args.min_holding > 0, "say how many of the holders' token a wallet must hold (more than 0)");
    } else {
      System.require(args.min_holding == 0, "a minimum holding needs a holders' token");
    }
    if (args.mode == SHRINKING) {
      System.require(args.rate_ppm == 0, "a shrinking airdrop takes no share");
      System.require(args.max_claims >= 2 && args.max_claims <= MAX_CLAIMS, "a shrinking airdrop needs 2 to 100,000 claims");
      System.require(args.first_amount > 0 && args.first_amount <= args.total, "the first claim must be more than 0 and at most the total");
      // Each claim gets less, so the first must be at least an equal share...
      const N = u128.fromU64(<u64>args.max_claims);
      System.require(N * u128.fromU64(args.first_amount) >= u128.fromU64(args.total),
        "the first claim is too small: with this many claims it must be at least the total divided by the number of claims");
      // ...and the last (the smallest) must still get something.
      System.require(shrinkingAmount(args.total, args.first_amount, args.max_claims, args.max_claims - 1) > 0,
        "the first claim is too big: the last claims would get nothing. Lower the first claim or the number of claims");
    } else {
      System.require(args.first_amount == 0, "a share airdrop takes no first amount");
      System.require(args.rate_ppm >= 1 && args.rate_ppm <= MAX_RATE_PPM, "the share must be 1 to 100,000 millionths (0.0001% to 10%) of what is left");
      System.require(args.max_claims <= MAX_CLAIMS, "a share airdrop can have at most 100,000 claims");
      System.require(u128.muldiv(u128.fromU64(args.total), u128.fromU64(<u64>args.rate_ppm), u128.fromU64(PPM)).toU64() > 0,
        "the first claim would get nothing: use a bigger total or share");
    }
  }

  create(args: claims.create_args): claims.uint64 {
    this._enter();
    System.require(this.codeLocked(), "this claims contract was not uploaded with its code locked, so it cannot be used");
    this.mustBeSetUp();
    System.require(isAddress(args.creator), "creator must be an address");
    this.requireCreator(args.creator, "the creator must sign this transaction");
    System.require(!Arrays.equal(args.token, this.contractId), "the token must be another contract");
    const meta = System.getContractMetadata(args.token);
    System.require(meta != null && meta!.hash.length > 0, "token must be a token contract");
    System.require(args.total > 0, "total must be more than 0");
    System.require(validTitle(args.title), "title: at most 60 plain letters, numbers, spaces or signs");
    System.require(args.expected_id == this.state.get()!.value + 1, "another airdrop took this number first: plan again (nothing was sent)");
    const t = now();
    if (args.expires != 0) {
      System.require(args.expires >= t + MIN_EXPIRY_MS, "the end date must be at least 1 day away");
      System.require(args.expires <= t + MAX_EXPIRY_MS, "the end date must be at most 10 years away");
    }
    this.checkMode(args);

    // Pull the total from the creator; only what arrives counts (audit AB-012). What is owed is read after the
    // token's code ran, so a token that calls back in can't make this airdrop count tokens twice.
    transferIn(args.token, this.contractId, args.creator, args.total);
    const owed = this.owe(args.token);
    System.require(owed <= u64.MAX_VALUE - args.total, "total too large");
    System.require(balanceOf(args.token, this.contractId) >= owed + args.total, "the contract's books do not add up for this token");
    this.setOwe(args.token, owed + args.total);

    const s = this.state.get()!;
    s.value += 1;
    this.state.put(s);

    const c = new claims.campaign();
    c.id = s.value;
    c.creator = args.creator;
    c.token = args.token;
    c.title = args.title;
    c.total = args.total;
    c.expires = args.expires;
    c.status = FILLING;
    c.created = t;
    c.mode = args.mode;
    c.first_amount = args.first_amount;
    c.max_claims = args.max_claims;
    c.rate_ppm = args.rate_ppm;
    c.eligible_token = args.eligible_token;
    c.min_holding = args.min_holding;
    this.save(c);
    this._exit();
    System.event("airdrop_claims.created", Protobuf.encode(c, claims.campaign.encode), [args.creator]);

    const r = new claims.uint64();
    r.value = c.id;
    return r;
  }

  add_recipients(args: claims.add_recipients_args): claims.empty_object {
    this._enter();
    this.requireCreator(this.mustGet(args.id).creator, "only the creator can add addresses");
    // read after the authority check: nothing the check ran can leave this call with an old copy
    const c = this.mustGet(args.id);
    System.require(c.mode == LIST, "a first-come airdrop has no list");
    System.require(c.status == FILLING, "this airdrop is already open or cancelled: its list can't change");
    const n = <u32>args.recipients.length;
    System.require(n > 0 && n <= MAX_PER_CALL, "add 1 to 100 addresses at a time");
    System.require(c.recipients + n <= MAX_RECIPIENTS, "an airdrop can have at most 100,000 addresses");
    const impacted: Uint8Array[] = [];
    for (let i = 0; i < args.recipients.length; i++) {
      const r = args.recipients[i];
      System.require(isAddress(r.address), "every address must be a Koinos address");
      System.require(!Arrays.equal(r.address, this.contractId), "this contract can't be in the list");
      System.require(r.amount > 0, "every amount must be more than 0");
      System.require(r.amount <= c.total - c.assigned, "the list adds up to more than the airdrop's total");
      const k = claimKey(r.address, c.id);
      System.require(!this.entries.has(k), "an address is in the list twice");
      const e = new claims.claim_entry();
      e.amount = r.amount;
      this.entries.put(k, e);
      c.assigned += r.amount;
      impacted.push(r.address);
    }
    c.recipients += n;
    this.save(c);
    this._exit();
    const ev = new claims.recipients_event();
    ev.id = c.id;
    ev.recipients = args.recipients;
    System.event("airdrop_claims.recipients_added", Protobuf.encode(ev, claims.recipients_event.encode), impacted);
    return new claims.empty_object();
  }

  open(args: claims.id_args): claims.empty_object {
    this._enter();
    this.requireCreator(this.mustGet(args.id).creator, "only the creator can open it");
    const c = this.mustGet(args.id);
    System.require(c.status == FILLING, "this airdrop is already open or cancelled");
    System.require(c.mode != LIST || (c.recipients > 0 && c.assigned == c.total), "give every token to someone first: the list must add up to the total");
    System.require(c.expires == 0 || c.expires >= now() + MIN_EXPIRY_MS, "its end date is less than 1 day away: people need time to claim");
    c.status = OPEN;
    c.opened = now();
    c.opened_tx = txId();
    this.save(c);
    this._exit();
    System.event("airdrop_claims.opened", Protobuf.encode(c, claims.campaign.encode), [c.creator]);
    return new claims.empty_object();
  }

  cancel(args: claims.id_args): claims.empty_object {
    this._enter();
    this.requireCreator(this.mustGet(args.id).creator, "only the creator can cancel it");
    const c = this.mustGet(args.id);
    System.require(c.status == FILLING, "only an airdrop that has not opened yet can be cancelled");
    c.status = CANCELLED;
    this.save(c);
    this.release(c.token, c.total);
    // State first, then the token call.
    transferOut(c.token, this.contractId, c.creator, c.total);
    this._exit();
    System.event("airdrop_claims.cancelled", Protobuf.encode(c, claims.campaign.encode), [c.creator]);
    return new claims.empty_object();
  }

  // ---- everyone ----

  claim(args: claims.claim_args): claims.empty_object {
    this._enter();
    System.require(isAddress(args.address), "address must be an address");
    const c = this.mustGet(args.id);
    System.require(c.status == OPEN, "this airdrop is not open for claims");
    System.require(!expired(c), "this airdrop has ended: its unclaimed tokens are locked forever");
    const k = claimKey(args.address, args.id);
    let amount: u64 = 0;
    if (c.mode == LIST) {
      const e = this.entries.get(k);
      System.require(e != null, "this address has nothing to claim in this airdrop");
      System.require(!e!.claimed, "already claimed");
      amount = e!.amount;
    } else {
      // First come: the wallet itself, directly, once.
      const caller = System.getCaller().caller;
      System.require(caller.length == 0, "claim a first-come airdrop directly from your wallet, not through another contract");
      System.require(System.checkAccountAuthority(args.address), "only the wallet itself can claim a first-come airdrop: it must sign");
      const payer = System.getTransactionField("header.payer");
      System.require(payer != null && Arrays.equal(payer!.bytes_value, args.address), "the claiming wallet must pay for its own claim: one wallet per transaction");
      System.require(!Arrays.equal(txId(), c.opened_tx), "a first-come airdrop can't be claimed in the transaction that opens it");
      System.require(!this.entries.has(k), "this wallet already claimed this airdrop");
      amount = nextAmount(c);
      System.require(amount > 0, "no claims are left in this airdrop");
      System.require(amount >= args.min_amount, "someone claimed first, so this claim now gets less than you accepted: look again and try again");
      if (c.eligible_token.length > 0) {
        // The holders' token is called before anything is written (and a nested claim can't pass the direct-call rule).
        System.require(balanceOf(c.eligible_token, args.address) >= c.min_holding, "only wallets holding enough of the holders' token can claim this airdrop");
        const again = this.mustGet(args.id);
        System.require(again.claims == c.claims && again.claimed == c.claimed && again.burned == c.burned && !this.entries.has(k), "the airdrop changed while checking: try again");
      }
      c.recipients += 1;
    }
    const e = new claims.claim_entry();
    e.amount = amount;
    e.claimed = true;
    this.entries.put(k, e);
    System.require(amount <= c.total - c.claimed - c.burned, "the airdrop's books do not add up");
    c.claimed += amount;
    c.claims += 1;
    this.save(c);
    this.release(c.token, amount);
    transferOut(c.token, this.contractId, args.address, amount);
    this._exit();
    const ev = new claims.claimed_event();
    ev.id = c.id;
    ev.address = args.address;
    ev.amount = amount;
    ev.token = c.token;
    System.event("airdrop_claims.claimed", Protobuf.encode(ev, claims.claimed_event.encode), [args.address]);
    return new claims.empty_object();
  }

  burn_expired(args: claims.id_args): claims.empty_object {
    this._enter();
    const c = this.mustGet(args.id);
    System.require(c.status == OPEN, "only an open airdrop can end");
    System.require(finished(c), "this airdrop has not ended yet");
    System.require(c.claimed <= c.total && c.burned <= c.total - c.claimed, "the airdrop's books do not add up");
    const left = c.total - c.claimed - c.burned;
    System.require(left > 0, "nothing is left to burn");
    c.burned += left;
    this.save(c);
    this.release(c.token, left);
    burnOwn(c.token, this.contractId, left);
    this._exit();
    const ev = new claims.burned_event();
    ev.id = c.id;
    ev.amount = left;
    ev.token = c.token;
    System.event("airdrop_claims.burned", Protobuf.encode(ev, claims.burned_event.encode), [c.creator]);
    return new claims.empty_object();
  }

  // The chain asks this before anything is done as this contract's address.
  //  - New code: never. Transactions paid by or signed as this contract: never.
  //  - A call that spends as this contract (a token transfer or burn): only when this contract's own code
  //    is the caller, which happens only in cancel, claim and burn_expired above.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const r = new authority.authorize_result();
    r.value = false;
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      r.value = Arrays.equal(args.call!.caller, this.contractId);
    }
    // new code: only by the upgrade rule (announced, 2 days later, signed by the upgrade wallet)
    if (args.type == authority.authorization_type.contract_upload) r.value = this.upgrade.allowsUpload();
    return r;
  }
}
