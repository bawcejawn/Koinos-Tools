// Koinos Tools taxed reward token (template "koinos-tools-flour-token/1"), made for the picture book's FLOUR. MIT.
//
// Coins: exactly like the reward token (BUN, tools/book-rewards): made ONLY when a wallet claims one of the airdrops
// fixed at set up, once per wallet. Nobody can mint. The airdrop info reads the same as the reward token's, so the
// book and its Mana sponsor treat FLOUR like BUN.
//
// Tax (Carl, 2026-12-07): a buy or sell with a pool the owner MARKED pays a tax (at most 10% each; only ever lowered).
// ALL of it goes into the FLOUR/BUN pool, and the pool shares stay locked in the token forever.
//  - A "buy" is a transfer FROM a marked pool: the buyer receives less. A "sell" is a transfer TO a marked pool: the
//    tax is taken from the seller ON TOP, so the pool receives exactly what it priced (A Few Pools trusts amount_in).
//    Wallet to wallet, pool to pool, claims and the token's own runs are never taxed. The owner is tax-free (to add
//    the first liquidity) and stops being so on handing over or giving up the role.
//  - The tax waits inside the token as FLOUR (a swap can not happen inside the trade that pays it). `run` (anyone,
//    any time; the caller pays its own Mana) takes a small part of it (at most max_run_bps of the pool's FLOUR each
//    time, and one run per block, so a price trick around a run gains next to nothing), swaps half for BUN on the A Few Pools pool fixed
//    at set up and adds both halves to the FLOUR/BUN pool. The pool shares stay in the token: no method takes them
//    out, so that liquidity is locked for good. BUN the pool does not take waits for the next run.
//  - The token only ever calls: the fixed pool's get_pool, swap and add_liquidity, and BUN's balance_of and approve.
//    Its authorize() says yes only to the one call it is making at that moment.
//
// Owner (one wallet, set at set up): may lower taxes, mark or unmark pools (contracts only, at most 10), hand over or
// give up the role. May NOT: mint, raise taxes, change the split, the pool or BUN, take the tax or the pool shares,
// freeze or block anyone, or move anyone's coins.
//
// Code locked forever and proof of a clean start: the same rules as the reward token (all three "authorizes"
// switches on; initialize refuses unless every storage space is empty and saves its own transaction id and height).
//
// The KCS-4 parts follow the Koinos Box token v1.1.1 by Julián González (MIT, @koinosbox/contracts 3.0.0).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { token } from "./proto";

export const TEMPLATE = "koinos-tools-flour-token/1";
export const MAX_DROPS: i32 = 10;
export const MAX_TAX_BPS: u32 = 1000; // 10%
export const MAX_MARKED: i32 = 10;
export const MAX_RUN_BPS: u32 = 50; // each run turns at most 0.5% of the pool's FLOUR into BUN / liquidity
const BPS: u64 = 10000;

const INFO_SPACE_ID = 0;
const SUPPLY_SPACE_ID = 1;
const BALANCES_SPACE_ID = 2;
const ALLOWANCES_SPACE_ID = 3;
const CLAIMED_SPACE_ID = 4;
const TAX_SPACE_ID = 5;
const ACTING_SPACE_ID = 6;

// Entry points this token calls.
const AFP_GET_POOL: u32 = 0x5c137711;
const AFP_SWAP: u32 = 0xda47c2f4;
const AFP_ADD_LIQUIDITY: u32 = 0x070659cd;
const TOKEN_APPROVE: u32 = 0x74e21680;
const TOKEN_BALANCE_OF: u32 = 0x5c721497;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function validName(n: string): bool {
  if (n.length < 1 || n.length > 32) return false;
  if (n.charCodeAt(0) == 32 || n.charCodeAt(n.length - 1) == 32) return false;
  for (let i = 0; i < n.length; i++) {
    const c = n.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function validSymbol(s: string): bool {
  if (s.length < 1 || s.length > 10) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false;
  }
  return true;
}

function validDropId(s: string): bool {
  if (s.length < 1 || s.length > 24) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c == 45)) return false;
  }
  return true;
}

function yes(): token.boole {
  const b = new token.boole();
  b.value = true;
  return b;
}

// ceil(value * bps / 10000) without 128-bit math. Rounding up means splitting a trade never skips the tax.
export function taxOf(amount: u64, bps: u32): u64 {
  const b = bps as u64;
  const part = (amount % BPS) * b;
  return (amount / BPS) * b + part / BPS + (part % BPS > 0 ? 1 : 0);
}

