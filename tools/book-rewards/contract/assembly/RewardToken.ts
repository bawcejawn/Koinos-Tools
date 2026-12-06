// Koinos Tools reward token (template "koinos-tools-reward-token/1"). MIT licensed.
//
// A KCS-4 token for the picture book's coins (BUN, FLOUR). Its coins are made in ONE way only: a wallet
// claims one of the token's airdrops ("drops"). There is no other way, for anyone:
//  - The airdrops are fixed forever when the token is set up: an id, how many coins each claim makes, and
//    optionally "must already hold N of this token" and "at most N wallets". Nobody can add, change or
//    remove one later.
//  - Each wallet claims each airdrop once. The wallet itself must sign (a contract can not claim for it).
//  - There is no owner. mint always fails. Nobody can freeze, block or move anyone's coins.
//  - Supply has no cap: it grows with every claim (and falls when someone burns coins).
//  - Code locked forever: the token is uploaded with all three "authorizes" switches on, and after set up
//    authorize() refuses everything, so the key of the token's address can never upload new code or act
//    for it.
//
// Proof of a clean start (same as the other Koinos Tools templates): initialize refuses unless every
// storage space is empty (code uploaded to this address earlier could have written fake balances), and
// saves its own transaction id and block height. Pages check that transaction on the chain: exactly this
// code uploaded with all switches on, then initialize, not reverted.
//
// The KCS-4 parts (balances, allowances, events, authority checks) follow the Koinos Box token v1.1.1 by
// Julián González (MIT, @koinosbox/contracts 3.0.0), so wallets and apps read it the same way.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { token } from "./proto";

export const TEMPLATE = "koinos-tools-reward-token/1";
export const MAX_DROPS: i32 = 10;

const INFO_SPACE_ID = 0;
const SUPPLY_SPACE_ID = 1;
const BALANCES_SPACE_ID = 2;
const ALLOWANCES_SPACE_ID = 3;
const CLAIMED_SPACE_ID = 4;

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

// Airdrop ids: 1 to 24 of a-z, 0-9 and "-".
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

export class RewardToken {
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
      // Descending with no start: begin after the last spender of this owner.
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

  // ---------- Reward reads ----------

  get_reward_info(): token.reward_info {
    return this.info.get()!;
  }

  findDrop(i: token.reward_info, id: string): i32 {
    for (let k = 0; k < i.drops.length; k++) if (i.drops[k].id == id) return k;
    return -1;
  }

  // The claimed record's key: the airdrop's place in the list (one byte), then the wallet.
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

  // ---------- KCS-4 writes ----------

  // The account itself signed, or the caller has enough allowance (which is spent). Koinos Box rule.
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
    return System.checkAccountAuthority(account);
  }

  credit(to: Uint8Array, amount: u64): void {
    const b = this.balances.get(to)!;
    System.require(b.value <= u64.MAX_VALUE - amount, "balance would overflow");
    b.value += amount;
    this.balances.put(to, b);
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
    this.ready();
    System.require(isAddress(args.from) && isAddress(args.to), "from and to must be addresses");
    System.require(!Arrays.equal(args.from, args.to), "from and to must differ");
    System.require(!Arrays.equal(args.to, this.contractId), "coins sent to the token itself could never move again");
    System.require(args.value > 0, "send more than 0");
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized transfer");
    const fromBalance = this.balances.get(args.from)!;
    System.require(fromBalance.value >= args.value, "account 'from' has insufficient balance");
    fromBalance.value -= args.value;
    this.balances.put(args.from, fromBalance);
    this.credit(args.to, args.value);
    System.event("token.transfer_event", Protobuf.encode(args, token.transfer_args.encode), [args.to, args.from]);
    return new token.empty_object();
  }

  burn(args: token.burn_args): token.empty_object {
    this.ready();
    System.require(isAddress(args.from), "from must be an address");
    System.require(args.value > 0, "burn more than 0");
    System.require(this.checkAuthority(args.from, args.value), "from has not authorized burn");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "account 'from' has insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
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

  // A wallet claims an airdrop for itself, once. It must sign, and call the token straight from its own
  // transaction (or its own smart wallet): a wallet's signature authorizes every contract in the transaction it
  // signs, so without the caller check another contract in that transaction could claim in its name.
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
    this.credit(args.account, d.amount);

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

  // ---------- Set up ----------

  // Once, right after upload, in the same transaction, signed by the token address's own key.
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
    System.require(
      i.name.length == 0 && i.drops.length == 0 && i.setup_transaction.length == 0 && this.supply.get()!.value == 0 &&
      this.balances.getNext(new Uint8Array(0)) == null && this.allowances.getNext(new Uint8Array(0)) == null &&
      this.claimed.getNext(new Uint8Array(0)) == null &&
      // getNext never returns the record under the empty key, so check that key on its own.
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
    return new token.empty_object();
  }

  // Before set up: only the new address's own key (to upload and initialize). After: nothing, ever. The
  // token never calls other contracts and holds nothing of its own, so its address's key is useless.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    return new authority.authorize_result(false);
  }
}
