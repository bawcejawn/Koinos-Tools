// Koinos Tools book sponsor (template "koinos-tools-book-sponsor/1"). MIT licensed.
//
// Pays the Mana for picture book readers' reward claims, so a brand-new wallet with no KOIN can claim its
// BUN and FLOUR. It pays for NOTHING else. A reader's transaction names the sponsor as `payer` and the
// reader as `payee` (the reader signs; the reader's own nonce is used). Before paying, the chain asks this
// contract (authorize, type transaction_application), and it says yes only when ALL of these hold:
//  - the transaction has exactly one operation: `claim` on one of the reward tokens fixed at set up, with
//    nothing padded into its arguments;
//  - the claim is for the payee's own wallet, the payee is a plain wallet (no code) and the transaction's only
//    signature is the payee's;
//  - the claim will work: not claimed yet, the airdrop is not full, and the wallet holds what it needs
//    (it asks the token), so the sponsor never pays for a claim that fails;
//  - the Mana limit the transaction sets is between min_rc and max_rc.
// Each wallet can claim each airdrop once, so each wallet costs the sponsor a few claims at most. The
// sponsor's Mana comes from the KOIN it holds and refills over about 5 days, which caps what it can
// spend in a day no matter how many wallets someone makes.
//
// Rules fixed forever at set up (no one can change them). The owner can only take KOIN back out (withdraw).
// Code locked forever: uploaded with all three "authorizes" switches on; after set up its address's key can
// do nothing, and the contract only lets itself move its own KOIN (in withdraw).
//
// Proof of a clean start: initialize refuses unless the info record is empty, and saves its own transaction
// id and block height (the same check as the other Koinos Tools templates).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value, protocol } from "@koinos/sdk-as";
import { sponsor } from "./proto";

export const TEMPLATE = "koinos-tools-book-sponsor/1";
export const MAX_TOKENS: i32 = 10;

const INFO_SPACE_ID = 0;

// The reward token's and KOIN's entry points (first 4 bytes of sha256 of the method name).
const CLAIM: u32 = 0xdd1b3c31;
const HAS_CLAIMED: u32 = 0x880256dd;
const GET_REWARD_INFO: u32 = 0x389e6a48;
const BALANCE_OF: u32 = 0x5c721497;
const TRANSFER: u32 = 0x27f576ca;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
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

function hasAddress(list: Array<Uint8Array>, a: Uint8Array): bool {
  for (let i = 0; i < list.length; i++) if (Arrays.equal(list[i], a)) return true;
  return false;
}

