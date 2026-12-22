// Koinos Tools launch token (template "koinos-tools-launch-token/3"). MIT licensed.
//
// A KCS-4 token anyone can launch from the Koinos Tools "Launch a token" page, with honest rules that
// wallets and our scanners can read with get_token_settings. Every option is picked at launch, shown on
// chain, and can afterwards only move in the holders' favour:
//  - Supply: fixed (every token made at launch, mint always fails), or mintable by the owner up to a hard
//    cap until an end date. The cap and the end date can only go down; minting can never be reopened.
//    Tokens burned later never make room under the cap ("minted" counts every token ever made).
//  - Team share (optional): extra tokens held by the token's own address and unlocked bit by bit to the
//    team wallet (at least 30 days, optional cliff). Nobody can move them sooner, not even the owner.
//  - Wallet and trade limits (optional, against snipers): a buy or sell can move at most max_tx, and a
//    wallet can hold at most max_wallet. They switch off by themselves at limits_end_ms (at most 30 days
//    after launch) and can only be loosened or ended sooner. Pools and tax-free addresses skip them, and
//    max_wallet counts only plain wallets (no contract code: shared contracts hold many people's tokens).
//  - Trading start (optional): buys and sells with a listed pool open at trading_start_ms (at most 30
//    days after launch; only the owner, adding the first liquidity, can trade before). Only sooner later.
//  - Tax burn share: part of each tax can be burned instead of sent to the tax wallet. Only goes up.
//  - Logo link, website and description on chain. Name and symbol never change; edits are counted.
//  - Optional buy and sell tax, each at most 10% (MAX_TAX_BPS). Taxes can only go DOWN, never up.
//  - A "buy" is a transfer FROM a listed pool, a "sell" is a transfer TO a listed pool. Transfers between
//    wallets, and pool to pool (routes through several pools), are never taxed.
//  - Buy tax: the buyer receives less (the pool still sends exactly what it priced).
//    Sell tax: taken from the seller ON TOP of the amount sold, so the pool receives exactly what it
//    priced. This keeps the token working with pools that trust the amount they asked for (A Few Pools,
//    KoinDX-style routers). A seller must keep the tax amount in the wallet.
//  - The tax goes to a tax wallet, or is burned (supply falls) when no tax wallet is set.
//  - The owner can: lower taxes, list pools, list tax-free addresses, change the tax wallet, lock the code
//    forever, hand over or give up ownership (only once the code is locked; the old owner stops being
//    tax-free). The owner can NOT: mint, raise taxes, or move anyone's tokens.
//  - Pools: on Koinos mainnet only the A Few Pools pool contract (17JXKTCKbhAemkUnU7414frEXBj2X6DebR) and KoinDX
//    pairs (by code fingerprint) can be listed, so no owner can tax or block other contracts (shared airdrop, gift, lock or escrow contracts,
//    smart wallets: audit AB-031). On test chains any contract can be listed. A listed pool is taxed and,
//    before trading start, closed to everyone but the owner adding liquidity.
//  - Code lock: the token is uploaded with "authorizes upload" on, so the chain asks authorize() before any
//    new code. Unlocked: the token address's own key may upload new code. Locked: nobody, ever.
//  - Proof of a clean start: initialize refuses unless every list it uses is empty, so a token always starts on a
//    new address, and saves its own transaction's id and height. For a token launched
//    with its code locked, anyone can look that transaction up and see that the whole supply is the one it states.
//  - Owner actions read the settings only after the owner's authority was checked, so they always work with the
//    newest ones.
//
// The KCS-4 parts (balances, allowances, events, authority checks) follow the Koinos Box token v1.1.1 by
// Julián González (MIT, @koinosbox/contracts 3.0.0), so wallets and apps read it the same way.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { token } from "./proto";

export const TEMPLATE = "koinos-tools-launch-token/3";

// Koinos mainnet's chain id and the A Few Pools pool contract there (17JXKTCKbhAemkUnU7414frEXBj2X6DebR), as bytes.
const MAINNET_CHAIN_ID: u8[] = [18, 32, 89, 43, 241, 134, 84, 253, 7, 253, 245, 213, 0, 205, 227, 232, 64, 46, 207, 127, 129, 250, 93, 222, 143, 20, 82, 123, 8, 187, 168, 128, 95, 72];
const MAINNET_AFP_POOL: u8[] = [0, 69, 33, 34, 101, 21, 240, 11, 22, 196, 34, 190, 0, 229, 98, 140, 155, 57, 155, 158, 188, 156, 222, 195, 48];

