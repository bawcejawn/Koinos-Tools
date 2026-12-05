// Koinos Tools airdrop claims (template "koinos-tools-airdrop-claims/1"). MIT licensed.
//
// One shared contract where anyone can set up an airdrop that people claim themselves:
//  1. create: in ONE transaction, the creator sends the tokens to this contract and calls create with the
//     same total. The contract checks it really holds that many more tokens than all other airdrops of that
//     token need, so it works for any KCS-4 token and never trusts a number it was told.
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
// Nobody, including whoever uploaded this contract, can take tokens out another way:
//  - The contract is uploaded with all three "authorizes" options on, and authorize() below says no to
//    every new upload (the code can never change), to every transaction paid as this contract, and to every
//    call made as this contract unless this contract's own code made it (claim, cancel and burn_expired).
//  - create refuses to start while that is not the case (get_info.code_locked).
// Amounts are in the token's smallest unit (like satoshi for KOIN).
// Tokens sent to this contract WITHOUT create (by mistake) are owed to nobody: the next create of that
// token counts them, so whoever calls create can use them. Always send and create in one transaction.

import { System, Storage, Protobuf, Arrays, authority } from "@koinos/sdk-as";
import { claims } from "./proto";

export const TEMPLATE = "koinos-tools-airdrop-claims/1";
export const MAX_PER_CALL: u32 = 100;
export const MAX_RECIPIENTS: u32 = 100000;
export const MAX_TITLE: i32 = 60;
export const MIN_EXPIRY_MS: u64 = 86400000; // 1 day
export const MAX_EXPIRY_MS: u64 = 315576000000; // 10 years
export const MAX_LIST: u32 = 50;
export const MAX_SCAN: u32 = 50; // entries (measured: a node's read limit fits about 80) one get_claims call looks at (drafts included), so junk can't make reads fail

const FILLING: u32 = 0;
const OPEN: u32 = 1;
const CANCELLED: u32 = 2;

const STATE_SPACE_ID = 0; // next id
const CAMPAIGNS_SPACE_ID = 1; // id (8 bytes, big end first) -> campaign
const CLAIMS_SPACE_ID = 2; // address (25 bytes) + id (8 bytes) -> claim_entry
const LOCKED_SPACE_ID = 3; // token address -> tokens this contract owes for that token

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

function expired(c: claims.campaign): bool {
  return c.expires != 0 && now() >= c.expires;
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

function transferOut(token: Uint8Array, from: Uint8Array, to: Uint8Array, value: u64): void {
  const a = new claims.transfer_args();
  a.from = from;
  a.to = to;
  a.value = value;
  mustSucceed(System.call(token, TRANSFER, Protobuf.encode(a, claims.transfer_args.encode)), "transfer");
}

function burnOwn(token: Uint8Array, from: Uint8Array, value: u64): void {
  const a = new claims.burn_args();
  a.from = from;
  a.value = value;
  mustSucceed(System.call(token, BURN, Protobuf.encode(a, claims.burn_args.encode)), "burn (this token may have no burn: its unclaimed tokens stay locked here forever)");
}

export class AirdropClaims {
  contractId: Uint8Array = System.getContractId();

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

  create(args: claims.create_args): claims.uint64 {
    System.require(this.codeLocked(), "this claims contract was not uploaded with its code locked, so it cannot be used");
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

    // The tokens must already be here, on top of what every other airdrop of this token is owed.
    // (balance_of first: a token's own code runs in it, so what is owed is read afterwards.)
    const held = balanceOf(args.token, this.contractId);
    const owed = this.owe(args.token);
    System.require(held >= owed && held - owed >= args.total,
      "this contract has not received the tokens: send exactly the total to it in the same transaction, just before create (a token that takes a fee on transfers can't be used)");
    System.require(owed <= u64.MAX_VALUE - args.total, "total too large");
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
    this.save(c);
    System.event("airdrop_claims.created", Protobuf.encode(c, claims.campaign.encode), [args.creator]);

    const r = new claims.uint64();
    r.value = c.id;
    return r;
  }

  add_recipients(args: claims.add_recipients_args): claims.empty_object {
    const c = this.mustGet(args.id);
    System.require(c.status == FILLING, "this airdrop is already open or cancelled: its list can't change");
    this.requireCreator(c.creator, "only the creator can add addresses");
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
    const ev = new claims.recipients_event();
    ev.id = c.id;
    ev.recipients = args.recipients;
    System.event("airdrop_claims.recipients_added", Protobuf.encode(ev, claims.recipients_event.encode), impacted);
    return new claims.empty_object();
  }

  open(args: claims.id_args): claims.empty_object {
    const c = this.mustGet(args.id);
    System.require(c.status == FILLING, "this airdrop is already open or cancelled");
    this.requireCreator(c.creator, "only the creator can open it");
    System.require(c.recipients > 0 && c.assigned == c.total, "give every token to someone first: the list must add up to the total");
    System.require(c.expires == 0 || c.expires >= now() + MIN_EXPIRY_MS, "its end date is less than 1 day away: people need time to claim");
    c.status = OPEN;
    c.opened = now();
    this.save(c);
    System.event("airdrop_claims.opened", Protobuf.encode(c, claims.campaign.encode), [c.creator]);
    return new claims.empty_object();
  }

  cancel(args: claims.id_args): claims.empty_object {
    const c = this.mustGet(args.id);
    System.require(c.status == FILLING, "only an airdrop that has not opened yet can be cancelled");
    this.requireCreator(c.creator, "only the creator can cancel it");
    c.status = CANCELLED;
    this.save(c);
    this.release(c.token, c.total);
    // State first, then the token call.
    transferOut(c.token, this.contractId, c.creator, c.total);
    System.event("airdrop_claims.cancelled", Protobuf.encode(c, claims.campaign.encode), [c.creator]);
    return new claims.empty_object();
  }

  // ---- everyone ----

  claim(args: claims.claim_args): claims.empty_object {
    System.require(isAddress(args.address), "address must be an address");
    const c = this.mustGet(args.id);
    System.require(c.status == OPEN, "this airdrop is not open for claims");
    System.require(!expired(c), "this airdrop has ended: its unclaimed tokens are locked forever");
    const k = claimKey(args.address, args.id);
    const e = this.entries.get(k);
    System.require(e != null, "this address has nothing to claim in this airdrop");
    System.require(!e!.claimed, "already claimed");
    e!.claimed = true;
    this.entries.put(k, e!);
    c.claimed += e!.amount;
    c.claims += 1;
    this.save(c);
    this.release(c.token, e!.amount);
    transferOut(c.token, this.contractId, args.address, e!.amount);
    const ev = new claims.claimed_event();
    ev.id = c.id;
    ev.address = args.address;
    ev.amount = e!.amount;
    ev.token = c.token;
    System.event("airdrop_claims.claimed", Protobuf.encode(ev, claims.claimed_event.encode), [args.address]);
    return new claims.empty_object();
  }

  burn_expired(args: claims.id_args): claims.empty_object {
    const c = this.mustGet(args.id);
    System.require(c.status == OPEN, "only an open airdrop can end");
    System.require(expired(c), "this airdrop has not ended yet");
    System.require(c.claimed <= c.total && c.burned <= c.total - c.claimed, "the airdrop's books do not add up");
    const left = c.total - c.claimed - c.burned;
    System.require(left > 0, "nothing is left to burn");
    c.burned += left;
    this.save(c);
    this.release(c.token, left);
    burnOwn(c.token, this.contractId, left);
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
    return r;
  }
}
