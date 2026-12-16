// Koinos Tools gift links (template "koinos-tools-gifts/2"). MIT licensed.
//
// Give tokens to someone whose wallet you don't know yet, with a link:
//  - The GIVER puts tokens in a gift (create). The gift is locked to a one-time "gift key": the giver's page
//    makes that key and puts it only in the gift link, never on the chain. The chain keeps just its address
//    (claim_key). The key signs the gift it is put on (key_proof), and each key opens one gift, ever, so
//    nobody can attach a decoy gift (say, a fake token) to someone else's link.
//  - Whoever holds the link picks a wallet and signs "send gift N to wallet W" with the gift key (claim). The
//    contract checks that signature and sends the tokens to W, and only to W. Anyone may send the claim
//    transaction (and pay its Mana), but nobody who sees it on its way can change the wallet: the signature
//    covers it. The signed text also names this chain and this contract, so it can't be replayed elsewhere.
//  - Until it is claimed, the giver can take the gift back at any time (take_back). After it expires it can no
//    longer be claimed, and ANYONE can send it back to the giver, so tokens never get stuck.
//  - Tokens only ever go to the gift's own giver or to the wallet the gift key signed for. There is no owner,
//    no fee and no pause. authorize() refuses every transaction signed with the contract key, and only this
//    contract's own code can move the tokens it holds.
//  - UPGRADES (Carl, 2026-12-16): the code can change only by the shared upgrade rule (Upgrade.ts): the upgrade
//    wallet set at set up announces the new code's sha256 on chain, and only that code, only after a 2-day notice,
//    can be uploaded. Set up with no upgrade wallet, the code is sealed for good. get_upgrade shows it all.
//  - Tokens that charge a fee on transfers (so less arrives than was sent) are refused, so every gift is
//    always fully backed.
//  - THE GIFT PAYS ITS OWN CLAIM'S MANA (Carl, 2026-12-06: receiving a gift must not need KOIN; the sender pays).
//    The giver may add a little KOIN to the gift (mana_koin). Then the claim transaction can name THIS contract
//    as its payer and the gift key's address as its payee, signed only by the gift key, so a friend with no KOIN
//    and no wallet app claims with just the link. Before paying, the chain asks authorize (transaction_application)
//    and it says yes only when ALL of these hold (paysFor):
//      - exactly one operation: claim on this contract, nothing padded, for an open, unexpired gift with mana_koin,
//        whose key is the payee, with a valid gift key signature (so the claim will work);
//      - the transaction's only signature is the payee's, and the payee is a plain wallet (no code);
//      - the Mana limit is between min_rc and the smaller of max_rc and the gift's mana_koin, so a gift never
//        spends more Mana than the KOIN its giver added;
//      - it is the gift key's FIRST transaction ever (chain nonce 0, transaction nonce 1): one paid try per gift;
//      - the transaction is byte for byte what its fields encode to, under 1 KB.
//    KOIN spent as Mana can't be moved until it refills (the KOIN contract checks), so the mana_koin of a gift
//    whose key tried a paid claim STAYS in this contract for good, as Mana. That keeps every other gift fully
//    payable: Mana used never exceeds the KOIN kept for it. Unused, it goes back to the giver.
//  - Set up once (initialize, in the upload transaction, signed by the contract's own key): the KOIN contract's
//    address and the upgrade wallet (or none). Before that only that key counts; after it, the key counts for nothing.
//
// Safety patterns (reentrancy lock, authorize that allows only the contract's own calls, upload refused,
// checked token calls) are the Koinos Tools escrow's, which follow the A Few Pools pool and votes contracts by
// Carl (bawcejawn), released by him under MIT for Koinos Tools.

import { System, Storage, Protobuf, Arrays, Crypto, authority, value, protocol, system_calls, system_call_ids } from "@koinos/sdk-as";
import { env } from "@koinos/sdk-as/assembly/env";
import { gifts } from "./proto";
import { Upgrade } from "./Upgrade";