export class BookSponsor {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<sponsor.sponsor_info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, sponsor.sponsor_info.decode, sponsor.sponsor_info.encode, () => new sponsor.sponsor_info()
  );

  ready(): sponsor.sponsor_info {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the sponsor is not set up yet");
    return i;
  }

  get_sponsor_info(): sponsor.sponsor_info {
    return this.info.get()!;
  }

  // Would the claim work right now? Asks the token. Any unexpected answer counts as no. (A refusal inside the
  // token stops this whole call, so it first checks what the token would refuse: an unknown airdrop.)
  claimWillWork(tokenAddress: Uint8Array, account: Uint8Array, drop: string): bool {
    const got = System.call(tokenAddress, GET_REWARD_INFO, Protobuf.encode(new sponsor.empty_object(), sponsor.empty_object.encode));
    if (got.code != 0 || got.res.object == null) return false;
    const info = Protobuf.decode<sponsor.reward_info>(got.res.object!, sponsor.reward_info.decode);
    for (let k = 0; k < info.drops.length; k++) {
      const d = info.drops[k];
      if (d.id != drop) continue;
      if (d.max_claims != 0 && d.claims >= d.max_claims) return false;

      const c = new sponsor.claim_args();
      c.account = account;
      c.drop = drop;
      const claimed = System.call(tokenAddress, HAS_CLAIMED, Protobuf.encode(c, sponsor.claim_args.encode));
      if (claimed.code != 0 || claimed.res.object == null) return false;
      if (Protobuf.decode<sponsor.boole>(claimed.res.object!, sponsor.boole.decode).value) return false;

      if (d.needs_balance == 0) return true;
      const b = new sponsor.balance_of_args();
      b.owner = account;
      const bal = System.call(tokenAddress, BALANCE_OF, Protobuf.encode(b, sponsor.balance_of_args.encode));
      if (bal.code != 0 || bal.res.object == null) return false;
      return Protobuf.decode<sponsor.uint64>(bal.res.object!, sponsor.uint64.decode).value >= d.needs_balance;
    }
    return false;
  }

  would_sponsor(args: sponsor.check_args): sponsor.boole {
    const i = this.ready();
    const r = new sponsor.boole();
    r.value = isAddress(args.account) && !Arrays.equal(args.account, this.contractId) && hasAddress(i.tokens, args.token) &&
      this.claimWillWork(args.token, args.account, args.drop);
    return r;
  }

  // Should the sponsor pay for the transaction being applied? See the rules at the top of this file.
  // A transaction too big to read here (an upload, say) fails this check outright, which is also a no.
  paysFor(i: sponsor.sponsor_info): bool {
    const tx = System.getTransaction();
    if (tx.header == null) return false;
    const h = tx.header!;
    if (!Arrays.equal(h.payer, this.contractId)) return false;
    if (!isAddress(h.payee) || Arrays.equal(h.payee, this.contractId) || hasAddress(i.tokens, h.payee)) return false;
    // The reader is a plain wallet that signed this transaction itself, with the only signature on it. A payee
    // with code could refuse the token's authority check and make the claim fail at the sponsor's cost.
    if (!this.isPlainWallet(h.payee)) return false;
    if (tx.signatures.length != 1 || !isSignedBy(h.payee)) return false;
    if (h.rc_limit < i.min_rc || h.rc_limit > i.max_rc) return false;
    if (tx.operations.length != 1) return false;
    const op = tx.operations[0];
    if (op.call_contract == null || op.upload_contract != null || op.set_system_call != null || op.set_system_contract != null) return false;
    const call = op.call_contract!;
    if (call.entry_point != CLAIM || !hasAddress(i.tokens, call.contract_id)) return false;
    const c = Protobuf.decode<sponsor.claim_args>(call.args, sponsor.claim_args.decode);
    if (!Arrays.equal(c.account, h.payee)) return false;
    // No padding: the arguments must be exactly what a claim encodes to.
    if (!Arrays.equal(Protobuf.encode(c, sponsor.claim_args.encode), call.args)) return false;
    return this.claimWillWork(call.contract_id, c.account, c.drop);
  }

  // True if no contract was ever uploaded to this address.
  isPlainWallet(a: Uint8Array): bool {
    const meta = System.getContractMetadata(a);
    return meta == null || meta!.hash.length == 0;
  }

  // A sealed contract (all three "authorizes" switches on): what every reward token is.
  isSealedContract(a: Uint8Array): bool {
    const meta = System.getContractMetadata(a);
    return meta != null && meta!.hash.length > 0 && meta!.authorizes_call_contract && meta!.authorizes_transaction_application &&
      meta!.authorizes_upload_contract;
  }

  // Owner only: send KOIN from the sponsor to a wallet. The owner signs, from its own wallet.
  withdraw(args: sponsor.withdraw_args): sponsor.empty_object {
    const i = this.ready();
    const caller = System.getCaller().caller;
    System.require(caller.length == 0 || Arrays.equal(caller, i.owner), "withdraw from the owner's own wallet, not through another contract");
    System.requireAuthority(authority.authorization_type.contract_call, i.owner);
    System.require(isAddress(args.to) && !Arrays.equal(args.to, this.contractId), "to must be another address");
    System.require(args.value > 0, "withdraw more than 0");
    const t = new sponsor.transfer_args();
    t.from = this.contractId;
    t.to = args.to;
    t.value = args.value;
    const r = System.call(i.koin, TRANSFER, Protobuf.encode(t, sponsor.transfer_args.encode));
    System.require(r.code == 0, "the KOIN transfer failed");
    const e = new sponsor.withdraw_event();
    e.to = args.to;
    e.value = args.value;
    System.event("book_sponsor.withdraw_event", Protobuf.encode(e, sponsor.withdraw_event.encode), [args.to, i.owner]);
    return new sponsor.empty_object();
  }

  // Once, right after upload, in the same transaction, signed by the sponsor address's own key.
  initialize(args: sponsor.initialize_args): sponsor.empty_object {
    const i = this.info.get()!;
    System.require(
      i.template.length == 0 && i.koin.length == 0 && i.owner.length == 0 && i.tokens.length == 0 &&
      i.min_rc == 0 && i.max_rc == 0 && i.setup_transaction.length == 0 && i.setup_height == 0,
      "this address already holds data: set up the sponsor on a NEW, empty account"
    );
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the sponsor with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(isAddress(args.koin) && !Arrays.equal(args.koin, this.contractId), "koin: the KOIN contract's address");
    System.require(isAddress(args.owner) && !Arrays.equal(args.owner, this.contractId), "owner: a wallet address other than the sponsor");
    System.require(args.tokens.length >= 1 && args.tokens.length <= MAX_TOKENS, "a sponsor pays for claims of 1 to 10 tokens");
    for (let k = 0; k < args.tokens.length; k++) {
      const t = args.tokens[k];
      System.require(isAddress(t) && !Arrays.equal(t, this.contractId) && !Arrays.equal(t, args.koin) && !Arrays.equal(t, args.owner), "tokens: reward token addresses");
      System.require(this.isSealedContract(t), "tokens: each must be a reward token already set up (a sealed contract)");
      for (let j = 0; j < k; j++) System.require(!Arrays.equal(args.tokens[j], t), "tokens must be different");
    }
    System.require(args.min_rc > 0 && args.min_rc <= args.max_rc, "Mana limits: 0 < min_rc <= max_rc");
    const n = new sponsor.sponsor_info();
    n.template = TEMPLATE;
    n.koin = args.koin;
    n.owner = args.owner;
    n.tokens = args.tokens;
    n.min_rc = args.min_rc;
    n.max_rc = args.max_rc;
    n.setup_transaction = System.getTransactionField("id")!.bytes_value;
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);
    return new sponsor.empty_object();
  }

  // Before set up: only the new address's own key (to upload and initialize).
  // After: pay only for transactions paysFor allows; act only for itself (withdraw moving its own KOIN);
  // never upload new code.
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type == authority.authorization_type.transaction_application) return new authority.authorize_result(this.paysFor(i));
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      return new authority.authorize_result(Arrays.equal(args.call!.caller, this.contractId));
    }
    return new authority.authorize_result(false);
  }
}