// The code fingerprints (SHA-256) of every KoinDX pair on mainnet (664 pairs share these two codes: see
// tools/contract-audit/src/audit.js KOINDX_PAIR_CODES; a test checks both lists match).
const KOINDX_PAIR_CODE_1: u8[] = [163, 202, 113, 173, 92, 168, 1, 8, 2, 101, 174, 236, 120, 66, 161, 213, 28, 29, 34, 14, 100, 97, 199, 42, 152, 52, 79, 73, 184, 229, 165, 50];
const KOINDX_PAIR_CODE_2: u8[] = [9, 198, 132, 177, 155, 6, 117, 46, 67, 15, 167, 238, 106, 192, 107, 211, 238, 73, 50, 220, 96, 140, 176, 214, 8, 186, 66, 69, 230, 165, 84, 232];

// The 32-byte SHA-256 inside a contract's code hash (the chain may give it as a multihash: 0x12 0x20 + 32 bytes).
function sha256Of(hash: Uint8Array): Uint8Array {
  if (hash.length == 34 && hash[0] == 0x12 && hash[1] == 0x20) return hash.slice(2);
  return hash;
}

function bytesOf(a: u8[]): Uint8Array {
  const b = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) b[i] = a[i];
  return b;
}
export const MAX_TAX_BPS: u32 = 1000; // 10%
export const MAX_LIST: u32 = 50; // pools and tax-free addresses, each
const BPS: u64 = 10000;
const DAY_MS: u64 = 24 * 3600 * 1000;
export const MAX_LAUNCH_RULE_MS: u64 = 30 * DAY_MS; // limits and trading start end at most 30 days after launch
export const MIN_TEAM_VEST_MS: u64 = 30 * DAY_MS; // a team share unlocks over at least 30 days
export const MAX_FUTURE_MS: u64 = 10 * 365 * DAY_MS; // mint end and team end at most 10 years ahead
export const MIN_LIMIT_DIVISOR: u64 = 1000; // a limit is at least 0.1% of the supply

const SETTINGS_SPACE_ID = 0;
const SUPPLY_SPACE_ID = 1;
const BALANCES_SPACE_ID = 2;
const ALLOWANCES_SPACE_ID = 3;
const POOLS_SPACE_ID = 4;
const EXEMPT_SPACE_ID = 5;

// ceil(value * bps / 10000) without 128-bit math (value * bps could pass 2^64). Rounding up means
// splitting a sell into many tiny ones never skips the tax. With bps <= 1000 the tax never passes value.
export function taxOf(amount: u64, bps: u32): u64 {
  const b = bps as u64;
  const part = (amount % BPS) * b;
  return (amount / BPS) * b + part / BPS + (part % BPS > 0 ? 1 : 0);
}

function yes(): token.boole {
  const b = new token.boole();
  b.value = true;
  return b;
}

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

// True if no contract was ever uploaded to this address.
function isPlainWallet(a: Uint8Array): bool {
  const meta = System.getContractMetadata(a);
  return meta == null || meta!.hash.length == 0;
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

// A link: empty, or https:// with 1 to 200 plain signs and no spaces, quotes or angle brackets.
function validLink(t: string): bool {
  if (t.length == 0) return true;
  if (t.length > 200 || !t.startsWith("https://") || t.length < 9) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c <= 32 || c > 126 || c == 34 || c == 39 || c == 60 || c == 62 || c == 92 || c == 96) return false;
  }
  return true;
}