export const TEMPLATE = "koinos-tools-gifts/2";

const OPEN: u32 = 1;
const CLAIMED: u32 = 2;
const RETURNED: u32 = 3;

const MAX_DAYS: u32 = 366;
const DAY_MS: u64 = 24 * 3600 * 1000;
const MAX_LIST: u32 = 50;
const MAX_NOTE: i32 = 100;

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;
const SYMBOL: u32 = 0xb76a7ca1;
const DECIMALS: u32 = 0xee80fd2f;
const CLAIM: u32 = 0xdd1b3c31;

// A claim the gift pays for: its Mana limit must be in [MIN_RC, min(MAX_RC, the gift's mana_koin)]. MIN_RC keeps a
// paid claim from running out of Mana and failing (measured on a local chain: see tools/gift-links/README.md).
export const MIN_RC: u64 = 10_000_000;
export const MAX_RC: u64 = 50_000_000;
// The least KOIN (base units) a giver adds so the gift pays its claim: 0.2 KOIN (a claim used about 6 million Mana
// = 0.06 KOIN on a local chain; mainnet prices move, so there is room).
export const MIN_MANA_KOIN: u64 = 20_000_000;

const GIFTS_SPACE_ID = 0;   // id (8 bytes, big endian) -> gift
const COUNT_SPACE_ID = 1;   // number of gifts made
const ACCOUNT_SPACE_ID = 2; // account (25 bytes) + id -> nothing (an index: gifts an account gave or claimed, and each gift by its key's address)
const LOCK_SPACE_ID = 3;    // the transaction changing a gift (no reentry; see txId)
const KEYS_SPACE_ID = 4;    // claim_key (25 bytes) -> gift id: each gift key opens one gift, ever
const SETUP_SPACE_ID = 5;   // the set-up record (koin, set-up proof)

// The texts the gift key signs start with these. Claim: then chain id, contract, gift id, wallet.
// Create: then chain id, contract, giver, token, amount, expires.
const DOMAIN = "koinos-tools-gift/1 claim";
const CREATE_DOMAIN = "koinos-tools-gift/1 create";

function u64Bytes(v: u64): Uint8Array {
  return idKey(v);
}

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

// A Koinos address whose last 4 bytes are its checksum (the first 4 bytes of sha256(sha256(first 21 bytes))), so a
// mistyped address, which nobody can own, never receives a gift.
function isChecksumAddress(a: Uint8Array): bool {
  if (!isAddress(a)) return false;
  const h1 = System.hash(Crypto.multicodec.sha2_256, a.slice(0, 21))!;
  const h2 = System.hash(Crypto.multicodec.sha2_256, h1.slice(2))!;
  for (let i = 0; i < 4; i++) if (h2[2 + i] != a[21 + i]) return false;
  return true;
}

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

function keyId(k: Uint8Array, at: i32): u64 {
  let v: u64 = 0;
  for (let i = 0; i < 8; i++) v = (v << 8) | u64(k[at + i]);
  return v;
}

function accountKey(account: Uint8Array, id: u64): Uint8Array {
  const k = new Uint8Array(33);
  k.set(account, 0);
  k.set(idKey(id), 25);
  return k;
}

// True if the transaction carries a signature by `address` (Koinos Box System2.isSignedBy, MIT; as in the book sponsor).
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

function nonceValue(bytes: Uint8Array | null): u64 {
  if (bytes == null || bytes.length == 0) return 0;
  return Protobuf.decode<value.value_type>(bytes, value.value_type.decode).uint64_value;
}

// The nonce exactly as protobuf writes a uint64 value_type (no padding the payer would be charged for).
function canonicalNonce(bytes: Uint8Array): bool {
  if (bytes.length < 2 || bytes.length > 11) return false;
  const v = Protobuf.decode<value.value_type>(bytes, value.value_type.decode);
  return Arrays.equal(Protobuf.encode(v, value.value_type.encode), bytes);
}

