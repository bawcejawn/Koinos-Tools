// Koinos Tools fair sale (template "koinos-tools-fair-sale/1"). MIT licensed.
//
// One contract per sale, with fixed rules set once when it is put on the chain:
//  - The creator sells `supply` base units of a token for a pay token (usually KOIN). The supply is cut into
//    `steps` equal parts; part k costs start_price + (end_price - start_price) * k / (steps - 1) pay-token base
//    units per whole sale token. So the price rises, in public steps, as more is sold.
//  - The creator puts the whole supply in once (fund). Between start and end anyone can buy, and a buyer can
//    sell tokens back to the sale at the price of the step on top, up to what that wallet bought here (tokens
//    from anywhere else, like the creator's own stock, can never be sold in). Early buyers, the creator too if
//    they buy, can sell back at the higher price later buyers pushed the curve to, which lowers what those later
//    buyers get back: that is how any bonding curve works. What the sale holds always equals exactly
//    what selling everything back would pay out: V(sold), the value of the curve up to `sold`. Every buy pays
//    V(after) - V(before) and every sell-back gets V(before) - V(after), so splitting or ordering trades can't
//    gain or lose anyone a single base unit.
//  - After the end, anyone can finish the sale: the money raised and the unsold tokens go to the creator.
//    Before the end the creator can't take anything out.
//  - No owner, no fee, and the rules and code can never change: authorize() refuses every upload and every
//    transaction signed with the contract key, and only this contract's own code moves what it holds.
//  - Tokens that charge a fee on transfers are refused, so every sold token is fully paid for.
//
// The one-time initialize signed by the contract key, the reentrancy lock and authorize() follow the A Few
// Pools votes and pool contracts by Carl (bawcejawn), released under MIT for Koinos Tools (2026-12-05).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { sale } from "./proto";

export const TEMPLATE = "koinos-tools-fair-sale/1";

const WAITING: u32 = 0;
const OPEN: u32 = 1;
const FINISHED: u32 = 2;

const HOUR_MS: u64 = 3600 * 1000;
const DAY_MS: u64 = 24 * HOUR_MS;
const MAX_START_DELAY_HOURS: u32 = 168;
const MAX_STEPS: u32 = 100;
const MAX_DECIMALS: u32 = 18;

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;
const DECIMALS: u32 = 0xee80fd2f;

const INFO_SPACE_ID = 0;
const LOCK_SPACE_ID = 1;
const BOUGHT_SPACE_ID = 2; // account -> base units it bought here and has not sold back

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function plainText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function pow10(n: u32): u64 {
  let r: u64 = 1;
  for (let i: u32 = 0; i < n; i++) r *= 10;
  return r;
}

