// Koinos Tools launch token (template "koinos-tools-launch-token/1"). MIT licensed.
//
// A KCS-4 token anyone can launch from the Koinos Tools "Launch a token" page, with honest, fixed rules
// that wallets and our scanners can read with get_token_settings:
//  - Fixed supply: every token is made once, at launch, and sent to the owner. mint always fails.
//  - Optional buy and sell tax, each at most 10% (MAX_TAX_BPS). Taxes can only go DOWN, never up.
//  - A "buy" is a transfer FROM a listed pool, a "sell" is a transfer TO a listed pool. Transfers between
//    wallets, and pool to pool (routes through several pools), are never taxed.
//  - Buy tax: the buyer receives less (the pool still sends exactly what it priced).
//    Sell tax: taken from the seller ON TOP of the amount sold, so the pool receives exactly what it
//    priced. This keeps the token working with pools that trust the amount they asked for (A Few Pools,
//    KoinDX-style routers). A seller must keep the tax amount in the wallet.
//  - The tax goes to a tax wallet, or is burned (supply falls) when no tax wallet is set.
//  - The owner can: lower taxes, list pools (contracts only), list tax-free addresses, change the tax wallet,
//    lock the code forever, hand over or give up ownership (only once the code is locked; the old owner stops
//    being tax-free). The owner can NOT: mint, raise taxes, freeze or block anyone,
//    or move anyone's tokens.
//  - Code lock: the token is uploaded with "authorizes upload" on, so the chain asks authorize() before any
//    new code. Unlocked: the token address's own key may upload new code. Locked: nobody, ever.
//
// The KCS-4 parts (balances, allowances, events, authority checks) follow the Koinos Box token v1.1.1 by
// Julián González (MIT, @koinosbox/contracts 3.0.0), so wallets and apps read it the same way.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { token } from "./proto";

export const TEMPLATE = "koinos-tools-launch-token/1";
export const MAX_TAX_BPS: u32 = 1000; // 10%
export const MAX_LIST: u32 = 50; // pools and tax-free addresses, each
const BPS: u64 = 10000;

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

    const fromPool = this.isPool(args.from);
    const toPool = this.isPool(args.to);
    let buyTax: u64 = 0;
    let sellTax: u64 = 0;
    if (!(fromPool && toPool) && !this.isExempt(args.from) && !this.isExempt(args.to)) {
      if (toPool) sellTax = taxOf(args.value, s.sell_tax_bps);
      else if (fromPool) buyTax = taxOf(args.value, s.buy_tax_bps);
    }

    System.require(this.checkAuthority(args.from, args.value), "from has not authorized transfer");

    System.require(args.value <= u64.MAX_VALUE - sellTax, "amount too large");
    const debit = args.value + sellTax;
    const fromBalance = this.balances.get(args.from)!;
    if (fromBalance.value < debit) {
      if (sellTax > 0 && fromBalance.value >= args.value) {
        System.fail("not enough tokens left to pay the sell tax: keep " + sellTax.toString() + " more (in base units) in the wallet, or sell less");
      }
      System.fail("account 'from' has insufficient balance");
    }
    fromBalance.value -= debit;
    this.balances.put(args.from, fromBalance);

    const received = args.value - buyTax;
    this.credit(args.to, received);
    this.transferEvent(args.from, args.to, received, args.memo);

    const tax = buyTax + sellTax;
    if (tax > 0) {
      const memo = buyTax > 0 ? "buy tax" : "sell tax";
      if (s.tax_to.length > 0) {
        this.credit(s.tax_to, tax);
        this.transferEvent(args.from, s.tax_to, tax, memo);
      } else {
        const supply = this.supply.get()!;
        supply.value -= tax;
        this.supply.put(supply);
        this.burnEvent(args.from, tax);
      }
    }
    return new token.empty_object();
  }

  burn(args: token.burn_args): token.empty_object {
    this.ready();
    System.require(isAddress(args.from), "from must be an address");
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

  mint(args: token.mint_args): token.empty_object {
    System.fail("this token has a fixed supply: no new tokens can ever be made");
    return new token.empty_object();
  }

  // ---------- Launch ----------

  // Once, right after upload, in the same transaction, signed by the token address's own key.
  initialize(args: token.initialize_args): token.empty_object {
    const s = this.settings.get()!;
    System.require(s.name.length == 0, "the token is already set up");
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
    // The owner is tax-free from the start, so it can add the first liquidity to a pool. It shows in
    // get_tax_exempt and the owner can remove it.
    this.exempt.put(args.owner, yes());
    s.exempt_count = 1;
    this.settings.put(s);

    const supply = new token.uint64();
    supply.value = args.supply;
    this.supply.put(supply);
    this.credit(args.owner, args.supply);
    const m = new token.mint_args();
    m.to = args.owner;
    m.value = args.supply;
    System.event("token.mint_event", Protobuf.encode(m, token.mint_args.encode), [args.owner]);
    this.flagEvent("launch_token.exempt_event", args.owner, true);
    this.settingsEvent(s);
    return new token.empty_object();
  }

  // ---------- Owner ----------

  requireOwner(): token.token_settings {
    const s = this.ready();
    System.require(s.owner.length > 0, "this token has no owner any more: its settings can never change");
    // Only the owner's own transaction (or its own smart wallet), never another contract: a wallet's
    // signature authorizes every contract in the transaction it signs, so without this a dApp the owner
    // signs for could take ownership or send the tax to itself.
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, s.owner), "the owner must call the token directly from their own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, s.owner);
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