// The transaction as the chain holds it must be exactly what its decoded form encodes to (no padding anywhere: the
// chain charges every byte to the payer). Read raw with the get_transaction system call; over 1 KB is refused
// (a claim is about 350 bytes). Same check as the book sponsor.
const RAW_TX = new Uint8Array(1024);
const RAW_LEN = new Uint32Array(1);
function transactionIsExact(tx: protocol.transaction): bool {
  const args = Protobuf.encode(new system_calls.get_transaction_arguments(), system_calls.get_transaction_arguments.encode);
  const code = env.invokeSystemCall(
    system_call_ids.system_call_id.get_transaction, RAW_TX.dataStart as u32, RAW_TX.length, args.dataStart as u32, args.byteLength,
    RAW_LEN.dataStart as u32
  );
  if (code != 0 || RAW_LEN[0] > <u32>RAW_TX.length) return false;
  const r = new system_calls.get_transaction_result();
  r.value = tx;
  return Arrays.equal(Protobuf.encode(r, system_calls.get_transaction_result.encode), RAW_TX.slice(0, RAW_LEN[0]));
}

function validNote(n: string): bool {
  if (n.length > MAX_NOTE) return false;
  for (let i = 0; i < n.length; i++) {
    const c = n.charCodeAt(i);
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

// Koinos mainnet's chain id and the KOIN contract there (19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK), as bytes.
const MAINNET_CHAIN_ID: u8[] = [18, 32, 89, 43, 241, 134, 84, 253, 7, 253, 245, 213, 0, 205, 227, 232, 64, 46, 207, 127, 129, 250, 93, 222, 143, 20, 82, 123, 8, 187, 168, 128, 95, 72];
const MAINNET_KOIN: u8[] = [0, 90, 177, 187, 14, 235, 98, 80, 132, 183, 129, 140, 163, 207, 205, 154, 24, 51, 103, 55, 190, 165, 250, 242, 192];

function bytesOf(a: u8[]): Uint8Array {
  const b = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) b[i] = a[i];
  return b;
}

export class Gifts {
  contractId: Uint8Array = System.getContractId();
  upgrade: Upgrade = new Upgrade(this.contractId);

  gifts: Storage.Map<Uint8Array, gifts.gift> = new Storage.Map(
    this.contractId, GIFTS_SPACE_ID, gifts.gift.decode, gifts.gift.encode, () => new gifts.gift()
  );
  count: Storage.Obj<gifts.uint64> = new Storage.Obj(
    this.contractId, COUNT_SPACE_ID, gifts.uint64.decode, gifts.uint64.encode, () => new gifts.uint64()
  );
  accounts: Storage.Map<Uint8Array, gifts.empty_object> = new Storage.Map(
    this.contractId, ACCOUNT_SPACE_ID, gifts.empty_object.decode, gifts.empty_object.encode, () => new gifts.empty_object()
  );
  lock: Storage.Obj<gifts.busy_lock> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, gifts.busy_lock.decode, gifts.busy_lock.encode, () => new gifts.busy_lock()
  );
  keys: Storage.Map<Uint8Array, gifts.uint64> = new Storage.Map(
    this.contractId, KEYS_SPACE_ID, gifts.uint64.decode, gifts.uint64.encode, () => new gifts.uint64()
  );
  setup: Storage.Obj<gifts.info> = new Storage.Obj(
    this.contractId, SETUP_SPACE_ID, gifts.info.decode, gifts.info.encode, () => new gifts.info()
  );

  _koin(): Uint8Array {
    const k = this.setup.get()!.koin;
    System.require(k.length == 25, "the gift contract is not set up yet");
    return k;
  }

  // Did a paid claim (this contract as payer) try to use this gift's KOIN? Then it stays here as Mana. The gift
  // key signs nothing else the gift pays for, and its first transaction is the only one the gift pays for.
  _manaTried(g: gifts.gift): bool {
    return g.mana_koin > 0 && nonceValue(System.getAccountNonce(g.claim_key)) > 0;
  }

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    // nothing runs before initialize proved the address started empty (AB-125)
    System.require(this.setup.get()!.setup_transaction.length > 0, "this gift contract was never set up: don't use it");
    const id = txId();
    System.require(!Arrays.equal(this.lock.get()!.transaction, id), "busy: try again");
    const l = new gifts.busy_lock();
    l.transaction = id;
    this.lock.put(l);
  }

  _exit(): void {
    this.lock.remove();
  }

  // The chain's authority check passes for ANY contract running inside a transaction the account signed, so a
  // contract the person called for something else could act for them here. Allow only a direct call (no calling
  // contract) or a call by the account itself (a smart wallet).
  _requireAuthority(account: Uint8Array, who: string): void {
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, account), "the " + who + " must call this directly, not through another contract");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, account), "not signed by the " + who);
  }

  _balance(token: Uint8Array): u64 {
    const a = new gifts.balance_of_args();
    a.owner = this.contractId;
    const res = System.call(token, BALANCE_OF, Protobuf.encode(a, gifts.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read a token balance: is it a token?");
    return Protobuf.decode<gifts.uint64>(res.res.object!, gifts.uint64.decode).value;
  }

  _send(token: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new gifts.transfer_args();
    t.from = from;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER, Protobuf.encode(t, gifts.transfer_args.encode));
    if (res.code != 0) {
      const msg = res.res.error && res.res.error!.message ? res.res.error!.message : "refused";
      System.revert("token transfer failed (the token says: " + msg + ")");
    }
  }

  // Tokens in: exactly `amount` must arrive (tokens that keep a fee are refused).
  _pull(token: Uint8Array, from: Uint8Array, amount: u64): void {
    const before = this._balance(token);
    this._send(token, from, this.contractId, amount);
    const after = this._balance(token);
    System.require(after >= before && after - before == amount, "this token did not deliver the full amount (a fee or tax on transfers?): it can't be used here");
  }

  // Tokens out: exactly `amount` must leave this contract (protects every other gift in the same token).
  _push(token: Uint8Array, to: Uint8Array, amount: u64): void {
    const before = this._balance(token);
    this._send(token, this.contractId, to, amount);
    const after = this._balance(token);
    System.require(before >= amount && after == before - amount, "the token took more than the amount sent");
  }

  _get(id: u64): gifts.gift {
    const g = this.gifts.get(idKey(id))!;
    System.require(g.id != 0 && g.id == id, "no gift with that number");
    return g;
  }

  _index(account: Uint8Array, id: u64): void {
    this.accounts.put(accountKey(account, id), new gifts.empty_object());
  }

  _event(name: string, g: gifts.gift): void {
    const impacted: Uint8Array[] = [g.giver];
    if (g.claimed_by.length > 0 && !Arrays.equal(g.claimed_by, g.giver)) impacted.push(g.claimed_by);
    System.event(name, Protobuf.encode(g, gifts.gift.encode), impacted);
  }

  // What the gift key signs: sha256(DOMAIN, chain id, this contract, gift id (8 bytes, big endian), wallet).
  // Returned as a multihash, the form recoverPublicKey takes (like a transaction id).
  _claimDigest(id: u64, to: Uint8Array): Uint8Array {
    const domain = Uint8Array.wrap(String.UTF8.encode(DOMAIN));
    const chain = System.getChainId();
    const msg = new Uint8Array(domain.length + chain.length + 25 + 8 + 25);
    let at = 0;
    msg.set(domain, at); at += domain.length;
    msg.set(chain, at); at += chain.length;
    msg.set(this.contractId, at); at += 25;
    msg.set(idKey(id), at); at += 8;
    msg.set(to, at);
    return System.hash(Crypto.multicodec.sha2_256, msg)!;
  }

  // What the gift key signs to put a gift on it: sha256(CREATE_DOMAIN, chain id, this contract, giver, token,
  // amount and expires (8 bytes each, big endian)), as a multihash.
  _createDigest(giver: Uint8Array, token: Uint8Array, amount: u64, expires: u64): Uint8Array {
    const domain = Uint8Array.wrap(String.UTF8.encode(CREATE_DOMAIN));
    const chain = System.getChainId();
    const msg = new Uint8Array(domain.length + chain.length + 25 + 25 + 25 + 8 + 8);
    let at = 0;
    msg.set(domain, at); at += domain.length;
    msg.set(chain, at); at += chain.length;
    msg.set(this.contractId, at); at += 25;
    msg.set(giver, at); at += 25;
    msg.set(token, at); at += 25;
    msg.set(u64Bytes(amount), at); at += 8;
    msg.set(u64Bytes(expires), at);
    return System.hash(Crypto.multicodec.sha2_256, msg)!;
  }

  // True if `signature` is `key`'s signature of `digest`. A malformed signature is simply not a match.
  _signedBy(signature: Uint8Array, digest: Uint8Array, key: Uint8Array): bool {
    if (signature.length != 65) return false;
    const pub = System.recoverPublicKey(signature, digest);
    return pub != null && Arrays.equal(Crypto.addressFromPublicKey(pub!), key);
  }

  // ---------- reads ----------

  get_info(): gifts.info {
    const r = new gifts.info();
    const s = this.setup.get()!;
    r.template = TEMPLATE;
    r.gift_count = this.count.get()!.value;
    r.max_days = MAX_DAYS;
    r.koin = s.koin;
    r.min_rc = MIN_RC;
    r.max_rc = MAX_RC;
    r.min_mana_koin = MIN_MANA_KOIN;
    r.setup_transaction = s.setup_transaction;
    r.setup_height = s.setup_height;
    return r;
  }

  get_gift(args: gifts.gift_id_args): gifts.gift {
    return this._get(args.id);
  }

  // The gift a link's key opens, straight from the key's record: gifts claimed TO the key's address can't push
  // it out of view (audit AB-015). An empty gift (id 0) when the key never made one.
  get_gift_by_key(args: gifts.key_args): gifts.gift {
    const id = this.keys.get(args.key)!.value;
    if (id == 0) return new gifts.gift();
    return this._get(id);
  }

  get_gifts(args: gifts.list_args): gifts.gifts {
    const out = new gifts.gifts();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    const count = this.count.get()!.value;
    if (count == 0) return out;
    let id: u64 = args.start;
    if (id == 0) id = args.descending ? count : 1;
    if (args.descending && id > count) id = count;
    while (id >= 1 && id <= count && u32(out.gifts.length) < limit) {
      out.gifts.push(this.gifts.get(idKey(id))!);
      if (args.descending) id -= 1; else id += 1;
    }
    return out;
  }

  get_account_gifts(args: gifts.account_list_args): gifts.gifts {
    System.require(isAddress(args.account), "account must be a Koinos address");
    const out = new gifts.gifts();
    const limit = args.limit == 0 || args.limit > MAX_LIST ? MAX_LIST : args.limit;
    // start itself is included, so begin one place beyond it (0 = from the first or the newest)
    let key: Uint8Array;
    if (args.start == 0) key = accountKey(args.account, args.descending ? 0xffffffffffffffff : 0);
    else if (args.descending) key = accountKey(args.account, args.start == 0xffffffffffffffff ? args.start : args.start + 1);
    else key = accountKey(args.account, args.start - 1);
    while (u32(out.gifts.length) < limit) {
      const next = args.descending ? this.accounts.getPrev(key) : this.accounts.getNext(key);
      if (!next || next.key!.length != 33 || !Arrays.equal(next.key!.slice(0, 25), args.account)) break;
      out.gifts.push(this.gifts.get(idKey(keyId(next.key!, 25)))!);
      key = next.key!;
    }
    return out;
  }

  // ---------- actions ----------

  // Every change takes the lock FIRST, before any read and before any authority check: checking a smart
  // wallet's authority runs its authorize(), which could otherwise call back in while a stale copy of a
  // gift is held (the escrow's independent review, finding 1).
  create(args: gifts.create_args): gifts.gift {
    this._enter();
    System.require(isAddress(args.giver), "giver must be a Koinos address");
    System.require(!Arrays.equal(args.giver, this.contractId), "the gift contract can't be the giver");
    System.require(isAddress(args.token), "token must be a contract address");
    System.require(!Arrays.equal(args.token, this.contractId), "the gift contract is not a token");
    System.require(isAddress(args.claim_key), "claim_key must be the address of the gift's key");
    System.require(!Arrays.equal(args.claim_key, args.giver) && !Arrays.equal(args.claim_key, this.contractId), "the gift key must be a new key, made for this gift");
    System.require(args.amount > 0, "the amount must be more than 0");
    System.require(args.mana_koin == 0 || (args.mana_koin >= MIN_MANA_KOIN && args.mana_koin <= MAX_RC), "to pay its claim's Mana a gift takes 0.2 to 0.5 KOIN (or 0 for none)");
    const koin = this._koin();
    System.require(validNote(args.note), "note: at most 100 plain characters");
    const now = this._now();
    System.require(args.expires > now, "the gift must expire in the future");
    System.require(args.expires - now <= u64(MAX_DAYS) * DAY_MS, "a gift can be open for at most 366 days");
    // The gift key must have signed this very gift (so nobody can put a decoy gift on someone else's link),
    // and a key opens one gift, ever.
    System.require(this.keys.get(args.claim_key)!.value == 0, "this gift key was already used: make a new gift link");
    System.require(this._signedBy(args.key_proof, this._createDigest(args.giver, args.token, args.amount, args.expires), args.claim_key), "the gift key did not sign this gift");
    this._requireAuthority(args.giver, "giver");

    const id = this.count.get()!.value + 1;
    const c = new gifts.uint64();
    c.value = id;
    this.count.put(c);

    const g = new gifts.gift();
    g.id = id;
    g.giver = args.giver;
    g.token = args.token;
    g.amount = args.amount;
    g.claim_key = args.claim_key;
    g.expires = args.expires;
    g.note = args.note;
    g.state = OPEN;
    g.created_at = now;
    g.mana_koin = args.mana_koin;
    this.gifts.put(idKey(id), g);
    const used = new gifts.uint64();
    used.value = id;
    this.keys.put(g.claim_key, used);
    this._index(g.giver, id);
    // the link holds only the gift key: the page finds the gift from the key's address
    this._index(g.claim_key, id);

    this._pull(g.token, g.giver, g.amount);
    if (g.mana_koin > 0) this._pull(koin, g.giver, g.mana_koin);
    this._exit();
    this._event("gifts.created_event", g);
    return g;
  }

  // No authority is needed: the gift key's signature decides where the tokens go, so anyone (a friend with
  // Mana, say) may send this for the person who got the link.
  claim(args: gifts.claim_args): gifts.gift {
    this._enter();
    const g = this._get(args.id);
    System.require(g.state == OPEN, "this gift is already claimed or taken back");
    System.require(this._now() < g.expires, "this gift has expired: it can only go back to the giver now");
    System.require(isChecksumAddress(args.to), "to must be a Koinos address (check it for typos)");
    System.require(!Arrays.equal(args.to, this.contractId), "the gift contract can't receive a gift");
    System.require(args.signature.length == 65, "the claim must carry the gift key's signature");
    System.require(this._signedBy(args.signature, this._claimDigest(g.id, args.to), g.claim_key), "this claim was not signed with the gift's key (wrong link, or it was signed for another wallet)");

    // A claim this contract pays for keeps the gift's KOIN as Mana; any other claim sends it back to the giver.
    let paid = false;
    if (g.mana_koin > 0) {
      // the header field alone (System.getTransaction can't read a transaction over 1 KB, and a claim may be in one)
      const payer = System.getTransactionField("header.payer");
      paid = (payer != null && Arrays.equal(payer!.bytes_value, this.contractId)) || this._manaTried(g);
    }
    g.state = CLAIMED;
    g.claimed_by = args.to;
    g.closed_at = this._now();
    g.mana_used = paid;
    this.gifts.put(idKey(g.id), g);
    if (!Arrays.equal(args.to, g.giver)) this._index(args.to, g.id);
    this._push(g.token, args.to, g.amount);
    if (g.mana_koin > 0 && !paid) this._push(this._koin(), g.giver, g.mana_koin);
    this._exit();
    this._event("gifts.claimed_event", g);
    return g;
  }

  take_back(args: gifts.gift_id_args): gifts.gift {
    this._enter();
    const g = this._get(args.id);
    System.require(g.state == OPEN, "this gift is already claimed or taken back");
    // before it expires only the giver can take it back; after that anyone can (the tokens still go to the giver)
    if (this._now() < g.expires) this._requireAuthority(g.giver, "giver (before it expires only the giver can take a gift back)");

    const tried = this._manaTried(g);
    g.state = RETURNED;
    g.closed_at = this._now();
    g.mana_used = tried;
    this.gifts.put(idKey(g.id), g);
    this._push(g.token, g.giver, g.amount);
    if (g.mana_koin > 0 && !tried) this._push(this._koin(), g.giver, g.mana_koin);
    this._exit();
    this._event("gifts.returned_event", g);
    return g;
  }

  // ---------- set up ----------

  // Once, in the upload transaction, signed by the contract address's own key: the KOIN contract.
  initialize(args: gifts.initialize_args): gifts.empty_object {
    const s = this.setup.get()!;
    System.require(s.koin.length == 0 && s.setup_transaction.length == 0 && s.setup_height == 0 && this.count.get()!.value == 0,
      "this gift contract is already set up");
    // Refuse an address whose storage already holds anything, so a copy can never start with gifts, keys or an
    // index planted by other code before this code was uploaded (AB-125). The pages check this ran in the upload tx.
    const empty = new Uint8Array(0);
    System.require(
      this.gifts.getNext(empty) == null && this.accounts.getNext(empty) == null && this.keys.getNext(empty) == null &&
      this.lock.get()!.transaction.length == 0,
      "this address already holds data from other code: put the gift contract on a NEW, empty account"
    );
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the gift contract with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(isAddress(args.koin) && !Arrays.equal(args.koin, this.contractId), "koin: the KOIN contract's address");
    // On mainnet only the real KOIN is accepted, so no other app can be fooled by a copy set up with a fake (AB-017).
    if (Arrays.equal(System.getChainId(), bytesOf(MAINNET_CHAIN_ID))) {
      System.require(Arrays.equal(args.koin, bytesOf(MAINNET_KOIN)), "koin: on mainnet this must be KOIN, 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK");
    }
    const meta2 = System.getContractMetadata(args.koin);
    System.require(meta2 != null && meta2!.hash.length > 0, "koin: no contract at that address");
    // On every network the KOIN contract must at least call itself KOIN (tKOIN on test chains) with 8 decimals
    // (AB-017): a contract that was never meant as KOIN is refused off mainnet too.
    const sym = System.call(args.koin, SYMBOL, new Uint8Array(0));
    System.require(sym.code == 0 && sym.res.object != null, "koin: that contract has no symbol: it is not KOIN");
    const symbol = Protobuf.decode<gifts.str>(sym.res.object!, gifts.str.decode).value;
    System.require(symbol == "KOIN" || symbol == "tKOIN", "koin: that contract's symbol is not KOIN (or tKOIN on a test chain)");
    const dec = System.call(args.koin, DECIMALS, new Uint8Array(0));
    System.require(dec.code == 0 && dec.res.object != null &&
      Protobuf.decode<gifts.uint64>(dec.res.object!, gifts.uint64.decode).value == 8, "koin: that contract does not have 8 decimals");
    const n = new gifts.info();
    n.koin = args.koin;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.setup.put(n);
    this.upgrade.init(args.upgrader);
    return new gifts.empty_object();
  }

  // ---------- paying a claim's Mana ----------

  // True if no contract was ever uploaded to this address.
  _isPlainWallet(a: Uint8Array): bool {
    const meta = System.getContractMetadata(a);
    return meta == null || meta!.hash.length == 0;
  }

  // Should this contract pay the Mana of the transaction being applied? See the rules at the top of this file.
  // Anything unexpected is a no. A transaction too big to read here fails outright, which is also a no.
  _paysFor(): bool {
    if (this.setup.get()!.koin.length != 25) return false;
    // busy in THIS transaction (a lock left by an earlier transaction never blocks: see txId)
    const tid = System.getTransactionField("id");
    if (tid == null || tid!.bytes_value.length == 0 || Arrays.equal(this.lock.get()!.transaction, tid!.bytes_value)) return false;
    const tx = System.getTransaction();
    if (tx.header == null) return false;
    const h = tx.header!;
    if (!Arrays.equal(h.payer, this.contractId)) return false;
    if (!isAddress(h.payee) || Arrays.equal(h.payee, this.contractId)) return false;
    if (tx.operations.length != 1) return false;
    const op = tx.operations[0];
    if (op.call_contract == null || op.upload_contract != null || op.set_system_call != null || op.set_system_contract != null) return false;
    const call = op.call_contract!;
    if (call.entry_point != CLAIM || !Arrays.equal(call.contract_id, this.contractId)) return false;
    const c = Protobuf.decode<gifts.claim_args>(call.args, gifts.claim_args.decode);
    if (!Arrays.equal(Protobuf.encode(c, gifts.claim_args.encode), call.args)) return false;
    // the gift: open, not expired, with KOIN for its Mana, locked to the payee's key
    const g = this.gifts.get(idKey(c.id))!;
    if (g.id == 0 || g.id != c.id || g.state != OPEN || this._now() >= g.expires || g.mana_koin == 0) return false;
    if (!Arrays.equal(g.claim_key, h.payee)) return false;
    // Mana: enough to finish, never more than the KOIN the giver added
    const most = g.mana_koin < MAX_RC ? g.mana_koin : MAX_RC;
    if (h.rc_limit < MIN_RC || h.rc_limit > most) return false;
    // the gift key's first transaction ever: one paid try per gift
    if (!canonicalNonce(h.nonce) || nonceValue(h.nonce) != 1 || nonceValue(System.getAccountNonce(h.payee)) != 0) return false;
    // signed by the gift key alone, a plain key with no code
    if (tx.signatures.length != 1 || !isSignedBy(h.payee) || !this._isPlainWallet(h.payee)) return false;
    if (!transactionIsExact(tx)) return false;
    // the claim itself will pass: a real wallet, and the gift key signed this claim
    if (!isChecksumAddress(c.to) || Arrays.equal(c.to, this.contractId)) return false;
    return this._signedBy(c.signature, this._claimDigest(g.id, c.to), g.claim_key);
  }

  // ---------- authority ----------

  // Uploaded with authorizes_call_contract, authorizes_transaction_application and authorizes_upload_contract
  // on, so the chain asks this function. Before set up: only the contract address's own key (upload and
  // initialize, in one transaction). After:
  //  - contract_call: only this contract's own code may move its tokens (not the contract key, not another contract);
  //  - transaction_application: only a claim the gift pays for (_paysFor);
  //  - upload_contract: only by the upgrade rule (announced code, after the notice, signed by the upgrade wallet).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (this.setup.get()!.koin.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    if (args.type == authority.authorization_type.transaction_application) return new authority.authorize_result(this._paysFor());
    if (args.type == authority.authorization_type.contract_upload) return new authority.authorize_result(this.upgrade.allowsUpload());
    return new authority.authorize_result(false);
  }
}