export class FairSale {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<sale.info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, sale.info.decode, sale.info.encode, () => new sale.info()
  );
  lock: Storage.Obj<sale.uint64> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, sale.uint64.decode, sale.uint64.encode, () => new sale.uint64()
  );
  bought: Storage.Map<Uint8Array, sale.uint64> = new Storage.Map(
    this.contractId, BOUGHT_SPACE_ID, sale.uint64.decode, sale.uint64.encode, () => new sale.uint64()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    System.require(this.lock.get()!.value == 0, "busy: try again");
    const one = new sale.uint64();
    one.value = 1;
    this.lock.put(one);
  }

  _exit(): void {
    this.lock.put(new sale.uint64());
  }

  _ready(): sale.info {
    const s = this.info.get()!;
    System.require(s.template.length > 0, "this sale is not set up yet");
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

  _balanceOf(token: Uint8Array, owner: Uint8Array): u64 {
    const a = new sale.balance_of_args();
    a.owner = owner;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, sale.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance");
    return Protobuf.decode<sale.uint64>(res.res.object!, sale.uint64.decode).value;
  }

  _decimals(token: Uint8Array): u32 {
    const res = System.call(token, DECIMALS, new Uint8Array(0));
    System.require(res.code == 0 && res.res.object != null, "could not read the sale token's decimals");
    return Protobuf.decode<sale.uint32>(res.res.object!, sale.uint32.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new sale.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, sale.transfer_args.encode));
    if (res.code != 0) {
      const msg = res.res.error && res.res.error!.message ? res.res.error!.message : "refused";
      System.revert("token transfer failed: " + msg);
    }
  }

  // Tokens in: exactly `amount` must arrive.
  _pull(token: Uint8Array, from: Uint8Array, amount: u64): void {
    const before = this._balanceOf(token, this.contractId);
    this._send(token, from, this.contractId, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(after >= before && after - before == amount, "the token did not deliver the full amount (a fee or tax on transfers?): it can't be used here");
  }

  // Tokens out: exactly `amount` must leave.
  _push(token: Uint8Array, to: Uint8Array, amount: u64): void {
    if (amount == 0) return;
    const before = this._balanceOf(token, this.contractId);
    this._send(token, this.contractId, to, amount);
    const after = this._balanceOf(token, this.contractId);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
  }

  // ---------- the curve ----------

  // price of part k, in pay-token base units per whole sale token
  _price(s: sale.info, k: u64): u128 {
    const start = u128.fromU64(s.start_price);
    if (s.steps <= 1) return start;
    const rise = u128.fromU64(s.end_price - s.start_price) * u128.fromU64(k) / u128.fromU64(u64(s.steps - 1));
    return start + rise;
  }

  // what `amount` base units cost at price p (rounded down)
  _cost(amount: u64, p: u128, unit: u64): u128 {
    // amount * p < 2^128: both are below 2^64
    return u128.fromU64(amount) * p / u128.fromU64(unit);
  }

  // V(b) - V(a) for a <= b, where V(x) is the value of the curve from 0 to x: the full parts below x at
  // their price, plus the part of x's step at that step's price, each rounded down. Only the steps between
  // a and b are walked. initialize checks V(supply) fits in u64, so every span does too.
  _span(s: sale.info, a: u64, b: u64): u64 {
    const step = s.supply / u64(s.steps);
    const unit = pow10(s.decimals);
    const qa = a / step, ra = a - qa * step;
    const qb = b / step, rb = b - qb * step;
    let total = u128.Zero;
    for (let k: u64 = qa; k < qb; k++) total = total + this._cost(step, this._price(s, k), unit);
    if (rb > 0) total = total + this._cost(rb, this._price(s, qb), unit);
    if (ra > 0) total = total - this._cost(ra, this._price(s, qa), unit);
    System.require(total.hi == 0, "the sale's total is too large");
    return total.lo;
  }

  // ---------- reads ----------

  get_info(): sale.info {
    return this.info.get()!;
  }

  quote_buy(args: sale.amount_args): sale.uint64 {
    const s = this._ready();
    System.require(args.amount <= s.supply - s.sold, "only " + s.supply.toString() + " base units are for sale and " + s.sold.toString() + " are sold");
    const r = new sale.uint64();
    r.value = this._span(s, s.sold, s.sold + args.amount);
    return r;
  }

  quote_sell(args: sale.amount_args): sale.uint64 {
    const s = this._ready();
    System.require(args.amount <= s.sold, "only " + s.sold.toString() + " base units are sold");
    const r = new sale.uint64();
    r.value = this._span(s, s.sold - args.amount, s.sold);
    return r;
  }

  get_bought(args: sale.account_args): sale.uint64 {
    System.require(isAddress(args.account), "account must be a Koinos address");
    return this.bought.get(args.account)!;
  }

  // ---------- set up ----------

  initialize(args: sale.initialize_args): sale.empty_object {
    this._enter();
    const old = this.info.get()!;
    System.require(old.template.length == 0, "already set up");
    System.require(this._signedByContractKey(), "set up needs the sale address's own signature (the deploy transaction)");
    System.require(plainText(args.name, 1, 40), "name: 1 to 40 plain characters");
    System.require(isAddress(args.creator) && !Arrays.equal(args.creator, this.contractId), "creator must be a Koinos address");
    System.require(isAddress(args.sale_token) && !Arrays.equal(args.sale_token, this.contractId), "sale token must be a token contract address");
    System.require(isAddress(args.pay_token) && !Arrays.equal(args.pay_token, this.contractId), "pay token must be a token contract address");
    System.require(!Arrays.equal(args.sale_token, args.pay_token), "the sale token and the pay token must differ");
    System.require(args.steps >= 1 && args.steps <= MAX_STEPS, "steps: 1 to 100");
    System.require(args.supply > 0 && args.supply % u64(args.steps) == 0, "supply must be more than 0 and split evenly into the steps");
    System.require(args.start_price > 0 && args.end_price >= args.start_price, "prices: start more than 0, end at least the start");
    System.require(args.steps > 1 || args.end_price == args.start_price, "with one step the start and end price are the same");
    System.require(args.start_delay_hours <= MAX_START_DELAY_HOURS, "the sale can start at most 7 days later");
    System.require(args.days >= 1 && args.days <= 90, "the sale lasts 1 to 90 days");
    const decimals = this._decimals(args.sale_token);
    System.require(decimals <= MAX_DECIMALS, "the sale token has too many decimals");
    // the pay token must answer balance_of, so a typo is caught now
    this._balanceOf(args.pay_token, this.contractId);

    const s = new sale.info();
    s.name = args.name;
    s.creator = args.creator;
    s.sale_token = args.sale_token;
    s.pay_token = args.pay_token;
    s.supply = args.supply;
    s.steps = args.steps;
    s.start_price = args.start_price;
    s.end_price = args.end_price;
    s.decimals = decimals;
    const now = this._now();
    s.start = now + u64(args.start_delay_hours) * HOUR_MS;
    s.end = s.start + u64(args.days) * DAY_MS;
    s.state = WAITING;
    // the whole curve must fit in u64, so every price and total below it does too
    s.raise_if_sold_out = this._span(s, 0, s.supply);
    System.require(s.raise_if_sold_out > 0, "these prices are too small: the whole sale would raise nothing");
    s.template = TEMPLATE;
    this.info.put(s);
    this._exit();
    return new sale.empty_object();
  }

  fund(): sale.empty_object {
    this._enter();
    const s = this._ready();
    System.require(s.state == WAITING, "the tokens are already in");
    System.require(this._now() < s.end, "the sale has ended");
    this._requireAuthority(s.creator, "creator");
    this._pull(s.sale_token, s.creator, s.supply);
    s.state = OPEN;
    this.info.put(s);
    this._exit();
    return new sale.empty_object();
  }

  // ---------- trading ----------

  _open(s: sale.info): void {
    System.require(s.state == OPEN, s.state == WAITING ? "the creator has not put the tokens in yet" : "the sale is finished");
    const now = this._now();
    System.require(now >= s.start, "the sale has not started yet");
    System.require(now < s.end, "the sale has ended");
  }

  buy(args: sale.buy_args): sale.uint64 {
    this._enter();
    const s = this._ready();
    this._open(s);
    System.require(isAddress(args.buyer) && !Arrays.equal(args.buyer, this.contractId), "buyer must be a Koinos address");
    System.require(args.amount > 0, "buy more than 0");
    System.require(args.amount <= s.supply - s.sold, "not that many tokens are left");
    const cost = this._span(s, s.sold, s.sold + args.amount);
    System.require(cost > 0, "that amount is too small to have a price: buy more");
    System.require(cost <= args.max_cost, "the price went up since you looked: read it again");
    this._requireAuthority(args.buyer, "buyer");
    this._pull(s.pay_token, args.buyer, cost);
    s.sold += args.amount;
    s.reserve += cost;
    this.info.put(s);
    const mine = this.bought.get(args.buyer)!;
    mine.value += args.amount;
    this.bought.put(args.buyer, mine);
    this._push(s.sale_token, args.buyer, args.amount);
    this._exit();
    this._trade("sale.buy_event", args.buyer, args.amount, cost, s);
    const r = new sale.uint64();
    r.value = cost;
    return r;
  }

  sell(args: sale.sell_args): sale.uint64 {
    this._enter();
    const s = this._ready();
    this._open(s);
    System.require(isAddress(args.seller) && !Arrays.equal(args.seller, this.contractId), "seller must be a Koinos address");
    System.require(args.amount > 0, "sell more than 0");
    System.require(args.amount <= s.sold, "more than was sold");
    const mine = this.bought.get(args.seller)!;
    System.require(args.amount <= mine.value, "only tokens this wallet bought here can be sold back, and it has " + mine.value.toString() + " base units left to sell back");
    const refund = this._span(s, s.sold - args.amount, s.sold);
    System.require(refund > 0, "that amount is too small to have a price: sell more");
    System.require(refund >= args.min_refund, "the price went down since you looked: read it again");
    System.require(refund <= s.reserve, "the sale does not hold enough (this should never happen)");
    this._requireAuthority(args.seller, "seller");
    this._pull(s.sale_token, args.seller, args.amount);
    s.sold -= args.amount;
    s.reserve -= refund;
    this.info.put(s);
    mine.value -= args.amount;
    this.bought.put(args.seller, mine);
    this._push(s.pay_token, args.seller, refund);
    this._exit();
    this._trade("sale.sell_event", args.seller, args.amount, refund, s);
    const r = new sale.uint64();
    r.value = refund;
    return r;
  }

  finish(): sale.empty_object {
    this._enter();
    const s = this._ready();
    System.require(s.state != FINISHED, "the sale is already finished");
    System.require(this._now() >= s.end, "the sale has not ended yet");
    const raised = s.reserve;
    const unsold = s.state == OPEN ? s.supply - s.sold : 0;
    s.state = FINISHED;
    s.reserve = 0;
    this.info.put(s);
    this._push(s.pay_token, s.creator, raised);
    this._push(s.sale_token, s.creator, unsold);
    this._exit();
    const e = new sale.finish_event();
    e.creator = s.creator;
    e.raised = raised;
    e.unsold = unsold;
    System.event("sale.finish_event", Protobuf.encode(e, sale.finish_event.encode), [s.creator]);
    return new sale.empty_object();
  }

  _trade(name: string, account: Uint8Array, amount: u64, val: u64, s: sale.info): void {
    const e = new sale.trade_event();
    e.account = account;
    e.amount = amount;
    e.value = val;
    e.sold = s.sold;
    e.reserve = s.reserve;
    System.event(name, Protobuf.encode(e, sale.trade_event.encode), [account]);
  }

  // ---------- authority ----------

  // Uploaded with all three authorizes_* switches on: only this contract's own code may act for its address;
  // no new code, ever; no transactions as the sale.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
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
