// Koinos Tools gift links (template "koinos-tools-gifts/1"). MIT licensed.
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
//    no fee, no pause and no way to change the code: authorize() refuses every upload and every transaction
//    signed with the contract key, and only this contract's own code can move the tokens it holds.
//  - Tokens that charge a fee on transfers (so less arrives than was sent) are refused, so every gift is
//    always fully backed.
//
// Safety patterns (reentrancy lock, authorize that allows only the contract's own calls, upload refused,
// checked token calls) are the Koinos Tools escrow's, which follow the A Few Pools pool and votes contracts by
// Carl (bawcejawn), released by him under MIT for Koinos Tools.

import { System, Storage, Protobuf, Arrays, Crypto, authority } from "@koinos/sdk-as";
import { gifts } from "./proto";

export const TEMPLATE = "koinos-tools-gifts/1";

const OPEN: u32 = 1;
const CLAIMED: u32 = 2;
const RETURNED: u32 = 3;

const MAX_DAYS: u32 = 366;
const DAY_MS: u64 = 24 * 3600 * 1000;
const MAX_LIST: u32 = 50;
const MAX_NOTE: i32 = 100;

const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

const GIFTS_SPACE_ID = 0;   // id (8 bytes, big endian) -> gift
const COUNT_SPACE_ID = 1;   // number of gifts made
const ACCOUNT_SPACE_ID = 2; // account (25 bytes) + id -> nothing (an index: gifts an account gave or claimed, and each gift by its key's address)
const LOCK_SPACE_ID = 3;    // 1 while a gift is being changed (no reentry)
const KEYS_SPACE_ID = 4;    // claim_key (25 bytes) -> gift id: each gift key opens one gift, ever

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

function validNote(n: string): bool {
  if (n.length > MAX_NOTE) return false;
  for (let i = 0; i < n.length; i++) {
    const c = n.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

export class Gifts {
  contractId: Uint8Array = System.getContractId();

  gifts: Storage.Map<Uint8Array, gifts.gift> = new Storage.Map(
    this.contractId, GIFTS_SPACE_ID, gifts.gift.decode, gifts.gift.encode, () => new gifts.gift()
  );
  count: Storage.Obj<gifts.uint64> = new Storage.Obj(
    this.contractId, COUNT_SPACE_ID, gifts.uint64.decode, gifts.uint64.encode, () => new gifts.uint64()
  );
  accounts: Storage.Map<Uint8Array, gifts.empty_object> = new Storage.Map(
    this.contractId, ACCOUNT_SPACE_ID, gifts.empty_object.decode, gifts.empty_object.encode, () => new gifts.empty_object()
  );
  lock: Storage.Obj<gifts.uint64> = new Storage.Obj(
    this.contractId, LOCK_SPACE_ID, gifts.uint64.decode, gifts.uint64.encode, () => new gifts.uint64()
  );
  keys: Storage.Map<Uint8Array, gifts.uint64> = new Storage.Map(
    this.contractId, KEYS_SPACE_ID, gifts.uint64.decode, gifts.uint64.encode, () => new gifts.uint64()
  );

  // ---------- helpers ----------

  _now(): u64 {
    return System.getHeadInfo().head_block_time;
  }

  _enter(): void {
    System.require(this.lock.get()!.value == 0, "busy: try again");
    const one = new gifts.uint64();
    one.value = 1;
    this.lock.put(one);
  }

  _exit(): void {
    this.lock.put(new gifts.uint64());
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
    r.template = TEMPLATE;
    r.gift_count = this.count.get()!.value;
    r.max_days = MAX_DAYS;
    return r;
  }

  get_gift(args: gifts.gift_id_args): gifts.gift {
    return this._get(args.id);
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
    this.gifts.put(idKey(id), g);
    const used = new gifts.uint64();
    used.value = id;
    this.keys.put(g.claim_key, used);
    this._index(g.giver, id);
    // the link holds only the gift key: the page finds the gift from the key's address
    this._index(g.claim_key, id);

    this._pull(g.token, g.giver, g.amount);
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
    System.require(isAddress(args.to), "to must be a Koinos address");
    System.require(!Arrays.equal(args.to, this.contractId), "the gift contract can't receive a gift");
    System.require(args.signature.length == 65, "the claim must carry the gift key's signature");
    System.require(this._signedBy(args.signature, this._claimDigest(g.id, args.to), g.claim_key), "this claim was not signed with the gift's key (wrong link, or it was signed for another wallet)");

    g.state = CLAIMED;
    g.claimed_by = args.to;
    g.closed_at = this._now();
    this.gifts.put(idKey(g.id), g);
    if (!Arrays.equal(args.to, g.giver)) this._index(args.to, g.id);
    this._push(g.token, args.to, g.amount);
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

    g.state = RETURNED;
    g.closed_at = this._now();
    this.gifts.put(idKey(g.id), g);
    this._push(g.token, g.giver, g.amount);
    this._exit();
    this._event("gifts.returned_event", g);
    return g;
  }

  // ---------- authority ----------

  // Uploaded with authorizes_call_contract, authorizes_transaction_application and authorizes_upload_contract
  // on, so the chain asks this function, and:
  //  - contract_call: only this contract's own code may move its tokens (not the contract key, not another contract);
  //  - upload_contract: always refused, so the code can never change;
  //  - transaction_application: refused (nobody can send transactions as the gift contract).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type == authority.authorization_type.contract_call) {
      const ok = args.call != null && args.call!.caller.length > 0 && Arrays.equal(args.call!.caller, this.contractId);
      return new authority.authorize_result(ok);
    }
    return new authority.authorize_result(false);
  }
}