function validText(t: string, max: i32): bool {
  if (t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function now(): u64 {
  return System.getHeadInfo().head_block_time;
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

export class LaunchToken {
  contractId: Uint8Array = System.getContractId();

  settings: Storage.Obj<token.token_settings> = new Storage.Obj(
    this.contractId, SETTINGS_SPACE_ID, token.token_settings.decode, token.token_settings.encode, () => new token.token_settings()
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
  pools: Storage.Map<Uint8Array, token.boole> = new Storage.Map(
    this.contractId, POOLS_SPACE_ID, token.boole.decode, token.boole.encode, () => new token.boole()
  );
  exempt: Storage.Map<Uint8Array, token.boole> = new Storage.Map(
    this.contractId, EXEMPT_SPACE_ID, token.boole.decode, token.boole.encode, () => new token.boole()
  );

  ready(): token.token_settings {
    const s = this.settings.get()!;
    System.require(s.name.length > 0, "the token is not set up yet");
    return s;
  }

  // ---------- KCS-4 reads ----------

  name(): token.str { return this.wrapStr(this.ready().name); }
  symbol(): token.str { return this.wrapStr(this.ready().symbol); }

  wrapStr(v: string): token.str {
    const r = new token.str();
    r.value = v;
    return r;
  }

  decimals(): token.uint32 {
    const r = new token.uint32();
    r.value = this.ready().decimals;
    return r;
  }

  get_info(): token.info {
    const s = this.ready();
    const r = new token.info();
    r.name = s.name;
    r.symbol = s.symbol;
    r.decimals = s.decimals;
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
      // Newest-last search with no start: begin after this owner's highest possible key.
      for (let i = 25; i < 50; i++) key[i] = 0xff;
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

  // ---------- Launch template reads ----------

  get_token_settings(): token.token_settings {
    const s = this.settings.get()!;
    s.max_tax_bps = MAX_TAX_BPS;
    s.template = TEMPLATE;
    return s;
  }

  list(map: Storage.Map<Uint8Array, token.boole>, args: token.list_args): token.address_list {
    const result = new token.address_list();
    let key = args.start;
    if (key.length > 0) System.require(isAddress(key), "start must be an address");
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    for (let i: u32 = 0; i < limit; i++) {
      const next = map.getNext(key);
      if (!next) break;
      result.addresses.push(next.key!);
      key = next.key!;
    }
    return result;
  }

  get_pools(args: token.list_args): token.address_list { return this.list(this.pools, args); }
  get_tax_exempt(args: token.list_args): token.address_list { return this.list(this.exempt, args); }

  isPool(a: Uint8Array): bool { return this.pools.get(a)!.value; }
  isExempt(a: Uint8Array): bool { return this.exempt.get(a)!.value; }

  // ---------- KCS-4 writes ----------

  // The account itself signed, or the caller has enough allowance (which is spent). Koinos Box rule.
  checkAuthority(account: Uint8Array, amount: u64): bool {
    const caller = System.getCaller().caller;
    // A zero amount never rides on an allowance: otherwise any contract could make fake
    // "0 sent from <someone>" records in that wallet's history.
    if (amount > 0 && caller && caller.length > 0) {
      const key = this.allowanceKey(account, caller);
      const allowance = this.allowances.get(key)!;
      if (allowance.value >= amount) {
        allowance.value -= amount;
        this.allowances.put(key, allowance);
        return true;
      }
    }
    return System.checkAccountAuthority(account);
  }

  credit(to: Uint8Array, amount: u64): void {
    const b = this.balances.get(to)!;
    System.require(b.value <= u64.MAX_VALUE - amount, "balance would overflow");
    b.value += amount;
    this.balances.put(to, b);
  }

  transferEvent(from: Uint8Array, to: Uint8Array, amount: u64, memo: string): void {
    const e = new token.transfer_args();
    e.from = from;
    e.to = to;
    e.value = amount;
    e.memo = memo;
    System.event("token.transfer_event", Protobuf.encode(e, token.transfer_args.encode), [to, from]);
  }

  burnEvent(from: Uint8Array, amount: u64): void {
    const e = new token.burn_args();
    e.from = from;
    e.value = amount;
    System.event("token.burn_event", Protobuf.encode(e, token.burn_args.encode), [from]);
  }

  approve(args: token.approve_args): token.empty_object {
    this.ready();
    const key = this.allowanceKey(args.owner, args.spender);
    System.require(!Arrays.equal(args.owner, args.spender), "owner and spender must differ");
    System.require(!Arrays.equal(args.owner, this.contractId), "the token's own address can't approve: its team share leaves only through claim_team");
    System.require(System.checkAccountAuthority(args.owner), "approve operation not authorized");
    const a = new token.uint64();
    a.value = args.value;
    this.allowances.put(key, a);
    System.event("token.approve_event", Protobuf.encode(args, token.approve_args.encode), [args.spender, args.owner]);
    return new token.empty_object();
  }

  transfer(args: token.transfer_args): token.empty_object {
    const s = this.ready();
    System.require(isAddress(args.from) && isAddress(args.to), "from and to must be addresses");
    System.require(!Arrays.equal(args.from, args.to), "from and to must differ");
    System.require(!Arrays.equal(args.to, this.contractId), "tokens can't be sent to the token's own address");
    System.require(!Arrays.equal(args.from, this.contractId), "the team share held by the token leaves only through claim_team");

    const fromPool = this.isPool(args.from);
    const toPool = this.isPool(args.to);
    const exempt = this.isExempt(args.from) || this.isExempt(args.to);
    let buyTax: u64 = 0;
    let sellTax: u64 = 0;
    if (!(fromPool && toPool) && !exempt) {
      if (toPool) sellTax = taxOf(args.value, s.sell_tax_bps);
      else if (fromPool) buyTax = taxOf(args.value, s.buy_tax_bps);
    }
    const t = now();
    // Trading start: before it, the only pool transfer allowed is the owner sending tokens INTO a pool
    // (adding the first liquidity). Nobody, not even the owner, can buy from a pool early.
    if ((fromPool || toPool) && t < s.trading_start_ms) {
      const ownerAdds = s.owner.length > 0 && Arrays.equal(args.from, s.owner) && toPool && !fromPool;
      System.require(ownerAdds, "trading has not started yet: it opens at " + s.trading_start_ms.toString() + " (ms since 1970)");
    }
    // Launch limits, until they end. Pools and tax-free addresses skip them.
    const limited = t < s.limits_end_ms && !exempt;
    if (limited && s.max_tx > 0 && (fromPool || toPool) && !(fromPool && toPool)) {
      System.require(args.value <= s.max_tx, "this trade is over the launch limit of " + s.max_tx.toString() + " (in base units) per buy or sell");
    }

    // The balance is checked BEFORE the allowance is spent, and a refusal reverts the whole transaction (never
    // System.fail, whose writes a caller that ignores the failure would keep: audit AB-033).
    System.require(args.value <= u64.MAX_VALUE - sellTax, "amount too large");
    const debit = args.value + sellTax;
    const before = this.balances.get(args.from)!.value;
    if (before < debit) {
      if (sellTax > 0 && before >= args.value) {
        System.revert("not enough tokens left to pay the sell tax: keep " + sellTax.toString() + " more (in base units) in the wallet, or sell less");
      }
      System.revert("account 'from' has insufficient balance");
    }
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized transfer");
    // read again: checking a smart wallet's authority runs its code
    const fromBalance = this.balances.get(args.from)!;
    System.require(fromBalance.value >= debit, "account 'from' has insufficient balance");
    fromBalance.value -= debit;
    this.balances.put(args.from, fromBalance);

    const received = args.value - buyTax;
    // The wallet limit counts plain wallets only. An address holding contract code (shared escrow, lock, gift or
    // airdrop contracts, which hold many people's tokens) is never filled up by it, so nobody can block deposits
    // by sending a shared contract max_wallet (audit AB-135). Splitting across wallets got around the limit anyway.
    if (limited && s.max_wallet > 0 && !toPool && isPlainWallet(args.to)) {
      const b = this.balances.get(args.to)!.value;
      System.require(b <= s.max_wallet && received <= s.max_wallet - b, "the receiving wallet would hold more than the launch limit of " + s.max_wallet.toString() + " (in base units)");
    }
    this.credit(args.to, received);
    this.transferEvent(args.from, args.to, received, args.memo);

    const tax = buyTax + sellTax;
    if (tax > 0) {
      const memo = buyTax > 0 ? "buy tax" : "sell tax";
      // Part of the tax (or all of it, with no tax wallet) is burned; the rest goes to the tax wallet.
      const burned = s.tax_to.length == 0 ? tax : (tax / BPS) * (s.tax_burn_bps as u64) + ((tax % BPS) * (s.tax_burn_bps as u64)) / BPS;
      const kept = tax - burned;
      if (kept > 0) {
        this.credit(s.tax_to, kept);
        this.transferEvent(args.from, s.tax_to, kept, memo);
      }
      if (burned > 0) {
        const supply = this.supply.get()!;
        supply.value -= burned;
        this.supply.put(supply);
        this.burnEvent(args.from, burned);
      }
    }
    return new token.empty_object();
  }

  burn(args: token.burn_args): token.empty_object {
    this.ready();
    System.require(isAddress(args.from), "from must be an address");
    System.require(!Arrays.equal(args.from, this.contractId), "the team share held by the token can't be burned");
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized burn");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "account 'from' has insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    const supply = this.supply.get()!;
    supply.value -= args.value;
    this.supply.put(supply);
    this.burnEvent(args.from, args.value);
    return new token.empty_object();
  }

  // Only for a token launched mintable: the owner, up to the cap, before the end date. A fixed-supply
  // token (mint_cap 0) refuses forever.
  mint(args: token.mint_args): token.empty_object {
    const r = this.ready();
    System.require(r.mint_cap > 0, "this token has a fixed supply: no new tokens can ever be made");
    const s = this.requireOwner();
    System.require(now() < s.mint_end_ms, "minting has ended for good: no new tokens can ever be made");
    System.require(isAddress(args.to), "to must be an address");
    System.require(!Arrays.equal(args.to, this.contractId), "tokens can't be made for the token's own address");
    System.require(args.value > 0, "the amount must be more than 0");
    System.require(s.minted <= s.mint_cap && args.value <= s.mint_cap - s.minted, "that would pass the mint cap of " + s.mint_cap.toString() + " (in base units)");
    s.minted += args.value;
    this.settings.put(s);
    const supply = this.supply.get()!;
    supply.value += args.value;
    this.supply.put(supply);
    this.credit(args.to, args.value);
    System.event("token.mint_event", Protobuf.encode(args, token.mint_args.encode), [args.to]);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  // ---------- Launch ----------

  // Once, right after upload, in the same transaction, signed by the token address's own key.
  initialize(args: token.initialize_args): token.empty_object {
    System.require(this.settings.get()!.name.length == 0, "the token is already set up");
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(meta != null && meta!.authorizes_upload_contract, "upload the token with 'authorizes upload' on, so the code lock can work");

    System.require(validName(args.name), "name: 1 to 32 plain letters, numbers, spaces or signs");
    System.require(validSymbol(args.symbol), "symbol: 1 to 10 capital letters A-Z or numbers");
    System.require(args.decimals <= 18, "decimals: 0 to 18");
    System.require(args.supply > 0, "supply must be more than 0");
    System.require(isAddress(args.owner), "owner must be an address");
    System.require(args.buy_tax_bps <= MAX_TAX_BPS && args.sell_tax_bps <= MAX_TAX_BPS, "a tax can be at most 10%");
    System.require(args.tax_to.length == 0 || isAddress(args.tax_to), "tax wallet must be an address, or empty to burn the tax");
    System.require(!Arrays.equal(args.tax_to, this.contractId), "the tax wallet must be another wallet, not the token address");
    System.require(!Arrays.equal(args.owner, this.contractId), "the owner must be another wallet, not the token address");
    // Nothing may be left from other code: no balance, allowance, pool, tax-free address or supply.
    const empty = new Uint8Array(0);
    System.require(
      this.settings.get()!.setup_transaction.length == 0 && this.supply.get()!.value == 0 && this.balances.getNext(empty) == null &&
      this.allowances.getNext(empty) == null && this.pools.getNext(empty) == null && this.exempt.getNext(empty) == null,
      "this address already holds data from other code: launch the token on a NEW, empty account"
    );

    const t = now();
    System.require(args.tax_burn_bps <= 10000, "tax burn share: 0% to 100%");
    // Team share: vests to the team wallet over at least 30 days.
    if (args.team_amount > 0) {
      System.require(isAddress(args.team_wallet) && !Arrays.equal(args.team_wallet, this.contractId), "team wallet must be another wallet's address");
      System.require(args.team_end_ms > t && args.team_end_ms - t >= MIN_TEAM_VEST_MS, "a team share must unlock over at least 30 days");
      System.require(args.team_end_ms - t <= MAX_FUTURE_MS, "a team share must be fully unlocked within 10 years");
      System.require(args.team_cliff_ms == 0 || (args.team_cliff_ms >= t && args.team_cliff_ms <= args.team_end_ms), "the team cliff must be between launch and the end date");
    } else {
      System.require(args.team_wallet.length == 0 && args.team_cliff_ms == 0 && args.team_end_ms == 0, "no team share: leave the team wallet and dates empty");
    }
    System.require(args.supply <= u64.MAX_VALUE - args.team_amount, "supply plus team share is more than a Koinos token can hold");
    const total = args.supply + args.team_amount;
    // Mintable: a hard cap and an end date, both set now.
    if (args.mint_cap > 0) {
      System.require(args.mint_cap >= total, "the mint cap must be at least the supply made at launch");
      System.require(args.mint_end_ms > t && args.mint_end_ms - t <= MAX_FUTURE_MS, "minting must end within 10 years");
    } else {
      System.require(args.mint_end_ms == 0, "a fixed supply has no mint end date");
    }
    // Launch limits: each at least 0.1% of the supply, ending within 30 days.
    const minLimit = total / MIN_LIMIT_DIVISOR;
    System.require(args.max_wallet == 0 || args.max_wallet >= minLimit, "the wallet limit must be at least 0.1% of the supply");
    System.require(args.max_tx == 0 || args.max_tx >= minLimit, "the trade limit must be at least 0.1% of the supply");
    if (args.max_wallet > 0 || args.max_tx > 0) {
      System.require(args.limits_end_ms > t && args.limits_end_ms - t <= MAX_LAUNCH_RULE_MS, "the limits must end within 30 days of launch");
    } else {
      System.require(args.limits_end_ms == 0, "no limits: leave their end date empty");
    }
    System.require(args.trading_start_ms == 0 || args.trading_start_ms <= t + MAX_LAUNCH_RULE_MS, "trading must open within 30 days of launch");
    System.require(validLink(args.logo_url) && validLink(args.website), "links must start with https:// and have no spaces or quotes (at most 200 signs)");
    System.require(validText(args.description, 280), "description: at most 280 plain letters, numbers, spaces or signs");

    // A new record, so nothing from before is kept.
    const s = new token.token_settings();
    s.name = args.name;
    s.symbol = args.symbol;
    s.decimals = args.decimals;
    s.owner = args.owner;
    s.buy_tax_bps = args.buy_tax_bps;
    s.sell_tax_bps = args.sell_tax_bps;
    s.tax_to = args.tax_to;
    s.code_locked = args.lock_code;
    s.initial_supply = args.supply;
    s.template = TEMPLATE;
    s.max_tax_bps = MAX_TAX_BPS;
    s.mint_cap = args.mint_cap;
    s.minted = total;
    s.mint_end_ms = args.mint_end_ms;
    s.tax_burn_bps = args.tax_burn_bps;
    s.max_wallet = args.max_wallet;
    s.max_tx = args.max_tx;
    s.limits_end_ms = args.limits_end_ms;
    s.trading_start_ms = args.trading_start_ms > t ? args.trading_start_ms : 0;
    s.team_wallet = args.team_wallet;
    s.team_amount = args.team_amount;
    s.team_start_ms = args.team_amount > 0 ? t : 0;
    s.team_cliff_ms = args.team_amount > 0 ? (args.team_cliff_ms == 0 ? t : args.team_cliff_ms) : 0;
    s.team_end_ms = args.team_end_ms;
    s.logo_url = args.logo_url;
    s.website = args.website;
    s.description = args.description;
    s.launched_ms = t;
    s.setup_transaction = System.getTransactionField("id")!.bytes_value;
    s.setup_height = System.getHeadInfo().head_topology!.height;
    // The owner is tax-free from the start, so it can add the first liquidity to a pool. It shows in
    // get_tax_exempt and the owner can remove it.
    this.exempt.put(args.owner, yes());
    s.exempt_count = 1;
    this.settings.put(s);

    const supply = new token.uint64();
    supply.value = total;
    this.supply.put(supply);
    this.credit(args.owner, args.supply);
    const m = new token.mint_args();
    m.to = args.owner;
    m.value = args.supply;
    System.event("token.mint_event", Protobuf.encode(m, token.mint_args.encode), [args.owner]);
    if (args.team_amount > 0) {
      // Held by the token's own address, so balance_of(token) shows what is still locked for the team.
      this.credit(this.contractId, args.team_amount);
      const tm = new token.mint_args();
      tm.to = this.contractId;
      tm.value = args.team_amount;
      System.event("token.mint_event", Protobuf.encode(tm, token.mint_args.encode), [this.contractId]);
    }
    this.flagEvent("launch_token.exempt_event", args.owner, true);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  // ---------- Owner ----------

  requireOwner(): token.token_settings {
    const owner = this.ready().owner;
    System.require(owner.length > 0, "this token has no owner any more: its settings can never change");
    // Only the owner's own transaction (or its own smart wallet), never another contract: a wallet's
    // signature authorizes every contract in the transaction it signs, so without this a dApp the owner
    // signs for could take ownership or send the tax to itself.
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, owner), "the owner must call the token directly from their own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, owner);
    // Read after the authority check, so the newest settings are always the ones used.
    const s = this.ready();
    System.require(Arrays.equal(s.owner, owner), "the owner changed while this ran: nothing was done");
    return s;
  }

  settingsEvent(s: token.token_settings): void {
    System.event("launch_token.settings_event", Protobuf.encode(s, token.token_settings.encode), [this.contractId]);
  }

  flagEvent(name: string, address: Uint8Array, enabled: bool): void {
    const e = new token.address_flag_args();
    e.address = address;
    e.enabled = enabled;
    System.event(name, Protobuf.encode(e, token.address_flag_args.encode), [address]);
  }

  set_taxes(args: token.set_taxes_args): token.empty_object {
    const s = this.requireOwner();
    System.require(args.buy_tax_bps <= s.buy_tax_bps && args.sell_tax_bps <= s.sell_tax_bps, "taxes can only go down, never up");
    s.buy_tax_bps = args.buy_tax_bps;
    s.sell_tax_bps = args.sell_tax_bps;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  setFlag(map: Storage.Map<Uint8Array, token.boole>, args: token.address_flag_args, isPools: bool): token.empty_object {
    const s = this.requireOwner();
    System.require(isAddress(args.address), "address must be an address");
    System.require(!Arrays.equal(args.address, this.contractId), "the token address itself can't be listed");
    const was = map.get(args.address)!.value;
    if (was == args.enabled) return new token.empty_object();
    let count = isPools ? s.pool_count : s.exempt_count;
    if (args.enabled) {
      System.require(count < MAX_LIST, "the list is full (50 addresses): remove one first");
      // A pool is a contract. This keeps the owner from taxing ordinary wallets by calling them pools (a smart
      // wallet also holds code, so the marked list stays public in get_pools for anyone to check).
      if (isPools) {
        const meta = System.getContractMetadata(args.address);
        System.require(meta != null && meta!.hash.length > 0, "only a contract (a pool) can be marked as a pool, not a wallet");
        if (Arrays.equal(System.getChainId(), bytesOf(MAINNET_CHAIN_ID))) {
          const code = sha256Of(meta!.hash);
          System.require(
            Arrays.equal(args.address, bytesOf(MAINNET_AFP_POOL)) || Arrays.equal(code, bytesOf(KOINDX_PAIR_CODE_1)) || Arrays.equal(code, bytesOf(KOINDX_PAIR_CODE_2)),
            "on mainnet only the A Few Pools pool contract (17JXKTCKbhAemkUnU7414frEXBj2X6DebR) or a KoinDX pair can be marked as a pool"
          );
        }
      }
      map.put(args.address, yes());
      count += 1;
    } else {
      map.remove(args.address);
      count -= 1;
    }
    if (isPools) s.pool_count = count;
    else s.exempt_count = count;
    this.settings.put(s);
    this.flagEvent(isPools ? "launch_token.pool_event" : "launch_token.exempt_event", args.address, args.enabled);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  set_pool(args: token.address_flag_args): token.empty_object { return this.setFlag(this.pools, args, true); }
  set_tax_exempt(args: token.address_flag_args): token.empty_object { return this.setFlag(this.exempt, args, false); }

  set_tax_to(args: token.address_args): token.empty_object {
    const s = this.requireOwner();
    System.require(args.address.length == 0 || isAddress(args.address), "tax wallet must be an address, or empty to burn the tax");
    System.require(!Arrays.equal(args.address, this.contractId), "the tax wallet must be another wallet, not the token address");
    s.tax_to = args.address;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  lock_code(): token.empty_object {
    const s = this.requireOwner();
    System.require(!s.code_locked, "the code is already locked");
    s.code_locked = true;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  transfer_ownership(args: token.address_args): token.empty_object {
    const s = this.requireOwner();
    System.require(args.address.length == 0 || isAddress(args.address), "new owner must be an address, or empty to give up ownership");
    System.require(!Arrays.equal(args.address, this.contractId), "the owner must be another wallet, not the token address");
    // Without an owner nobody could lock the code any more, so the token would stay changeable forever.
    System.require(args.address.length > 0 || s.code_locked, "lock the code before giving up ownership");
    // The old owner stops being tax-free: that was for launching, not for keeping.
    if (this.exempt.get(s.owner)!.value) {
      this.exempt.remove(s.owner);
      s.exempt_count -= 1;
      this.flagEvent("launch_token.exempt_event", s.owner, false);
    }
    s.owner = args.address;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  // ---------- Team share ----------

  teamVested(s: token.token_settings, t: u64): u64 {
    if (s.team_amount == 0 || t < s.team_cliff_ms) return 0;
    if (t >= s.team_end_ms) return s.team_amount;
    return u128.muldiv(u128.fromU64(s.team_amount), u128.fromU64(t - s.team_start_ms), u128.fromU64(s.team_end_ms - s.team_start_ms)).toU64();
  }

  // Anyone may ask: the unlocked part always goes to the team wallet, never anywhere else.
  claim_team(): token.uint64 {
    const s = this.ready();
    const vested = this.teamVested(s, now());
    System.require(vested > s.team_claimed, "no team tokens have unlocked yet, or they were all claimed");
    const amount = vested - s.team_claimed;
    s.team_claimed = vested;
    this.settings.put(s);
    const held = this.balances.get(this.contractId)!;
    System.require(held.value >= amount, "the team share held by the token is wrong");
    held.value -= amount;
    this.balances.put(this.contractId, held);
    this.credit(s.team_wallet, amount);
    this.transferEvent(this.contractId, s.team_wallet, amount, "team share unlocked");
    this.settingsEvent(s);
    const r = new token.uint64();
    r.value = amount;
    return r;
  }

  // ---------- Owner: options that only move in the holders' favour ----------

  limit_minting(args: token.limit_minting_args): token.empty_object {
    const s = this.requireOwner();
    System.require(s.mint_cap > 0, "this token has a fixed supply already");
    System.require(args.mint_cap <= s.mint_cap && args.mint_cap >= s.minted, "the mint cap can only go down, and not below what was already made");
    System.require(args.mint_end_ms <= s.mint_end_ms, "minting can only end sooner, never later");
    s.mint_cap = args.mint_cap;
    s.mint_end_ms = args.mint_cap == s.minted ? (now() < args.mint_end_ms ? now() : args.mint_end_ms) : args.mint_end_ms;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  set_tax_burn(args: token.tax_burn_args): token.empty_object {
    const s = this.requireOwner();
    System.require(args.tax_burn_bps <= 10000 && args.tax_burn_bps >= s.tax_burn_bps, "the burned share of the tax can only go up, to at most 100%");
    s.tax_burn_bps = args.tax_burn_bps;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  loosen_limits(args: token.limits_args): token.empty_object {
    const s = this.requireOwner();
    // 0 means no limit, the loosest of all.
    System.require(s.max_wallet == 0 ? args.max_wallet == 0 : (args.max_wallet == 0 || args.max_wallet >= s.max_wallet), "the wallet limit can only go up or be removed");
    System.require(s.max_tx == 0 ? args.max_tx == 0 : (args.max_tx == 0 || args.max_tx >= s.max_tx), "the trade limit can only go up or be removed");
    System.require(args.limits_end_ms <= s.limits_end_ms, "the limits can only end sooner, never later");
    s.max_wallet = args.max_wallet;
    s.max_tx = args.max_tx;
    s.limits_end_ms = args.max_wallet == 0 && args.max_tx == 0 ? 0 : args.limits_end_ms;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  set_trading_start(args: token.time_args): token.empty_object {
    const s = this.requireOwner();
    System.require(s.trading_start_ms > 0 && args.time_ms <= s.trading_start_ms, "trading can only open sooner, never later");
    s.trading_start_ms = args.time_ms > now() ? args.time_ms : 0;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  set_metadata(args: token.metadata_args): token.empty_object {
    const s = this.requireOwner();
    System.require(validLink(args.logo_url) && validLink(args.website), "links must start with https:// and have no spaces or quotes (at most 200 signs)");
    System.require(validText(args.description, 280), "description: at most 280 plain letters, numbers, spaces or signs");
    System.require(s.metadata_changes < 1000, "the description was changed too many times");
    s.logo_url = args.logo_url;
    s.website = args.website;
    s.description = args.description;
    s.metadata_changes += 1;
    this.settings.put(s);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  // ---------- Who may upload new code ----------

  // The chain calls this before new code is uploaded to the token's address (the token is uploaded with
  // "authorizes upload" on). Locked: never. Unlocked: only with the token address's own signature.
  // Other kinds of check (not switched on at upload) also need the token address's own signature.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_upload) {
      const s = this.settings.get()!;
      if (s.code_locked) return new authority.authorize_result(false);
    }
    return new authority.authorize_result(isSignedBy(this.contractId));
  }
}