// floor(a * b / c), exact.
function mulDiv(a: u64, b: u64, c: u64): u64 {
  return u128.muldiv(u128.fromU64(a), u128.fromU64(b), u128.fromU64(c)).toU64();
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

export class FlourToken {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<token.reward_info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, token.reward_info.decode, token.reward_info.encode, () => new token.reward_info()
  );
  supply: Storage.Obj<token.uint64> = new Storage.Obj(
    this.contractId, SUPPLY_SPACE_ID, token.uint64.decode, token.uint64.encode, () => new token.uint64()
  );
  balances: Storage.Map<Uint8Array, token.uint64> = new Storage.Map(
    this.contractId, BALANCES_SPACE_ID, token.uint64.decode, token.uint64.encode, () => new token.uint64()
  );
  allowances: Storage.Map<Uint8Array, token.uint64> = new Storage.Map(
    this.contractId, ALLOWANCES_SPACE_ID, token.uint64.decode, token.uint64.encode, () => new token.uint64()
  );
  claimed: Storage.Map<Uint8Array, token.boole> = new Storage.Map(
    this.contractId, CLAIMED_SPACE_ID, token.boole.decode, token.boole.encode, () => new token.boole()
  );
  tax: Storage.Obj<token.tax_info> = new Storage.Obj(
    this.contractId, TAX_SPACE_ID, token.tax_info.decode, token.tax_info.encode, () => new token.tax_info()
  );
  // The one outside call the token is making right now (contract + entry point), for authorize(). Empty otherwise.
  acting: Storage.Obj<token.afp_pair_args> = new Storage.Obj(
    this.contractId, ACTING_SPACE_ID, token.afp_pair_args.decode, token.afp_pair_args.encode, () => new token.afp_pair_args()
  );

  ready(): token.reward_info {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the token is not set up yet");
    return i;
  }

  // ---------- KCS-4 reads ----------

  wrapStr(v: string): token.str {
    const r = new token.str();
    r.value = v;
    return r;
  }

  name(): token.str { return this.wrapStr(this.ready().name); }
  symbol(): token.str { return this.wrapStr(this.ready().symbol); }

  decimals(): token.uint32 {
    const r = new token.uint32();
    r.value = this.ready().decimals;
    return r;
  }

  get_info(): token.info {
    const i = this.ready();
    const r = new token.info();
    r.name = i.name;
    r.symbol = i.symbol;
    r.decimals = i.decimals;
    return r;
  }

  total_supply(): token.uint64 { return this.supply.get()!; }

  balance_of(args: token.balance_of_args): token.uint64 { return this.balances.get(args.owner)!; }

  allowanceKey(owner: Uint8Array, spender: Uint8Array): Uint8Array {
    System.require(isAddress(owner) && isAddress(spender), "owner and spender must be addresses");
    const key = new Uint8Array(50);
    key.set(owner, 0);
    key.set(spender, 25);
    return key;
  }

  allowance(args: token.allowance_args): token.uint64 {
    return this.allowances.get(this.allowanceKey(args.owner, args.spender))!;
  }

  get_allowances(args: token.get_allowances_args): token.get_allowances_return {
    System.require(isAddress(args.owner), "owner must be an address");
    let key = new Uint8Array(50);
    key.set(args.owner, 0);
    if (args.start.length > 0) {
      System.require(isAddress(args.start), "start must be an address");
      key.set(args.start, 25);
    } else if (args.descending) {
      for (let b = 25; b < 50; b++) key[b] = 0xff;
    }
    const result = new token.get_allowances_return();
    result.owner = args.owner;
    const limit: u32 = args.limit == 0 || args.limit > 100 ? 100 : args.limit;
    for (let i: u32 = 0; i < limit; i++) {
      const next = args.descending ? this.allowances.getPrev(key) : this.allowances.getNext(key);
      if (!next || !Arrays.equal(args.owner, next.key!.slice(0, 25))) break;
      const item = new token.spender_value();
      item.spender = next.key!.slice(25);
      item.value = next.value.value;
      result.allowances.push(item);
      key = next.key!;
    }
    return result;
  }

  // ---------- Reward and tax reads ----------

  get_reward_info(): token.reward_info { return this.info.get()!; }

  get_tax_info(): token.tax_info { return this.tax.get()!; }

  findDrop(i: token.reward_info, id: string): i32 {
    for (let k = 0; k < i.drops.length; k++) if (i.drops[k].id == id) return k;
    return -1;
  }

  claimKey(index: i32, account: Uint8Array): Uint8Array {
    const key = new Uint8Array(26);
    key[0] = <u8>index;
    key.set(account, 1);
    return key;
  }

  has_claimed(args: token.claim_args): token.boole {
    const i = this.ready();
    System.require(isAddress(args.account), "account must be an address");
    const k = this.findDrop(i, args.drop);
    System.require(k >= 0, "no airdrop with that id");
    const r = new token.boole();
    r.value = this.claimed.get(this.claimKey(k, args.account))!.value;
    return r;
  }

  isMarked(t: token.tax_info, a: Uint8Array): bool {
    for (let k = 0; k < t.marked.length; k++) if (Arrays.equal(t.marked[k], a)) return true;
    return false;
  }

  addBalance(a: Uint8Array, amount: u64): void {
    if (amount == 0) return;
    const b = this.balances.get(a)!;
    System.require(b.value <= u64.MAX_VALUE - amount, "balance would overflow");
    b.value += amount;
    this.balances.put(a, b);
  }

  subBalance(a: Uint8Array, amount: u64): void {
    if (amount == 0) return;
    const b = this.balances.get(a)!;
    System.require(b.value >= amount, "account 'from' has insufficient balance");
    b.value -= amount;
    this.balances.put(a, b);
  }

  // ---------- KCS-4 writes ----------

  checkAuthority(account: Uint8Array, amount: u64): bool {
    const caller = System.getCaller().caller;
    if (caller && caller.length > 0) {
      const key = this.allowanceKey(account, caller);
      const allowance = this.allowances.get(key)!;
      if (allowance.value >= amount) {
        allowance.value -= amount;
        this.allowances.put(key, allowance);
        return true;
      }
    }
    // The token's own FLOUR (the waiting tax) moves only through the allowance a run gives the pool.
    if (Arrays.equal(account, this.contractId)) return false;
    return System.checkAccountAuthority(account);
  }

  approve(args: token.approve_args): token.empty_object {
    this.ready();
    const key = this.allowanceKey(args.owner, args.spender);
    System.require(!Arrays.equal(args.owner, args.spender), "owner and spender must differ");
    System.require(!Arrays.equal(args.owner, this.contractId), "the token's own coins can not be approved");
    System.require(System.checkAccountAuthority(args.owner), "approve operation not authorized");
    const a = new token.uint64();
    a.value = args.value;
    this.allowances.put(key, a);
    System.event("token.approve_event", Protobuf.encode(args, token.approve_args.encode), [args.spender, args.owner]);
    return new token.empty_object();
  }

  transferEvent(from: Uint8Array, to: Uint8Array, value: u64, memo: string): void {
    const e = new token.transfer_args();
    e.from = from;
    e.to = to;
    e.value = value;
    e.memo = memo;
    System.event("token.transfer_event", Protobuf.encode(e, token.transfer_args.encode), [to, from]);
  }

  transfer(args: token.transfer_args): token.empty_object {
    this.ready();
    System.require(isAddress(args.from) && isAddress(args.to), "from and to must be addresses");
    System.require(!Arrays.equal(args.from, args.to), "from and to must differ");
    System.require(!Arrays.equal(args.to, this.contractId), "coins sent to the token itself could never move again");
    System.require(args.value > 0, "send more than 0");
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized transfer");
    const t = this.tax.get()!;

    // Taxes: only trades with a marked pool; never pool to pool, never the token's own runs, never the owner.
    const fromPool = this.isMarked(t, args.from);
    const toPool = this.isMarked(t, args.to);
    const self = Arrays.equal(args.from, this.contractId);
    const owner = t.owner.length > 0 && (Arrays.equal(args.from, t.owner) || Arrays.equal(args.to, t.owner));
    let buyTax: u64 = 0;
    let sellTax: u64 = 0;
    if (!self && !owner && fromPool != toPool) {
      if (toPool) sellTax = taxOf(args.value, t.sell_tax_bps);
      else buyTax = taxOf(args.value, t.buy_tax_bps);
    }
    const have = this.balances.get(args.from)!.value;
    System.require(have >= args.value, "account 'from' has insufficient balance");
    System.require(
      have - args.value >= sellTax,
      "not enough FLOUR left to pay the sell tax: keep " + sellTax.toString() + " more (in base units) in the wallet, or sell less"
    );
    this.subBalance(args.from, args.value + sellTax);
    this.addBalance(args.to, args.value - buyTax);
    System.event("token.transfer_event", Protobuf.encode(args, token.transfer_args.encode), [args.to, args.from]);
    const taxed = buyTax + sellTax;
    if (taxed > 0) {
      // From the buyer's coins (buy) or the seller's (sell) to the token, where it waits for a run.
      this.addBalance(this.contractId, taxed);
      t.waiting += taxed;
      t.flour_taxed += taxed;
      this.transferEvent(buyTax > 0 ? args.to : args.from, this.contractId, taxed, buyTax > 0 ? "buy tax" : "sell tax");
    }
    if (taxed > 0) this.tax.put(t);
    return new token.empty_object();
  }

  burn(args: token.burn_args): token.empty_object {
    this.ready();
    System.require(isAddress(args.from), "from must be an address");
    System.require(!Arrays.equal(args.from, this.contractId), "the token's own coins can not be burned");
    System.require(args.value > 0, "burn more than 0");
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized burn");
    this.subBalance(args.from, args.value);
    const supply = this.supply.get()!;
    supply.value -= args.value;
    this.supply.put(supply);
    System.event("token.burn_event", Protobuf.encode(args, token.burn_args.encode), [args.from]);
    return new token.empty_object();
  }

  mint(args: token.mint_args): token.empty_object {
    System.fail("nobody can mint this token: coins are made only by claiming one of its airdrops");
    return new token.empty_object();
  }

  // ---------- Claims ----------

  claim(args: token.claim_args): token.empty_object {
    const i = this.ready();
    System.require(isAddress(args.account), "account must be an address");
    System.require(!Arrays.equal(args.account, this.contractId), "the token can not claim its own airdrops");
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, args.account), "claim from your own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, args.account);

    const k = this.findDrop(i, args.drop);
    System.require(k >= 0, "no airdrop with that id");
    const d = i.drops[k];
    const key = this.claimKey(k, args.account);
    System.require(!this.claimed.get(key)!.value, "this wallet already claimed this airdrop");
    System.require(d.max_claims == 0 || d.claims < d.max_claims, "this airdrop has been fully claimed");
    if (d.needs_balance > 0) {
      System.require(this.balances.get(args.account)!.value >= d.needs_balance, "this airdrop is only for wallets that already hold this token");
    }

    this.claimed.put(key, yes());
    d.claims += 1;
    this.info.put(i);

    const supply = this.supply.get()!;
    System.require(supply.value <= u64.MAX_VALUE - d.amount, "supply would overflow");
    supply.value += d.amount;
    this.supply.put(supply);
    this.addBalance(args.account, d.amount);

    const m = new token.mint_args();
    m.to = args.account;
    m.value = d.amount;
    System.event("token.mint_event", Protobuf.encode(m, token.mint_args.encode), [args.account]);
    const e = new token.claim_event();
    e.account = args.account;
    e.drop = d.id;
    e.value = d.amount;
    System.event("reward_token.claim_event", Protobuf.encode(e, token.claim_event.encode), [args.account]);
    return new token.empty_object();
  }

  // ---------- Outside calls ----------

  // Calls another contract with authorize() saying yes to exactly this call, and only during it. A refusal reverts.
  callOut(contract: Uint8Array, entry: u32, args: Uint8Array, what: string): Uint8Array {
    const a = new token.afp_pair_args();
    a.token_a = contract;
    const e = new Uint8Array(4);
    e[0] = <u8>(entry >> 24);
    e[1] = <u8>(entry >> 16);
    e[2] = <u8>(entry >> 8);
    e[3] = <u8>entry;
    a.token_b = e;
    this.acting.put(a);
    const r = System.call(contract, entry, args);
    this.acting.remove();
    System.require(r.code == 0, what);
    return r.res.object != null ? r.res.object! : new Uint8Array(0);
  }

  readPool(t: token.tax_info): token.afp_pool {
    const q = new token.afp_pair_args();
    q.token_a = this.contractId;
    q.token_b = t.pair;
    const r = System.call(t.pool, AFP_GET_POOL, Protobuf.encode(q, token.afp_pair_args.encode));
    System.require(r.code == 0 && r.res.object != null, "the pool did not answer");
    return Protobuf.decode<token.afp_pool>(r.res.object!, token.afp_pool.decode);
  }

  giveAllowance(spender: Uint8Array, amount: u64): void {
    const a = new token.uint64();
    a.value = amount;
    this.allowances.put(this.allowanceKey(this.contractId, spender), a);
  }

  pairBalance(t: token.tax_info): u64 {
    const q = new token.balance_of_args();
    q.owner = this.contractId;
    const r = System.call(t.pair, TOKEN_BALANCE_OF, Protobuf.encode(q, token.balance_of_args.encode));
    System.require(r.code == 0 && r.res.object != null, "BUN did not answer");
    return Protobuf.decode<token.uint64>(r.res.object!, token.uint64.decode).value;
  }

  approvePair(t: token.tax_info, amount: u64): void {
    const ap = new token.approve_args();
    ap.owner = this.contractId;
    ap.spender = t.pool;
    ap.value = amount;
    this.callOut(t.pair, TOKEN_APPROVE, Protobuf.encode(ap, token.approve_args.encode), "BUN refused the approval for the pool");
  }

  // ---------- Run ----------

  // Anyone, any time. Adds a small part of the waiting tax to the FLOUR/BUN pool: half is swapped for BUN, then both
  // halves go in as liquidity. The pool shares stay in the token forever.
  run(): token.empty_object {
    this.ready();
    System.require(this.acting.get()!.token_a.length == 0, "a run is already going on");
    const t = this.tax.get()!;
    System.require(t.waiting > 1, "no tax is waiting");
    // One run per block: many runs at one moved price (sell, run, run, run, buy back) can not be stacked.
    const height = System.getHeadInfo().head_topology!.height;
    System.require(height > t.last_run_height, "one run per block: try again in the next block");
    t.last_run_height = height;
    const p = this.readPool(t);
    System.require(p.exists, "there is no FLOUR/BUN pool yet");
    const flourIsA = Arrays.equal(p.token_a, this.contractId);
    System.require(flourIsA || Arrays.equal(p.token_b, this.contractId), "the pool answered for another pair");
    const rFlour = flourIsA ? p.reserve_a : p.reserve_b;
    const rPair = flourIsA ? p.reserve_b : p.reserve_a;
    System.require(rFlour > 0 && rPair > 0, "the FLOUR/BUN pool is empty");
    const cap = mulDiv(rFlour, t.max_run_bps as u64, BPS);
    System.require(cap > 1, "the FLOUR/BUN pool is too small for a run");

    const use = t.waiting < cap ? t.waiting : cap;
    const swapIn = use / 2;
    const flourSide = use - swapIn;

    // 1. Half for BUN, at the price right now less the pool fee and 1%: a run never accepts much less than the pool shows.
    const fee = p.fee_bps as u64;
    System.require(fee < BPS, "the pool's fee is not sane");
    const inAfterFee = mulDiv(swapIn, BPS - fee, BPS);
    const quote = mulDiv(inAfterFee, rPair, rFlour + inAfterFee);
    const minOut = mulDiv(quote, 99, 100);
    System.require(minOut > 0, "too little tax waiting for a run");
    const pairBefore = this.pairBalance(t);
    const flourBefore = this.balances.get(this.contractId)!.value;
    this.giveAllowance(t.pool, swapIn);
    const s = new token.afp_swap_args();
    s.from = this.contractId;
    s.token_in = this.contractId;
    s.token_out = t.pair;
    s.amount_in = swapIn;
    s.min_out = minOut;
    s.receiver = this.contractId;
    this.callOut(t.pool, AFP_SWAP, Protobuf.encode(s, token.afp_swap_args.encode), "the swap for BUN failed");
    this.giveAllowance(t.pool, 0);
    const pairMid = this.pairBalance(t);
    System.require(pairMid >= pairBefore + minOut, "the swap gave less BUN than expected");
    const pairOut = pairMid - pairBefore;
    const flourMid = this.balances.get(this.contractId)!.value;
    System.require(flourBefore - flourMid == swapIn, "the swap took a different amount of FLOUR");

    // 2. Both halves into the pool (plus BUN the pool did not take last time). Shares go to the token, for good.
    const pairSide = pairOut + t.pair_left;
    this.giveAllowance(t.pool, flourSide);
    this.approvePair(t, pairSide);
    const add = new token.afp_add_args();
    add.from = this.contractId;
    add.token_a = p.token_a;
    add.token_b = p.token_b;
    add.amount_a = flourIsA ? flourSide : pairSide;
    add.amount_b = flourIsA ? pairSide : flourSide;
    add.min_shares = 1;
    add.shares_to = this.contractId;
    const res = this.callOut(t.pool, AFP_ADD_LIQUIDITY, Protobuf.encode(add, token.afp_add_args.encode), "adding liquidity failed");
    this.giveAllowance(t.pool, 0);
    this.approvePair(t, 0);
    const result = Protobuf.decode<token.afp_add_result>(res, token.afp_add_result.decode);
    const flourLp = flourMid - this.balances.get(this.contractId)!.value;
    const pairLp = pairMid - this.pairBalance(t);
    System.require(flourLp <= flourSide && pairLp <= pairSide, "the pool took more than offered");
    System.require(result.shares > 0, "the pool gave no shares");

    // 3. The books. FLOUR the pool did not take stays waiting; BUN it did not take is added next time.
    t.waiting -= swapIn + flourLp;
    t.pair_left = pairSide - pairLp;
    t.runs += 1;
    t.flour_swapped += swapIn;
    t.pair_bought += pairOut;
    t.lp_shares += result.shares;
    t.flour_to_lp += flourLp;
    t.pair_to_lp += pairLp;
    this.tax.put(t);

    const e = new token.run_event();
    e.caller = System.getCaller().caller;
    e.flour_swapped = swapIn;
    e.pair_out = pairOut;
    e.flour_to_lp = flourLp;
    e.pair_to_lp = pairLp;
    e.shares = result.shares;
    System.event("flour.run_event", Protobuf.encode(e, token.run_event.encode), [this.contractId]);
    return new token.empty_object();
  }

  // ---------- Owner ----------

  // The owner signed AND calls from its own transaction (a signature authorizes every contract in the transaction).
  onlyOwner(t: token.tax_info): void {
    System.require(t.owner.length > 0, "nobody owns this token any more");
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, t.owner), "call from the owner's own wallet");
    System.require(System.checkAccountAuthority(t.owner), "only the owner can do this");
  }

  set_taxes(args: token.set_taxes_args): token.empty_object {
    this.ready();
    const t = this.tax.get()!;
    this.onlyOwner(t);
    System.require(args.buy_tax_bps <= t.buy_tax_bps && args.sell_tax_bps <= t.sell_tax_bps, "taxes can only go down, never up");
    t.buy_tax_bps = args.buy_tax_bps;
    t.sell_tax_bps = args.sell_tax_bps;
    this.tax.put(t);
    const e = new token.taxes_event();
    e.buy_tax_bps = args.buy_tax_bps;
    e.sell_tax_bps = args.sell_tax_bps;
    System.event("flour.taxes_event", Protobuf.encode(e, token.taxes_event.encode), []);
    return new token.empty_object();
  }

  mark_pool(args: token.mark_args): token.empty_object {
    this.ready();
    const t = this.tax.get()!;
    this.onlyOwner(t);
    System.require(isAddress(args.pool) && !Arrays.equal(args.pool, this.contractId), "pool must be another contract's address");
    const was = this.isMarked(t, args.pool);
    System.require(was != args.marked, args.marked ? "already marked" : "not marked");
    if (args.marked) {
      System.require(t.marked.length < MAX_MARKED, "at most 10 marked pools");
      const meta = System.getContractMetadata(args.pool);
      System.require(meta != null && meta!.hash.length > 0, "only a contract (a pool) can be marked, not a wallet");
      t.marked.push(args.pool);
    } else {
      const kept: Array<Uint8Array> = [];
      for (let k = 0; k < t.marked.length; k++) if (!Arrays.equal(t.marked[k], args.pool)) kept.push(t.marked[k]);
      t.marked = kept;
    }
    this.tax.put(t);
    const e = new token.mark_event();
    e.pool = args.pool;
    e.marked = args.marked;
    System.event("flour.mark_event", Protobuf.encode(e, token.mark_event.encode), [args.pool]);
    return new token.empty_object();
  }

  set_owner(args: token.owner_args): token.empty_object {
    this.ready();
    const t = this.tax.get()!;
    this.onlyOwner(t);
    System.require(args.owner.length == 0 || isAddress(args.owner), "owner must be an address, or empty to give it up");
    System.require(!Arrays.equal(args.owner, this.contractId), "the token can not own itself");
    const e = new token.owner_event();
    e.from = t.owner;
    e.to = args.owner;
    t.owner = args.owner;
    this.tax.put(t);
    System.event("flour.owner_event", Protobuf.encode(e, token.owner_event.encode), []);
    return new token.empty_object();
  }

  // ---------- Set up ----------

  initialize(args: token.initialize_args): token.empty_object {
    const i = this.info.get()!;
    System.require(i.template.length == 0, "the token is already set up");
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the token with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(validName(args.name), "name: 1 to 32 plain letters, numbers, spaces or signs");
    System.require(validSymbol(args.symbol), "symbol: 1 to 10 capital letters A-Z or numbers");
    System.require(args.decimals <= 18, "decimals: 0 to 18");
    System.require(args.drops.length >= 1 && args.drops.length <= MAX_DROPS, "a reward token has 1 to 10 airdrops");
    for (let k = 0; k < args.drops.length; k++) {
      const d = args.drops[k];
      System.require(validDropId(d.id), "airdrop id: 1 to 24 of a-z, 0-9 and -");
      System.require(d.amount > 0, "each airdrop makes more than 0 coins");
      System.require(d.claims == 0, "a new airdrop starts with 0 claims");
      for (let j = 0; j < k; j++) System.require(args.drops[j].id != d.id, "airdrop ids must be different");
    }
    System.require(isAddress(args.owner) && !Arrays.equal(args.owner, this.contractId), "owner: another wallet's address");
    System.require(isAddress(args.pool) && !Arrays.equal(args.pool, this.contractId), "pool: the A Few Pools pool contract's address");
    System.require(isAddress(args.pair) && !Arrays.equal(args.pair, this.contractId) && !Arrays.equal(args.pair, args.pool), "pair: BUN's address");
    const poolMeta = System.getContractMetadata(args.pool);
    System.require(poolMeta != null && poolMeta!.hash.length > 0, "pool: no contract at that address");
    const pairMeta = System.getContractMetadata(args.pair);
    System.require(pairMeta != null && pairMeta!.hash.length > 0, "pair: no contract at that address");
    System.require(args.buy_tax_bps <= MAX_TAX_BPS && args.sell_tax_bps <= MAX_TAX_BPS, "a tax can be at most 10%");
    System.require(
      i.name.length == 0 && i.drops.length == 0 && i.setup_transaction.length == 0 && this.supply.get()!.value == 0 &&
      this.tax.get()!.pool.length == 0 && this.acting.get()!.token_a.length == 0 &&
      this.balances.getNext(new Uint8Array(0)) == null && this.allowances.getNext(new Uint8Array(0)) == null &&
      this.claimed.getNext(new Uint8Array(0)) == null &&
      this.balances.get(new Uint8Array(0))!.value == 0 && this.allowances.get(new Uint8Array(0))!.value == 0 &&
      !this.claimed.get(new Uint8Array(0))!.value,
      "this address already holds data from other code: set up the token on a NEW, empty account"
    );
    const n = new token.reward_info();
    n.template = TEMPLATE;
    n.name = args.name;
    n.symbol = args.symbol;
    n.decimals = args.decimals;
    n.drops = args.drops;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);

    const t = new token.tax_info();
    t.owner = args.owner;
    t.pool = args.pool;
    t.pair = args.pair;
    t.buy_tax_bps = args.buy_tax_bps;
    t.sell_tax_bps = args.sell_tax_bps;
    t.max_tax_bps = MAX_TAX_BPS;
    t.max_run_bps = MAX_RUN_BPS;
    t.marked = [args.pool];
    this.tax.put(t);
    return new token.empty_object();
  }

  // Before set up: only the new address's own key. After: only the one outside call the token is making right now
  // (to that contract and entry point, from the token itself). Never anything else: its key is useless.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type != authority.authorization_type.contract_call || args.call == null) return new authority.authorize_result(false);
    const a = this.acting.get()!;
    if (a.token_a.length == 0 || a.token_b.length != 4) return new authority.authorize_result(false);
    const c = args.call!;
    const entry: u32 = (<u32>a.token_b[0] << 24) | (<u32>a.token_b[1] << 16) | (<u32>a.token_b[2] << 8) | <u32>a.token_b[3];
    return new authority.authorize_result(
      Arrays.equal(c.contract_id, a.token_a) && c.entry_point == entry && Arrays.equal(c.caller, this.contractId)
    );
  }
}
