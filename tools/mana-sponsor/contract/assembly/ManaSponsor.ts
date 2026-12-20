// Koinos Tools Mana sponsor (template "koinos-tools-mana-sponsor/5"), also called a Mana Station. MIT licensed.
// Built from Carl's Mana Station design (bawcejawn/mana-station), cut down to what a station needs.
//
// The station is a contract account that holds KOIN; its Mana comes from that KOIN and refills by itself. It pays
// the Mana for the transactions of SENDERS: wallets on its list, each with a daily amount of Mana (UTC days).
//  - The owner adds senders for free (set_sender), or
//  - anyone buys a plan for a sender (buy_plan): 1, 7 or 30 days of up to N Mana a day, paid in a token the owner
//    priced (vUSDT, vUSDC...). The sender must sign the purchase too ("this wallet agrees"). The payment goes
//    straight to the owner's wallet (or the treasury the owner set): the station never holds money.
//  - A big-upload ticket (buy_big_upload) pays for one large job: uploading or calling the payee's OWN contract,
//    up to the Mana bought, for 24 hours.
//
// A sponsored transaction names the station as `payer` and the sender as `payee` (the sender signs; its own nonce is
// used). Before paying, the chain asks this contract (authorize, type transaction_application). It says yes only when:
//  - the station is not paused, and the payee is a sender (plan running, or a free sender) or holds a ticket;
//  - every operation is a contract call (1 to 10), none to the station itself, only to the sender's listed contracts
//    if it has a list, and no call to a method named transfer, approve or burn unless the sender is allowed them (a
//    stolen key can still move value through other methods, like swaps: give free senders a contract list);
//  - the transaction's Mana limit is at most max_rc, and fits in what the sender has left today;
//  - free senders together stay under free_day_cap today, gifts together under gift_day_cap (paid plans have their
//    own Mana, sold up to sell_cap);
//  - the station keeps keep_mana, plus the Mana held for open tickets.
// Each transaction counts its FULL Mana limit (the chain does not tell a payer the real use beforehand), so apps
// should set the limit close to what they need. Counters are kept even if the transaction later fails, and a
// transaction the station refuses costs it nothing (the node turns it away).
//
// OPEN MODE (template /3, Carl 2026-12-18; off by default, so the list, plans, gifts and tickets work as before):
// the owner can also let ANY wallet with no running plan, free Mana or gift on the list be paid for, with no sign-up
// and no owner action per wallet (set_open). Open wallets get at most wallet_day Mana a day and wallet_week a week
// (weeks start Monday 00:00 UTC), all of them together at most pool_day a day and, with hour_pct, a share of that per
// UTC hour. They are paid for only on the owner's covered contracts (and methods), never for token transfers,
// approvals or burns, and only when the transaction is signed by the wallet it is counted against (so nobody signs
// for many wallets to get round the per-wallet limits). Every other rule above holds for them too.
//
// PLATFORM FEE (template /4, Carl 2026-12-20: "cut of each plan sale"): of every plan and big-upload ticket sold,
// FEE_BPS (10%) goes to Koinos Tools' fee address (FEE_TO, fixed in this code) and the rest to the owner's treasury,
// in the same purchase. The buyer pays the same quoted price; get_fee says the share and the address. The fee
// address only receives. No fee when the buyer or the treasury is the fee address itself. The fee transfer must
// succeed, so a payment token that caps or blocks what FEE_TO may hold can't be sold for (pick plain tokens).
// SET-UP FEE (Carl 2026-12-20: "Set-up fee + 10% cut"): initialize sends SETUP_FEE (50 KOIN) from the new station to
// FEE_TO, or the set up fails and nothing is kept. The KOIN contract must be the one the chain's name service calls
// "koin", so a station can't be set up against a pretend KOIN to skip the fee.
//
// PAIRED APPROVALS (template /5, Carl 2026-12-20: "staking and unstaking should be allowed to use free mana ... make
// sure our contract is rock solid"): the owner lists up to 8 pairs (set_pairs); off while the list is empty. The station
// then pays for ONE token approve in a transaction only when it is on a listed token, its owner is the payee (who
// signs), its spender is the listed contract, its value is more than 0, and the very next operation calls that
// contract's listed method with the same value in its listed top-level uint64 field (exactly once). The owner also lists
// that method's argument layout (each field's wire type): any other field, or a field sent with another wire type, is
// refused, so the station reads the amount exactly as the contract's own decoder does (no hiding a second amount in a
// field the contract reads as text). Varints must be in their shortest form. That next call is still checked like any
// other (covered, limits). Transfers and burns are never paid for.
//
// Uploaded with all three "authorizes" switches on; after set up the station address's key can do nothing, and the
// contract only lets itself move its own KOIN (in withdraw). New code: only by the shared upgrade rule (Upgrade.ts,
// Carl 2026-12-16): an upgrade wallet set at set up announces the new code's sha256 on chain, and only that code,
// after a 2-day notice, can be uploaded. Stations other people make are set up with no upgrade wallet: sealed for good.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value, protocol } from "@koinos/sdk-as";
import { sponsor } from "./proto";
import { Upgrade } from "./Upgrade";

export const TEMPLATE = "koinos-tools-mana-sponsor/5";
// Koinos Tools' share of every sale, in basis points (1,000 = 10%), and where it goes: Carl's fee address
// 199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB (its 25 address bytes; a test checks them against the base58 form).
const FEE_BPS: u32 = 1_000;
const SETUP_FEE: u64 = 50 * 100_000_000;          // 50 KOIN (8 decimals), paid once by initialize
const FEE_TO: u8[] = [0, 89, 97, 178, 109, 207, 128, 100, 147, 197, 31, 216, 9, 117, 14, 120, 7, 44, 86, 218, 247, 220, 216, 212, 42];
export const TERMS = "Prepaid, paid straight to the station owner. No refunds and no auto-renew: a plan ends on its end date unless renewed, at the price then. The station pays the sender's Mana up to the daily amount (UTC days); each transaction counts its full Mana limit. The station pays only while it has Mana: the owner keeps it funded. The owner may pause the station or remove a sender for abuse; that time is not refunded. Not redeemable for KOIN or cash.";

const MANA: u64 = 100_000_000;                  // 1 Mana in base units
const DAY: u64 = 86_400_000;
const HOUR: u64 = 3_600_000;
const MAX_TARGETS: i32 = 32;                     // open mode's covered contracts and methods
const MAX_WEEK: u64 = 7_000_000 * 100_000_000;   // open mode's weekly limit per wallet: 7 x the daily cap
const TICKET_MS: u64 = DAY;                      // a big-upload ticket lasts 24 hours
const MAX_AHEAD: u64 = 90 * DAY;                 // a plan can be paid up to 90 days ahead
const MAX_OPS: i32 = 10;
const MAX_CONTRACTS: i32 = 5;
const MAX_PAID: i32 = 100;                       // open plans at one time (keeps every loop short)
const MAX_TOKENS: i32 = 5;
const MAX_LABEL: i32 = 40;
const MAX_LIST: u32 = 50;
const MAX_GIFT_DAYS: u32 = 365;
const MAX_MANA_DAY: u64 = 1_000_000 * MANA;      // per sender, and per ticket
const MAX_RC_HARD: u64 = 1_000 * MANA;           // max_rc can never be set above this
const MAX_KEEP: u64 = 1_000_000_000 * MANA;      // keep_mana cap: no sum of Mana amounts can overflow
const MAX_UNIT: u64 = 1_000_000_000_000;         // price per 1,000 Mana: 10,000 whole tokens of 8 decimals
const TX_BUFFER: u32 = 64 * 1024;
const BIG_TX_BUFFER: u32 = 1024 * 1024;          // a ticket may upload a whole contract

const INFO_SPACE = 0;
const SENDERS_SPACE = 1;
const TICKETS_SPACE = 2;
const PRICES_SPACE = 3;
const COUNTERS_SPACE = 4;
const OPEN_SPACE = 5;
const OPEN_COUNTERS_SPACE = 6;
const OPEN_WALLETS_SPACE = 7;
const PAIRS_SPACE = 8;
const MAX_PAIRS: i32 = 8;
const MAX_FIELD: u32 = 32;                         // paired approvals: argument fields a listed method may have

// KCS-4 entry points.
const TRANSFER: u32 = 0x27f576ca;
const APPROVE: u32 = 0x74e21680;
const BURN: u32 = 0x859facc5;
const BALANCE_OF: u32 = 0x5c721497;

// The fee on a sale, rounded up (the owner's part is rounded down), so even a tiny price pays its share;
// no overflow for any u64 amount.
function feeOf(amount: u64): u64 {
  const keep = <u64>(10_000 - FEE_BPS);
  return amount - ((amount / 10_000) * keep + ((amount % 10_000) * keep) / 10_000);
}

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

// A Koinos address with a correct checksum: a typo can't hand the station (or its payments) to a dead address.
function isCheckedAddress(a: Uint8Array): bool {
  if (!isAddress(a)) return false;
  const h1 = System.hash(Crypto.multicodec.sha2_256, a.slice(0, 21))!;
  const h2 = System.hash(Crypto.multicodec.sha2_256, h1.slice(2))!;
  for (let k = 0; k < 4; k++) if (h2[2 + k] != a[21 + k]) return false;
  return true;
}

function hasAddress(list: Array<Uint8Array>, a: Uint8Array): bool {
  for (let i = 0; i < list.length; i++) if (Arrays.equal(list[i], a)) return true;
  return false;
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

// ---------- strict protobuf reading (paired approvals) ----------
// One top-level field: its number, wire type, varint value (wire type 0) or the bytes (wire type 2).
class Field {
  num: u64 = 0;
  wire: u64 = 0;
  value: u64 = 0;
  start: i32 = 0;
  end: i32 = 0;
}

class Varint {
  value: u64 = 0;
  next: i32 = -1; // -1: not a well-formed varint
}

function varintAt(b: Uint8Array, pos: i32): Varint {
  const v = new Varint();
  let result: u64 = 0;
  for (let n: i32 = 0; n < 10; n++) {
    if (pos >= b.length) return v;
    const byte = <u64>b[pos];
    pos++;
    if (n == 9 && byte > 1) return v; // more than 64 bits
    result |= (byte & 0x7f) << (<u64>(7 * n));
    if ((byte & 0x80) == 0) {
      if (n > 0 && byte == 0) return v; // not the shortest form (padding)
      v.value = result;
      v.next = pos;
      return v;
    }
  }
  return v;
}

// Every top-level field of a message, or null when the bytes are not a well-formed message (unknown wire types,
// field 0, cut short). Strict on purpose: the station only says yes to arguments it reads exactly.
function fieldsOf(b: Uint8Array): Array<Field> | null {
  const out = new Array<Field>();
  let pos: i32 = 0;
  while (pos < b.length) {
    const key = varintAt(b, pos);
    if (key.next < 0) return null;
    pos = key.next;
    const f = new Field();
    f.num = key.value >> 3;
    f.wire = key.value & 7;
    if (f.num == 0 || f.num > 536_870_911) return null;
    f.start = pos;
    if (f.wire == 0) {
      const v = varintAt(b, pos);
      if (v.next < 0) return null;
      f.value = v.value;
      pos = v.next;
    } else if (f.wire == 1) {
      if (b.length - pos < 8) return null;
      pos += 8;
    } else if (f.wire == 2) {
      const len = varintAt(b, pos);
      if (len.next < 0 || len.value > <u64>(b.length - len.next)) return null;
      f.start = len.next;
      pos = len.next + <i32>len.value;
    } else if (f.wire == 5) {
      if (b.length - pos < 4) return null;
      pos += 4;
    } else {
      return null;
    }
    f.end = pos;
    out.push(f);
  }
  return out;
}

// The one field with this number, or null when it is missing or there more than once.
function onlyField(fields: Array<Field>, num: u64): Field | null {
  let found: Field | null = null;
  for (let k = 0; k < fields.length; k++) {
    if (fields[k].num != num) continue;
    if (found != null) return null;
    found = fields[k];
  }
  return found;
}

function bytesOf(b: Uint8Array, f: Field): Uint8Array {
  return b.slice(f.start, f.end);
}

// A one-field message (field 1, varint) with its field number changed: what would_pay puts in a paired call.
function renumbered(one: Uint8Array, num: u32): Uint8Array {
  if (one.length == 0) return one; // value 0 is not written at all
  const key = new Array<u8>();
  let k: u64 = (<u64>num) << 3; // wire type 0
  while (k >= 0x80) { key.push(<u8>((k & 0x7f) | 0x80)); k >>= 7; }
  key.push(<u8>k);
  const out = new Uint8Array(key.length + one.length - 1);
  for (let j = 0; j < key.length; j++) out[j] = key[j];
  for (let j = 1; j < one.length; j++) out[key.length + j - 1] = one[j];
  return out;
}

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

// UTC week number, weeks starting Monday 00:00 UTC (day 0, 1 Jan 1970, was a Thursday).
function weekOf(day: u64): u64 {
  return (day + 3) / 7;
}

function wholeManaUp(m: u64): u64 {
  return m / MANA + (m % MANA == 0 ? 0 : 1);
}

// ceil(whole Mana x price per 1,000 / 1,000). No overflow: whole <= 1,000,000 and price <= MAX_UNIT.
function priceFor(manaUnits: u64, per1000: u64): u64 {
  const p = wholeManaUp(manaUnits) * per1000;
  return p / 1000 + (p % 1000 == 0 ? 0 : 1);
}

function tier(p: sponsor.price, days: u32): u64 {
  if (days == 1) return p.price_1d;
  if (days == 7) return p.price_7d;
  if (days == 30) return p.price_30d;
  return 0;
}

export class ManaSponsor {
  contractId: Uint8Array = System.getContractId();
  upgrade: Upgrade = new Upgrade(this.contractId);
  why: string = "";
  left: u64 = 0;
  leftWeek: u64 = 0;
  kind: string = "";

  info: Storage.Obj<sponsor.station_info> = new Storage.Obj(
    this.contractId, INFO_SPACE, sponsor.station_info.decode, sponsor.station_info.encode, () => new sponsor.station_info()
  );
  senders: Storage.Map<Uint8Array, sponsor.plan> = new Storage.Map(
    this.contractId, SENDERS_SPACE, sponsor.plan.decode, sponsor.plan.encode, null
  );
  tickets: Storage.Map<Uint8Array, sponsor.ticket> = new Storage.Map(
    this.contractId, TICKETS_SPACE, sponsor.ticket.decode, sponsor.ticket.encode, null
  );
  prices: Storage.Obj<sponsor.price_list> = new Storage.Obj(
    this.contractId, PRICES_SPACE, sponsor.price_list.decode, sponsor.price_list.encode, () => new sponsor.price_list()
  );
  counters: Storage.Obj<sponsor.counters> = new Storage.Obj(
    this.contractId, COUNTERS_SPACE, sponsor.counters.decode, sponsor.counters.encode, () => new sponsor.counters()
  );
  openRules: Storage.Obj<sponsor.open_rules> = new Storage.Obj(
    this.contractId, OPEN_SPACE, sponsor.open_rules.decode, sponsor.open_rules.encode, () => new sponsor.open_rules()
  );
  openCounters: Storage.Obj<sponsor.open_counters> = new Storage.Obj(
    this.contractId, OPEN_COUNTERS_SPACE, sponsor.open_counters.decode, sponsor.open_counters.encode, () => new sponsor.open_counters()
  );
  openWallets: Storage.Map<Uint8Array, sponsor.open_wallet> = new Storage.Map(
    this.contractId, OPEN_WALLETS_SPACE, sponsor.open_wallet.decode, sponsor.open_wallet.encode, null
  );
  pairs: Storage.Obj<sponsor.pair_rules> = new Storage.Obj(
    this.contractId, PAIRS_SPACE, sponsor.pair_rules.decode, sponsor.pair_rules.encode, () => new sponsor.pair_rules()
  );

  ready(): sponsor.station_info {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the station is not set up yet");
    return i;
  }

  now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  mana(): u64 {
    return System.getAccountRC(this.contractId);
  }

  treasury(i: sponsor.station_info): Uint8Array {
    return i.rules!.treasury.length > 0 ? i.rules!.treasury : i.owner;
  }

  // The owner, signing from its own wallet (never through another contract).
  requireOwner(i: sponsor.station_info): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, i.owner), "sign from the owner's own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, i.owner);
  }

  // A wallet that must agree to this call: it signed it, and the call was not made by another contract.
  requireSigner(who: Uint8Array): void {
    System.require(System.getCaller().caller.length == 0, "call the station directly, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, who);
  }

  priceOf(token: Uint8Array): sponsor.price | null {
    const list = this.prices.get()!.prices;
    for (let k = 0; k < list.length; k++) if (Arrays.equal(list[k].token, token)) return list[k];
    return null;
  }

  // Ends plans whose time is up: their Mana a day can be sold again. At most MAX_PAID records read.
  sweep(c: sponsor.counters, now: u64): void {
    const keep = new Array<Uint8Array>();
    for (let k = 0; k < c.paid_senders.length; k++) {
      const p = this.senders.get(c.paid_senders[k]);
      if (p != null && p.paid && p.until > now) { keep.push(c.paid_senders[k]); continue; }
      if (p != null && p.paid) c.sold = c.sold > p.mana_per_day ? c.sold - p.mana_per_day : 0;
    }
    c.paid_senders = keep;
  }

  // ---------- read ----------

  get_station_info(): sponsor.station_info {
    const i = this.info.get()!;
    const c = this.counters.get()!;
    i.sold = c.sold;
    i.big_open = c.big_open;
    i.free_day = c.free_day;
    i.free_used = c.free_used;
    i.gift_used = c.gift_used;
    i.paid_senders = c.paid_senders;
    return i;
  }

  get_prices(): sponsor.price_list {
    return this.prices.get()!;
  }

  get_sender(args: sponsor.address_arg): sponsor.plan {
    const p = this.senders.get(args.address);
    if (p == null) return new sponsor.plan();
    if (p.day != this.now() / DAY) { p.used_today = 0; p.gift_used_today = 0; }
    return p;
  }

  list_senders(args: sponsor.list_args): sponsor.plan_list {
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const out = new sponsor.plan_list();
    const day = this.now() / DAY;
    const start = args.start.length > 0 ? args.start : new Uint8Array(0);
    if (start.length > 0) {
      const first = this.senders.get(start);
      if (first != null) out.plans.push(first);
    }
    const room = i32(limit) - out.plans.length;
    const more = room > 0 ? this.senders.getManyValues(start, room) : new Array<sponsor.plan>();
    for (let k = 0; k < more.length; k++) out.plans.push(more[k]);
    for (let k = 0; k < out.plans.length; k++) if (out.plans[k].day != day) { out.plans[k].used_today = 0; out.plans[k].gift_used_today = 0; }
    return out;
  }

  get_ticket(args: sponsor.address_arg): sponsor.ticket {
    const t = this.tickets.get(args.address);
    return t == null ? new sponsor.ticket() : t;
  }

  would_pay(args: sponsor.check_args): sponsor.check_result {
    const i = this.ready();
    const op = new protocol.operation();
    const call = new protocol.call_contract_operation();
    call.contract_id = args.contract;
    call.entry_point = args.entry_point;
    op.call_contract = call;
    const ops: Array<protocol.operation> = [op];
    // A paired approval: the approve (owner = sender) and the call after it, carrying the amount as the pair says.
    if (args.entry_point == APPROVE && args.pair_contract.length > 0) {
      const a = new sponsor.approve_args();
      a.owner = args.sender;
      a.spender = args.pair_contract;
      a.value = args.amount;
      call.args = Protobuf.encode(a, sponsor.approve_args.encode);
      const next = new protocol.operation();
      const nc = new protocol.call_contract_operation();
      nc.contract_id = args.pair_contract;
      nc.entry_point = args.pair_entry_point;
      const rule = this.pairRule(args.contract, args.pair_contract, args.pair_entry_point);
      if (rule != null) {
        const v = new sponsor.uint64();
        v.value = args.amount;
        const one = Protobuf.encode(v, sponsor.uint64.encode); // field 1: renumber to the rule's field
        nc.args = renumbered(one, rule.amount_field);
      }
      next.call_contract = nc;
      ops.push(next);
    }
    const r = new sponsor.check_result();
    r.ok = this.decide(i, args.sender, args.rc, ops, false);
    r.reason = this.why;
    r.left_today = this.left;
    r.left_week = this.leftWeek;
    r.kind = this.kind;
    return r;
  }

  get_open(): sponsor.open_info {
    const o = new sponsor.open_info();
    o.rules = this.openRules.get()!;
    const c = this.openCounters.get()!;
    const now = this.now();
    if (c.day != now / DAY) { c.day = now / DAY; c.used_day = 0; }
    if (c.hour != now / HOUR) { c.hour = now / HOUR; c.used_hour = 0; }
    o.counters = c;
    return o;
  }

  get_open_wallet(args: sponsor.address_arg): sponsor.open_wallet {
    const w = this.openWallets.get(args.address);
    if (w == null) return new sponsor.open_wallet();
    const day = this.now() / DAY;
    if (w.day != day) { w.day = day; w.used_day = 0; }
    if (w.week != weekOf(day)) { w.week = weekOf(day); w.used_week = 0; }
    return w;
  }

  // ---------- the rules for paying ----------

  // Should the station pay for this transaction? Sets `why` to the reason when not. Records the use when `record`.
  decide(i: sponsor.station_info, payee: Uint8Array, rc: u64, ops: Array<protocol.operation>, record: bool): bool {
    this.why = "";
    this.left = 0;
    this.leftWeek = 0;
    this.kind = "";
    const r = i.rules!;
    if (i.paused) { this.why = "the station is paused"; return false; }
    if (!isAddress(payee) || Arrays.equal(payee, this.contractId)) { this.why = "name the sender as payee"; return false; }
    if (rc == 0) { this.why = "set a Mana limit"; return false; }
    if (ops.length < 1 || ops.length > MAX_OPS) { this.why = "1 to 10 operations"; return false; }
    const now = this.now();
    const mana = this.mana();
    const c = this.counters.get()!;

    // A big-upload ticket: only for the payee's own contract (upload it or call it).
    const t = this.tickets.get(payee);
    const p = this.senders.get(payee);
    let hasUpload = false, allOwn = true;
    for (let k = 0; k < ops.length; k++) {
      const o = ops[k];
      if (o.upload_contract != null) hasUpload = true;
      const target = o.upload_contract != null ? o.upload_contract!.contract_id : (o.call_contract != null ? o.call_contract!.contract_id : new Uint8Array(0));
      if (!Arrays.equal(target, payee)) allOwn = false;
    }
    const noPlan = p == null || this.limitOf(p, now) == 0;
    const ticketRuns = t != null && t.until > now;
    if (ticketRuns && (rc > r.max_rc || hasUpload || (allOwn && noPlan))) return this.ticketPays(t!, payee, rc, ops, mana, r, c, record);
    // A wallet with nothing running on the list is an open wallet while open mode is on.
    const o = noPlan ? this.openRules.get()! : null;
    const paid = o != null && o.on
      ? this.openPays(o, p, payee, rc, ops, now, mana, r, c, record)
      : this.senderPays(p, payee, rc, ops, now, mana, r, c, record);
    if (paid) return true;
    // A sender with a plan and a ticket: calls to its own contract the plan won't pay for go on the ticket.
    if (ticketRuns && allOwn) {
      const why = this.why;
      const kind = this.kind;
      if (this.ticketPays(t!, payee, rc, ops, mana, r, c, record)) return true;
      this.why = why;
      this.kind = kind;
    }
    return false;
  }

  ticketPays(t: sponsor.ticket, payee: Uint8Array, rc: u64, ops: Array<protocol.operation>, mana: u64, r: sponsor.rules, c: sponsor.counters, record: bool): bool {
    this.kind = "ticket";
    for (let k = 0; k < ops.length; k++) {
      const o = ops[k];
      if (o.set_system_call != null || o.set_system_contract != null) { this.why = "a ticket pays only for the payee's own contract"; return false; }
      const target = o.upload_contract != null ? o.upload_contract!.contract_id : (o.call_contract != null ? o.call_contract!.contract_id : new Uint8Array(0));
      if (!Arrays.equal(target, payee)) { this.why = "a ticket pays only for the payee's own contract"; return false; }
    }
    if (rc > t.remaining) { this.why = "over what is left on the ticket"; return false; }
    const others = c.big_open > t.remaining ? c.big_open - t.remaining : 0;
    if (mana < rc + r.keep_mana + others) { this.why = "the station is low on Mana"; return false; }
    this.left = t.remaining - rc;
    if (record) {
      t.remaining -= rc;
      c.big_open = c.big_open > rc ? c.big_open - rc : 0;
      if (t.remaining == 0) this.tickets.remove(payee); else this.tickets.put(payee, t);
      this.counters.put(c);
    }
    return true;
  }

  senderPays(p: sponsor.plan | null, payee: Uint8Array, rc: u64, ops: Array<protocol.operation>, now: u64, mana: u64, r: sponsor.rules, c: sponsor.counters, record: bool): bool {
    this.kind = "sender";
    if (p == null) { this.why = "this wallet is not a sender of this station"; return false; }
    const s = p!;
    const limit = this.limitOf(s, now);
    if (limit == 0) { this.why = "this sender's plan has ended"; return false; }
    if (rc > r.max_rc) { this.why = "the Mana limit is over the station's per-transaction limit"; return false; }
    let approves = 0;
    for (let k = 0; k < ops.length; k++) {
      const call = ops[k].call_contract;
      if (call == null) { this.why = "only contract calls are paid for"; return false; }
      if (Arrays.equal(call.contract_id, this.contractId)) { this.why = "calls to the station itself are not paid for"; return false; }
      if (!s.allow_transfers && (call.entry_point == TRANSFER || call.entry_point == APPROVE || call.entry_point == BURN)) {
        // One approve, paired with the call right after it (paired approvals); never a transfer or a burn.
        if (call.entry_point != APPROVE || approves > 0 || !this.pairedApprove(ops, k, payee)) {
          if (this.why.length == 0) this.why = "token transfers, approvals and burns are not paid for";
          return false;
        }
        approves++;
        continue; // the token is not one of the sender's contracts: the paired call after it is checked as usual
      }
      if (s.contracts.length > 0 && !hasAddress(s.contracts, call.contract_id)) { this.why = "this sender is paid for only on its listed contracts"; return false; }
    }
    const day = now / DAY;
    if (s.day != day) { s.day = day; s.used_today = 0; s.gift_used_today = 0; }
    if (c.free_day != day) { c.free_day = day; c.free_used = 0; c.gift_used = 0; }
    // Own Mana (the plan's, or free Mana for a free sender) is used first, then the gift. Each is counted apart, so a
    // plan that ends mid-day does not eat into the gift, and a free sender still gets its gift when the station's
    // free Mana for the day has run out.
    const base = s.until == 0 || now < s.until ? s.mana_per_day : 0;
    const gift = s.gift_until > now ? s.gift_per_day : 0;
    const giftUsed = s.gift_used_today < s.used_today ? s.gift_used_today : s.used_today;
    const baseUsed = s.used_today - giftUsed;
    let baseLeft = base > baseUsed ? base - baseUsed : 0;
    let freeShort = false;
    if (!s.paid) {
      const freeLeft = r.free_day_cap > c.free_used ? r.free_day_cap - c.free_used : 0;
      if (freeLeft < baseLeft) { baseLeft = freeLeft; freeShort = true; }
    }
    const giftLeft = gift > giftUsed ? gift - giftUsed : 0;
    const basePart = rc < baseLeft ? rc : baseLeft;
    const giftPart = rc - basePart;
    if (giftPart > giftLeft) {
      this.why = freeShort ? "the station's free Mana for today is used up" : "this sender's Mana for today is used up";
      return false;
    }
    if (giftPart > 0 && c.gift_used + giftPart > r.gift_day_cap) { this.why = "the station's gift Mana for today is used up"; return false; }
    if (mana < rc + r.keep_mana + c.big_open) { this.why = "the station is low on Mana"; return false; }
    this.left = baseLeft + giftLeft - rc;
    if (record) {
      s.used_today += rc;
      s.gift_used_today = giftUsed + giftPart;
      s.used_total += rc;
      s.tx_count += 1;
      this.senders.put(payee, s);
      if (!s.paid) c.free_used += basePart;
      c.gift_used += giftPart;
      if (!s.paid || giftPart > 0) this.counters.put(c);
    }
    return true;
  }

  // Open mode: any wallet, within the open limits, on the covered contracts only, signed by that wallet.
  // The payee's signature is checked in paysFor (would_pay has no transaction, so no signature to check).
  // p: the wallet's list record, if any (its plan, free Mana or gift has ended, or it is 0).
  openPays(o: sponsor.open_rules, p: sponsor.plan | null, payee: Uint8Array, rc: u64, ops: Array<protocol.operation>, now: u64, mana: u64, r: sponsor.rules, c: sponsor.counters, record: bool): bool {
    this.kind = "open";
    let w = this.openWallets.get(payee);
    if (w != null && w.blocked) { this.why = "the owner has stopped open play for this wallet"; return false; }
    // A wallet whose plan or gift ended today already had its Mana for today from the list: no second allowance.
    if (p != null && p.day == now / DAY && p.used_today > 0) { this.why = "this wallet used its Mana from the station's list today: open play starts tomorrow"; return false; }
    if (rc > r.max_rc) { this.why = "the Mana limit is over the station's per-transaction limit"; return false; }
    let approves = 0;
    for (let k = 0; k < ops.length; k++) {
      const call = ops[k].call_contract;
      if (call == null) { this.why = "only contract calls are paid for"; return false; }
      if (Arrays.equal(call.contract_id, this.contractId)) { this.why = "calls to the station itself are not paid for"; return false; }
      if (call.entry_point == TRANSFER || call.entry_point == APPROVE || call.entry_point == BURN) {
        // One approve, paired with the covered call right after it (paired approvals); never a transfer or a burn.
        if (call.entry_point != APPROVE || approves > 0 || !this.pairedApprove(ops, k, payee)) {
          if (this.why.length == 0) this.why = "token transfers, approvals and burns are not paid for";
          return false;
        }
        approves++;
        continue; // the paired call after it must itself be covered (checked on the next turn of this loop)
      }
      if (!this.covers(o, call.contract_id, call.entry_point)) { this.why = "open play is paid for only on this station's covered contracts"; return false; }
    }
    const day = now / DAY;
    const week = weekOf(day);
    const hour = now / HOUR;
    if (w == null) { w = new sponsor.open_wallet(); w.wallet = payee; w.first_at = now; }
    if (w.day != day) { w.day = day; w.used_day = 0; }
    if (w.week != week) { w.week = week; w.used_week = 0; }
    const oc = this.openCounters.get()!;
    if (oc.day != day) { oc.day = day; oc.used_day = 0; }
    if (oc.hour != hour) { oc.hour = hour; oc.used_hour = 0; }
    const dayLeft = o.wallet_day > w.used_day ? o.wallet_day - w.used_day : 0;
    if (rc > dayLeft) { this.why = "this wallet's Mana for today is used up"; return false; }
    let weekLeft = dayLeft;
    if (o.wallet_week > 0) {
      weekLeft = o.wallet_week > w.used_week ? o.wallet_week - w.used_week : 0;
      if (rc > weekLeft) { this.why = "this wallet's Mana for this week is used up"; return false; }
    }
    const poolLeft = o.pool_day > oc.used_day ? o.pool_day - oc.used_day : 0;
    if (rc > poolLeft) { this.why = "the station's open Mana for today is used up"; return false; }
    let shared = poolLeft;
    if (o.hour_pct > 0) {
      const hourCap = o.pool_day * u64(o.hour_pct) / 100;
      const hourLeft = hourCap > oc.used_hour ? hourCap - oc.used_hour : 0;
      if (rc > hourLeft) { this.why = "the station's open Mana for this hour is used up: try again next hour"; return false; }
      if (hourLeft < shared) shared = hourLeft;
    }
    if (mana < rc + r.keep_mana + c.big_open) { this.why = "the station is low on Mana"; return false; }
    const today = dayLeft < shared ? dayLeft : shared;
    this.left = today - rc;
    this.leftWeek = (o.wallet_week > 0 ? weekLeft : today) - rc;
    if (record) {
      w.used_day += rc;
      w.used_week += rc;
      w.used_total += rc;
      w.tx_count += 1;
      if (w.first_at == 0) w.first_at = now;
      this.openWallets.put(payee, w);
      oc.used_day += rc;
      oc.used_hour += rc;
      oc.used_total += rc;
      oc.tx_count += 1;
      this.openCounters.put(oc);
    }
    return true;
  }

  // A list record that used Mana today is about to be deleted: carry today's use to its open counters, so leaving the
  // list (or being removed) never gives a second allowance the same day.
  carryToOpen(p: sponsor.plan, wallet: Uint8Array): void {
    const now = this.now();
    const day = now / DAY;
    if (p.day != day || p.used_today == 0) return;
    let w = this.openWallets.get(wallet);
    if (w == null) { w = new sponsor.open_wallet(); w.wallet = wallet; }
    if (w.day != day) { w.day = day; w.used_day = 0; }
    if (w.week != weekOf(day)) { w.week = weekOf(day); w.used_week = 0; }
    w.used_day += p.used_today;
    w.used_week += p.used_today;
    this.openWallets.put(wallet, w);
  }

  pairRule(token: Uint8Array, spender: Uint8Array, entry: u32): sponsor.pair_rule | null {
    const list = this.pairs.get()!.rules;
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      if (Arrays.equal(p.token, token) && Arrays.equal(p.spender, spender) && p.entry_point == entry) return p;
    }
    return null;
  }

  // Is ops[k] (an approve) one the station may pay for? Sets `why` when not. See PAIRED APPROVALS at the top.
  pairedApprove(ops: Array<protocol.operation>, k: i32, payee: Uint8Array): bool {
    this.why = "";
    const fail = "an approval is paid for only right before its listed call, for the signer's own tokens and the same amount";
    if (k + 1 >= ops.length || ops[k + 1].call_contract == null) { this.why = fail; return false; }
    const ap = ops[k].call_contract!;
    const next = ops[k + 1].call_contract!;
    if (next.entry_point == TRANSFER || next.entry_point == APPROVE || next.entry_point == BURN) { this.why = fail; return false; }
    const rule = this.pairRule(ap.contract_id, next.contract_id, next.entry_point);
    if (rule == null) { this.why = "this approval is not on the station's list of paired approvals"; return false; }
    // The approve's own arguments, read strictly: owner, spender and value, each exactly once, nothing else.
    const af = fieldsOf(ap.args);
    if (af == null || af.length != 3) { this.why = fail; return false; }
    const owner = onlyField(af, 1);
    const spender = onlyField(af, 2);
    const value = onlyField(af, 3);
    if (owner == null || spender == null || value == null || owner.wire != 2 || spender.wire != 2 || value.wire != 0) { this.why = fail; return false; }
    if (!Arrays.equal(bytesOf(ap.args, owner), payee)) { this.why = fail; return false; }
    if (!Arrays.equal(bytesOf(ap.args, spender), rule.spender)) { this.why = fail; return false; }
    if (value.value == 0) { this.why = fail; return false; }
    // The call right after it carries the same amount in the listed field, exactly once, in well-formed arguments.
    // Every field must be one the owner listed, with its listed wire type (see PAIRED APPROVALS at the top).
    const nf = fieldsOf(next.args);
    if (nf == null) { this.why = fail; return false; }
    for (let j = 0; j < nf.length; j++) {
      const f = nf[j];
      if (f.num > <u64>rule.wires.length || <u64>rule.wires[<i32>f.num - 1] != f.wire) { this.why = fail; return false; }
    }
    const amount = onlyField(nf, <u64>rule.amount_field);
    if (amount == null || amount.wire != 0 || amount.value != value.value) { this.why = fail; return false; }
    return true;
  }

  covers(o: sponsor.open_rules, contract: Uint8Array, entry: u32): bool {
    for (let k = 0; k < o.targets.length; k++) {
      const t = o.targets[k];
      if (Arrays.equal(t.contract, contract) && (t.entry_point == 0 || t.entry_point == entry)) return true;
    }
    return false;
  }

  // What a sender may use today: its plan's (or free) Mana a day while it runs, plus a running gift.
  limitOf(p: sponsor.plan, now: u64): u64 {
    const base = p.until == 0 || now < p.until ? p.mana_per_day : 0;
    return base + (p.gift_until > now ? p.gift_per_day : 0);
  }

  paysFor(i: sponsor.station_info): bool {
    // Only the chain asks (never a contract calling authorize itself, which would count the same Mana again).
    if (System.getCaller().caller.length != 0) return false;
    const payer = System.getTransactionField("header.payer");
    if (payer == null || !Arrays.equal(payer.bytes_value, this.contractId)) return false;
    const pf = System.getTransactionField("header.payee");
    const payee = pf == null ? new Uint8Array(0) : pf.bytes_value;
    if (!isAddress(payee)) return false;
    const rc = System.getTransactionField("header.rc_limit")!.uint64_value;
    System.setSystemBufferSize(this.tickets.has(payee) ? BIG_TX_BUFFER : TX_BUFFER);
    // Every kind (sender, ticket, open): the wallet the transaction is counted against signed it, so nobody can use
    // up another wallet's Mana, plan or ticket with their own key.
    if (!isSignedBy(payee)) return false;
    return this.decide(i, payee, rc, txOps(), true);
  }

  // ---------- buying ----------

  // Why a plan can't be bought now ("" = it can), and its price and end. Shared by quote_plan and buy_plan.
  planCheck(i: sponsor.station_info, sender: Uint8Array, manaPerDay: u64, days: u32, token: Uint8Array, r: sponsor.quote_result): sponsor.plan | null {
    r.terms = TERMS;
    if (i.paused) { r.reason = "the station is paused"; return null; }
    if (!isAddress(sender) || Arrays.equal(sender, this.contractId)) { r.reason = "sender: a wallet address"; return null; }
    if (days != 1 && days != 7 && days != 30) { r.reason = "days must be 1, 7 or 30"; return null; }
    if (manaPerDay < MANA || manaPerDay > MAX_MANA_DAY) { r.reason = "Mana a day: 1 to 1,000,000"; return null; }
    if (manaPerDay < i.rules!.min_plan_mana) { r.reason = "below the smallest plan this station sells"; return null; }
    const p = this.priceOf(token);
    if (p == null || !p.active || tier(p, days) == 0) { r.reason = "this token or term is not on sale"; return null; }
    const price = priceFor(manaPerDay, tier(p, days));
    if (p.max_per_purchase != 0 && price > p.max_per_purchase) { r.reason = "over the most one purchase may cost: buy less"; return null; }
    const now = this.now();
    const c = this.counters.get()!;
    this.sweep(c, now);
    let plan = this.senders.get(sender);
    let start = now;
    if (plan != null && !plan.paid && plan.mana_per_day > 0 && (plan.until == 0 || plan.until > now)) { r.reason = "the owner manages this sender for free"; return null; }
    if (plan != null && plan.paid && plan.until > now) {
      if (plan.mana_per_day != manaPerDay) { r.reason = "to change the Mana a day, wait until the plan ends"; return null; }
      start = plan.until;
    } else {
      if (c.sold + manaPerDay > i.rules!.sell_cap) { r.reason = "sold out: not that much Mana a day is free to sell now"; return null; }
      if (c.paid_senders.length >= MAX_PAID) { r.reason = "sold out: too many open plans"; return null; }
    }
    const old = plan;
    if (old != null && !(old.paid && old.until > now)) plan = null;
    const until = start + u64(days) * DAY;
    if (until > now + MAX_AHEAD) { r.reason = "a plan can be paid at most 90 days ahead"; return null; }
    r.ok = true;
    r.price = price;
    r.until = until;
    if (plan == null) {
      plan = new sponsor.plan();
      plan.sender = sender;
      plan.mana_per_day = manaPerDay;
      plan.paid = true;
      plan.added_at = now;
      if (old != null) {
        plan.gift_per_day = old.gift_per_day; plan.gift_until = old.gift_until; plan.used_total = old.used_total; plan.tx_count = old.tx_count;
        plan.day = old.day; plan.used_today = old.used_today; plan.gift_used_today = old.gift_used_today;
      }
    }
    plan.until = until;
    return plan;
  }

  quote_plan(args: sponsor.quote_args): sponsor.quote_result {
    const i = this.ready();
    const r = new sponsor.quote_result();
    this.planCheck(i, args.sender, args.mana_per_day, args.days, args.token, r);
    return r;
  }

  // Pulls the price from the buyer to the treasury (Koinos Tools' share to its fee address, template /4). The buyer approves the station for exactly the price in the same
  // transaction (the helper adds that). Any failure stops the whole purchase.
  // The treasury's balance must rise by exactly the price: a token that answers "false" without reverting, or takes
  // a fee on transfers, is refused.
  pay(i: sponsor.station_info, token: Uint8Array, from: Uint8Array, amount: u64): void {
    if (amount == 0) return;
    const to = this.treasury(i);
    System.require(!Arrays.equal(to, from), "the station's treasury can't buy from itself: the owner adds wallets for free");
    const feeTo = this.feeTo();
    // Koinos Tools' share first, then the rest to the treasury; each must arrive in full.
    const fee: u64 = Arrays.equal(from, feeTo) || Arrays.equal(to, feeTo) ? 0 : feeOf(amount);
    if (fee > 0) this.send(token, from, feeTo, fee);
    this.send(token, from, to, amount - fee);
  }

  feeTo(): Uint8Array {
    const a = new Uint8Array(FEE_TO.length);
    for (let k = 0; k < FEE_TO.length; k++) a[k] = FEE_TO[k];
    return a;
  }

  get_fee(): sponsor.fee_info {
    const f = new sponsor.fee_info();
    f.fee_bps = FEE_BPS;
    f.fee_to = this.feeTo();
    f.setup_fee = SETUP_FEE;
    return f;
  }

  // Moves exactly amount of the token from a wallet (that approved the station) to another, or stops the purchase.
  send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    if (amount == 0) return;
    const before = this.balanceOf(token, to);
    const t = new sponsor.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, sponsor.transfer_args.encode));
    System.require(res.code == 0, "the payment did not go through: approve the station for the price first");
    const after = this.balanceOf(token, to);
    System.require(after > before && after - before == amount, "the payment did not arrive in full: this token can't be used");
  }

  balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const b = new sponsor.balance_of_args();
    b.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(b, sponsor.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read the payment token's balance");
    return Protobuf.decode<sponsor.uint64>(res.res.object!, sponsor.uint64.decode).value;
  }

  buy_plan(args: sponsor.buy_plan_args): sponsor.plan {
    const i = this.ready();
    System.require(isAddress(args.buyer), "buyer: a wallet address");
    this.requireSigner(args.buyer);
    // The sender agrees to be paid for (its own signature), unless it is the buyer.
    if (!Arrays.equal(args.sender, args.buyer)) this.requireSigner(args.sender);
    System.require(args.contracts.length <= MAX_CONTRACTS, "list at most 5 contracts");
    for (let k = 0; k < args.contracts.length; k++) {
      System.require(isAddress(args.contracts[k]) && !Arrays.equal(args.contracts[k], this.contractId), "contracts: contract addresses");
    }
    System.require(args.label.length <= MAX_LABEL, "label: at most 40 letters");
    const r = new sponsor.quote_result();
    const plan = this.planCheck(i, args.sender, args.mana_per_day, args.days, args.token, r);
    System.require(plan != null, r.reason);
    System.require(r.price <= args.max_price, "the price went up: check the new price and buy again");
    const p = plan!;
    p.buyer = args.buyer;
    p.token = args.token;
    p.paid_total += r.price;
    p.contracts = args.contracts;
    p.label = args.label;
    this.pay(i, args.token, args.buyer, r.price);
    const c = this.counters.get()!;
    this.sweep(c, this.now());
    if (!hasAddress(c.paid_senders, args.sender)) {
      c.paid_senders.push(args.sender);
      c.sold += p.mana_per_day;
    }
    this.counters.put(c);
    this.senders.put(args.sender, p);
    const e = new sponsor.plan_event();
    e.buyer = args.buyer;
    e.sender = args.sender;
    e.mana_per_day = p.mana_per_day;
    e.days = args.days;
    e.token = args.token;
    e.price = r.price;
    e.until = p.until;
    e.terms = TERMS;
    System.event("mana_sponsor.plan_bought", Protobuf.encode(e, sponsor.plan_event.encode), [args.buyer, args.sender]);
    return p;
  }

  bigCheck(i: sponsor.station_info, payee: Uint8Array, mana: u64, token: Uint8Array, r: sponsor.quote_result): bool {
    r.terms = TERMS;
    if (i.paused) { r.reason = "the station is paused"; return false; }
    if (!isAddress(payee) || Arrays.equal(payee, this.contractId)) { r.reason = "payee: the wallet or contract account that uploads"; return false; }
    const p = this.priceOf(token);
    if (p == null || !p.active || p.big_per_1000 == 0) { r.reason = "big uploads are not on sale for this token"; return false; }
    if (mana < p.big_min_mana || mana < MANA || mana > MAX_MANA_DAY) { r.reason = "below the smallest ticket, or too big"; return false; }
    const price = priceFor(mana, p.big_per_1000);
    if (p.max_per_purchase != 0 && price > p.max_per_purchase) { r.reason = "over the most one purchase may cost: buy less"; return false; }
    const now = this.now();
    const t = this.tickets.get(payee);
    if (t != null && t.until > now) { r.reason = "this payee already has a ticket running"; return false; }
    const c = this.counters.get()!;
    const freed = t != null ? t.remaining : 0;
    if (c.big_open - freed + mana > i.rules!.big_cap) { r.reason = "sold out: not that much big-upload Mana is free now"; return false; }
    if (this.mana() < c.big_open - freed + mana + i.rules!.keep_mana) { r.reason = "the station is low on Mana"; return false; }
    r.ok = true;
    r.price = price;
    r.until = now + TICKET_MS;
    return true;
  }

  quote_big_upload(args: sponsor.quote_big_args): sponsor.quote_result {
    const i = this.ready();
    const r = new sponsor.quote_result();
    this.bigCheck(i, args.payee, args.mana, args.token, r);
    return r;
  }

  buy_big_upload(args: sponsor.buy_big_args): sponsor.ticket {
    const i = this.ready();
    System.require(isAddress(args.buyer), "buyer: a wallet address");
    this.requireSigner(args.buyer);
    if (!Arrays.equal(args.payee, args.buyer)) this.requireSigner(args.payee);
    const r = new sponsor.quote_result();
    System.require(this.bigCheck(i, args.payee, args.mana, args.token, r), r.reason);
    System.require(r.price <= args.max_price, "the price went up: check the new price and buy again");
    this.pay(i, args.token, args.buyer, r.price);
    const c = this.counters.get()!;
    const old = this.tickets.get(args.payee);
    if (old != null) c.big_open = c.big_open > old.remaining ? c.big_open - old.remaining : 0;
    c.big_open += args.mana;
    this.counters.put(c);
    const t = new sponsor.ticket();
    t.payee = args.payee;
    t.buyer = args.buyer;
    t.mana = args.mana;
    t.remaining = args.mana;
    t.until = r.until;
    t.token = args.token;
    t.paid = r.price;
    this.tickets.put(args.payee, t);
    const e = new sponsor.ticket_event();
    e.buyer = args.buyer;
    e.payee = args.payee;
    e.mana = args.mana;
    e.token = args.token;
    e.price = r.price;
    e.until = r.until;
    System.event("mana_sponsor.ticket_bought", Protobuf.encode(e, sponsor.ticket_event.encode), [args.buyer, args.payee]);
    return t;
  }

  close_ticket(args: sponsor.address_arg): sponsor.empty_object {
    this.ready();
    const t = this.tickets.get(args.address);
    System.require(t != null, "no ticket for this address");
    System.require(t!.until <= this.now(), "the ticket is still running");
    const c = this.counters.get()!;
    c.big_open = c.big_open > t!.remaining ? c.big_open - t!.remaining : 0;
    this.counters.put(c);
    this.tickets.remove(args.address);
    return new sponsor.empty_object();
  }

  // ---------- owner ----------

  checkRules(r: sponsor.rules): void {
    System.require(r.max_rc > 0 && r.max_rc <= MAX_RC_HARD, "max_rc: more than 0, at most 1,000 Mana");
    System.require(r.free_day_cap <= MAX_MANA_DAY && r.sell_cap <= MAX_MANA_DAY && r.big_cap <= MAX_MANA_DAY, "daily caps: at most 1,000,000 Mana");
    System.require(r.treasury.length == 0 || (isCheckedAddress(r.treasury) && !Arrays.equal(r.treasury, this.contractId)), "treasury: a wallet address (checked, not the station), or empty for the owner");
    System.require(r.keep_mana <= MAX_KEEP, "Mana to keep: at most 1,000,000,000");
    System.require(r.min_plan_mana <= MAX_MANA_DAY && r.gift_day_cap <= MAX_MANA_DAY, "plan and gift amounts: at most 1,000,000 Mana");
  }

  set_sender(args: sponsor.set_sender_args): sponsor.plan {
    const i = this.ready();
    this.requireOwner(i);
    System.require(isAddress(args.sender) && !Arrays.equal(args.sender, this.contractId), "sender: a wallet address");
    System.require(args.mana_per_day > 0 && args.mana_per_day <= MAX_MANA_DAY, "Mana a day: more than 0, at most 1,000,000");
    System.require(args.until == 0 || args.until > this.now(), "end: a time in the future, or 0 for no end");
    System.require(args.contracts.length <= MAX_CONTRACTS, "list at most 5 contracts");
    for (let k = 0; k < args.contracts.length; k++) {
      System.require(isAddress(args.contracts[k]) && !Arrays.equal(args.contracts[k], this.contractId), "contracts: contract addresses");
    }
    System.require(args.label.length <= MAX_LABEL, "label: at most 40 letters");
    let p = this.senders.get(args.sender);
    System.require(p == null || !p.paid || p.until <= this.now(), "this sender has a paid plan running: remove it first");
    if (p != null && p.paid) {
      const c = this.counters.get()!;
      this.sweep(c, this.now());
      this.counters.put(c);
    }
    if (p == null || p.paid) {
      const old = p;
      p = new sponsor.plan();
      p.sender = args.sender;
      p.added_at = this.now();
      if (old != null) {
        p.gift_per_day = old.gift_per_day; p.gift_until = old.gift_until; p.used_total = old.used_total; p.tx_count = old.tx_count;
        p.day = old.day; p.used_today = old.used_today; p.gift_used_today = old.gift_used_today;
      }
    }
    p.buyer = i.owner;
    p.paid = false;
    p.mana_per_day = args.mana_per_day;
    p.until = args.until;
    p.allow_transfers = args.allow_transfers;
    p.contracts = args.contracts;
    p.label = args.label;
    this.senders.put(args.sender, p);
    const e = new sponsor.sender_event();
    e.sender = args.sender;
    e.mana_per_day = args.mana_per_day;
    e.until = args.until;
    e.by = i.owner;
    System.event("mana_sponsor.sender_set", Protobuf.encode(e, sponsor.sender_event.encode), [args.sender]);
    return p;
  }

  // Owner only: extra Mana a day for a wallet, free, for `days` days. The same amount again adds days to a running
  // gift; another amount starts a new gift from now; 0 days ends the gift. A wallet with no plan gets a record of its own
  // (gift only: it does not use the station's free Mana a day). Ending the gift of a gift-only record removes it.
  gift_mana(args: sponsor.gift_args): sponsor.plan {
    const i = this.ready();
    this.requireOwner(i);
    System.require(isAddress(args.sender) && !Arrays.equal(args.sender, this.contractId), "wallet: a wallet address");
    System.require(args.days <= MAX_GIFT_DAYS, "days: at most 365");
    System.require(args.days == 0 || (args.mana_per_day > 0 && args.mana_per_day <= MAX_MANA_DAY), "Mana a day: more than 0, at most 1,000,000");
    const now = this.now();
    let p = this.senders.get(args.sender);
    System.require(p != null || args.days > 0, "this wallet has no gift to end");
    if (p == null) {
      p = new sponsor.plan();
      p.sender = args.sender;
      p.buyer = i.owner;
      p.added_at = now;
    }
    if (args.days == 0) {
      p.gift_per_day = 0;
      p.gift_until = 0;
      if (!p.paid && p.mana_per_day == 0) {
        this.carryToOpen(p, args.sender);
        this.senders.remove(args.sender);
        const e = new sponsor.sender_event();
        e.sender = args.sender;
        e.by = i.owner;
        System.event("mana_sponsor.mana_gifted", Protobuf.encode(e, sponsor.sender_event.encode), [args.sender]);
        return p;
      }
    } else {
      const start = p.gift_until > now && p.gift_per_day == args.mana_per_day ? p.gift_until : now;
      const until = start + u64(args.days) * DAY;
      System.require(until <= now + MAX_GIFT_DAYS * DAY, "a gift can run at most 365 days ahead");
      p.gift_per_day = args.mana_per_day;
      p.gift_until = until;
    }
    this.senders.put(args.sender, p);
    const e = new sponsor.sender_event();
    e.sender = args.sender;
    e.mana_per_day = p.gift_per_day;
    e.until = p.gift_until;
    e.by = i.owner;
    System.event("mana_sponsor.mana_gifted", Protobuf.encode(e, sponsor.sender_event.encode), [args.sender]);
    return p;
  }

  remove_sender(args: sponsor.address_arg): sponsor.empty_object {
    const i = this.ready();
    const p = this.senders.get(args.address);
    System.require(p != null, "not a sender of this station");
    const caller = System.getCaller().caller;
    const bySender = caller.length == 0 && System.checkAuthority(authority.authorization_type.contract_call, args.address);
    if (!bySender) this.requireOwner(i);
    if (p!.paid) {
      const c = this.counters.get()!;
      const keep = new Array<Uint8Array>();
      for (let k = 0; k < c.paid_senders.length; k++) if (!Arrays.equal(c.paid_senders[k], args.address)) keep.push(c.paid_senders[k]);
      if (keep.length != c.paid_senders.length) c.sold = c.sold > p!.mana_per_day ? c.sold - p!.mana_per_day : 0;
      c.paid_senders = keep;
      this.counters.put(c);
    }
    this.carryToOpen(p!, args.address);
    this.senders.remove(args.address);
    const e = new sponsor.sender_event();
    e.sender = args.address;
    e.by = bySender ? args.address : i.owner;
    System.event("mana_sponsor.sender_removed", Protobuf.encode(e, sponsor.sender_event.encode), [args.address]);
    return new sponsor.empty_object();
  }

  set_rules(args: sponsor.rules): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    this.checkRules(args);
    i.rules = args;
    this.info.put(i);
    System.event("mana_sponsor.rules_set", Protobuf.encode(args, sponsor.rules.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  set_price(args: sponsor.price): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    System.require(isAddress(args.token) && !Arrays.equal(args.token, this.contractId), "token: the payment token's address");
    System.require(args.price_1d <= MAX_UNIT && args.price_7d <= MAX_UNIT && args.price_30d <= MAX_UNIT && args.big_per_1000 <= MAX_UNIT, "prices: at most 10,000 whole tokens per 1,000 Mana");
    System.require(args.big_min_mana <= MAX_MANA_DAY, "smallest ticket: at most 1,000,000 Mana");
    const list = this.prices.get()!;
    let found = false;
    for (let k = 0; k < list.prices.length; k++) {
      if (Arrays.equal(list.prices[k].token, args.token)) { list.prices[k] = args; found = true; }
    }
    if (!found) {
      System.require(list.prices.length < MAX_TOKENS, "at most 5 payment tokens");
      list.prices.push(args);
    }
    this.prices.put(list);
    System.event("mana_sponsor.price_set", Protobuf.encode(args, sponsor.price.encode), [args.token]);
    return new sponsor.empty_object();
  }

  // Owner only: open mode's switch, limits and covered contracts. Counters already used today and this week stay;
  // the new limits count from the next transaction.
  set_open(args: sponsor.open_rules): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    System.require(args.wallet_day <= MAX_MANA_DAY && args.pool_day <= MAX_MANA_DAY, "Mana a day: at most 1,000,000");
    System.require(args.wallet_week <= MAX_WEEK, "Mana a week: at most 7,000,000");
    System.require(args.hour_pct <= 100, "share of the day's Mana per hour: 0 to 100");
    System.require(args.targets.length <= MAX_TARGETS, "list at most 32 covered contracts and methods");
    for (let k = 0; k < args.targets.length; k++) {
      const t = args.targets[k];
      System.require(isAddress(t.contract) && !Arrays.equal(t.contract, this.contractId), "covered contracts: contract addresses, not the station");
      System.require(t.entry_point != TRANSFER && t.entry_point != APPROVE && t.entry_point != BURN, "token transfers, approvals and burns can't be covered");
      for (let j = 0; j < k; j++) {
        System.require(!(Arrays.equal(args.targets[j].contract, t.contract) && args.targets[j].entry_point == t.entry_point), "a covered contract and method is listed twice");
      }
    }
    if (args.on) {
      System.require(args.wallet_day > 0 && args.pool_day > 0, "open mode on: set Mana a day for each wallet and for all of them");
      System.require(args.targets.length > 0, "open mode on: list at least one covered contract");
    }
    this.openRules.put(args);
    System.event("mana_sponsor.open_set", Protobuf.encode(args, sponsor.open_rules.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  // Owner only: the paired approvals (see PAIRED APPROVALS at the top). An empty list turns them off.
  set_pairs(args: sponsor.pair_rules): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    System.require(args.rules.length <= MAX_PAIRS, "list at most 8 paired approvals");
    for (let k = 0; k < args.rules.length; k++) {
      const p = args.rules[k];
      System.require(isCheckedAddress(p.token) && isCheckedAddress(p.spender), "paired approvals: token and contract addresses (checked)");
      System.require(!Arrays.equal(p.token, p.spender), "paired approvals: the token and the contract it approves must differ");
      System.require(!Arrays.equal(p.token, this.contractId) && !Arrays.equal(p.spender, this.contractId), "paired approvals: never the station itself");
      System.require(p.entry_point != 0 && p.entry_point != TRANSFER && p.entry_point != APPROVE && p.entry_point != BURN, "paired approvals: the contract's method (not a transfer, approve or burn)");
      System.require(p.wires.length >= 1 && <u32>p.wires.length <= MAX_FIELD, "paired approvals: the method's argument layout, 1 to 32 fields");
      for (let j = 0; j < p.wires.length; j++) {
        const w = p.wires[j];
        System.require(w == 0 || w == 1 || w == 2 || w == 5, "paired approvals: each field's wire type is 0, 1, 2 or 5");
      }
      System.require(p.amount_field >= 1 && p.amount_field <= <u32>p.wires.length && p.wires[<i32>p.amount_field - 1] == 0, "paired approvals: the amount's field number, a uint64 field of the layout");
      for (let j = 0; j < k; j++) {
        const q = args.rules[j];
        System.require(!(Arrays.equal(q.token, p.token) && Arrays.equal(q.spender, p.spender) && q.entry_point == p.entry_point), "a paired approval is listed twice");
      }
    }
    this.pairs.put(args);
    System.event("mana_sponsor.pairs_set", Protobuf.encode(args, sponsor.pair_rules.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  get_pairs(): sponsor.pair_rules {
    return this.pairs.get()!;
  }

  // Owner only: stop (or allow again) open play for one wallet. Its counters stay.
  set_open_block(args: sponsor.open_block_args): sponsor.open_wallet {
    const i = this.ready();
    this.requireOwner(i);
    System.require(isAddress(args.wallet) && !Arrays.equal(args.wallet, this.contractId), "wallet: a wallet address");
    let w = this.openWallets.get(args.wallet);
    if (w == null) { w = new sponsor.open_wallet(); w.wallet = args.wallet; }
    w.blocked = args.blocked;
    this.openWallets.put(args.wallet, w);
    System.event("mana_sponsor.open_blocked", Protobuf.encode(args, sponsor.open_block_args.encode), [args.wallet]);
    return w;
  }

  set_paused(args: sponsor.paused_args): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    i.paused = args.paused;
    this.info.put(i);
    System.event("mana_sponsor.paused_set", Protobuf.encode(args, sponsor.paused_args.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  // Two steps, so a typo can never lose the station: the owner offers it (no address cancels the offer), and the
  // offered wallet takes it with accept_owner, signed by that wallet.
  set_owner(args: sponsor.address_arg): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    System.require(args.address.length == 0 || (isCheckedAddress(args.address) && !Arrays.equal(args.address, this.contractId) && !Arrays.equal(args.address, i.koin)), "owner: a wallet address (checked) other than the station");
    i.offered_owner = args.address;
    this.info.put(i);
    System.event("mana_sponsor.owner_offered", Protobuf.encode(args, sponsor.address_arg.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  accept_owner(): sponsor.empty_object {
    const i = this.ready();
    System.require(i.offered_owner.length > 0, "the station is not offered to anyone");
    this.requireSigner(i.offered_owner);
    i.owner = i.offered_owner;
    i.offered_owner = new Uint8Array(0);
    this.info.put(i);
    const e = new sponsor.address_arg();
    e.address = i.owner;
    System.event("mana_sponsor.owner_set", Protobuf.encode(e, sponsor.address_arg.encode), [i.owner]);
    return new sponsor.empty_object();
  }

  // Owner only: send KOIN from the station to a wallet.
  withdraw(args: sponsor.withdraw_args): sponsor.empty_object {
    const i = this.ready();
    this.requireOwner(i);
    System.require(isAddress(args.to) && !Arrays.equal(args.to, this.contractId), "to must be another address");
    System.require(args.value > 0, "withdraw more than 0");
    // Keep the Mana that open big-upload tickets were paid for (no refunds, so a paid ticket must still work).
    const c = this.counters.get()!;
    const m = this.mana();
    System.require(args.value <= m && m - args.value >= c.big_open, "keep the Mana held for big-upload tickets: withdraw less, or close tickets that ended (close_ticket)");
    const t = new sponsor.transfer_args();
    t.from = this.contractId;
    t.to = args.to;
    t.value = args.value;
    const r = System.call(i.koin, TRANSFER, Protobuf.encode(t, sponsor.transfer_args.encode));
    System.require(r.code == 0, "the KOIN transfer failed");
    const e = new sponsor.withdraw_event();
    e.to = args.to;
    e.value = args.value;
    System.event("mana_sponsor.withdraw_event", Protobuf.encode(e, sponsor.withdraw_event.encode), [args.to, i.owner]);
    return new sponsor.empty_object();
  }

  // Once, right after upload, in the same transaction, signed by the station address's own key.
  initialize(args: sponsor.initialize_args): sponsor.empty_object {
    const i = this.info.get()!;
    System.require(
      i.template.length == 0 && i.koin.length == 0 && i.owner.length == 0 && i.rules == null && i.setup_transaction.length == 0 && i.setup_height == 0,
      "this address already holds data: set up the station on a NEW, empty account"
    );
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the station with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(isAddress(args.koin) && !Arrays.equal(args.koin, this.contractId), "koin: the KOIN contract's address");
    System.require(Arrays.equal(args.koin, System.getContractAddress("koin")), "koin: must be the chain's own KOIN contract");
    System.require(isCheckedAddress(args.owner) && !Arrays.equal(args.owner, this.contractId) && !Arrays.equal(args.owner, args.koin), "owner: a wallet address (checked) other than the station");
    System.require(args.rules != null, "rules: the station's limits");
    this.checkRules(args.rules!);
    const n = new sponsor.station_info();
    n.template = TEMPLATE;
    n.koin = args.koin;
    n.owner = args.owner;
    n.rules = args.rules;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);
    this.upgrade.init(args.upgrader);
    // The set-up fee, from the station's own KOIN (authorize allows the station moving its own KOIN).
    const t = new sponsor.transfer_args();
    t.from = this.contractId;
    t.to = this.feeTo();
    t.value = SETUP_FEE;
    const r = System.call(n.koin, TRANSFER, Protobuf.encode(t, sponsor.transfer_args.encode));
    System.require(r.code == 0, "the 50 KOIN set-up fee could not be paid: send the station address more KOIN first");
    return new sponsor.empty_object();
  }

  // Before set up: only the new address's own key (to upload and initialize).
  // After: pay only for transactions decide() allows; act only for itself (withdraw moving its own KOIN);
  // new code only by the upgrade rule (announced, 2 days later, signed by the upgrade wallet).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type == authority.authorization_type.transaction_application) return new authority.authorize_result(this.paysFor(i));
    // Only its own KOIN transfer (withdraw): never a yes for a payment token or any other contract it calls.
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      const c = args.call!;
      return new authority.authorize_result(Arrays.equal(c.caller, this.contractId) && Arrays.equal(c.contract_id, i.koin) && c.entry_point == TRANSFER);
    }
    if (args.type == authority.authorization_type.contract_upload) return new authority.authorize_result(this.upgrade.allowsUpload());
    return new authority.authorize_result(false);
  }
}
