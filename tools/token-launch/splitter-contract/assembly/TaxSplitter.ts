// Koinos Tools tax splitter (template "koinos-tools-tax-splitter/1"). MIT licensed.
//
// A launch token's buy and sell tax goes to one address (its tax_to). Point it at a tax splitter and the tax is
// shared out by fixed, public rules that nobody can change (Carl, 2026-12-17):
//  - Up to 5 parts, each with a share in hundredths of a percent, all adding up to 100%. A part sends to a wallet,
//    adds rewards to a staking pool of a Koinos Tools token lock, or burns.
//  - `run`: anyone, at most once an hour, splits ALL of the token held here. Nobody can take the tokens out any
//    other way: there is no owner, and after initialize, authorize() says yes only to this contract's own calls.
//  - A staking part pays its share out over duration_ms. While a payout is running, over the longest time up to
//    duration_ms that keeps the pool's rate from falling (the token lock refuses a slower payout): at least what is
//    left, plus as long as the new rewards last at the running rate. So a run near the end of a payout never pays
//    a burst to whoever stakes just before it. The pool must use the even schedule,
//    pay its rewards in this token, and have this splitter as its admin (the pool's admin hands it over with
//    set_pool_admin after the splitter is set up). Until then a run is refused and the tokens simply wait. The same
//    in the last minute of a running payout while the share is too small to keep its rate for a minute (the token
//    lock's shortest payout): more tax or, while somebody stakes, a minute's wait lets it through.
//  - To change the split, the token's owner sets up a new splitter and points the tax at it (set_tax_to): public.
//
// Proof of a clean start (as the token lock): initialize refuses unless storage is empty and all three
// 'authorizes' switches are on, and saves its own transaction id and block height for pages to check.
// `run` refuses to run inside another of its own calls (a token's code can not call back in), and every exit
// after the busy lock is taken is a System.require / System.revert (the whole transaction undone).

import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { u128 } from "as-bignum/assembly";
import { tax_splitter } from "./proto";

export const TEMPLATE = "koinos-tools-tax-splitter/1";
export const MAX_PARTS: i32 = 5;
export const MIN_GAP_MS: u64 = 3600 * 1000; // one run an hour at most
export const MIN_REWARD_MS: u64 = 60 * 1000; // the token lock pays rewards over 1 minute ...
export const MAX_REWARD_MS: u64 = 5 * 365 * 24 * 3600 * 1000; // ... to 5 years
export const KIND_SEND: u32 = 1;
export const KIND_STAKE: u32 = 2;
export const KIND_BURN: u32 = 3;
// Entry points: sha256 of the name, first 4 bytes (KCS token; Koinos Tools token lock).
const BALANCE_OF_ENTRY: u32 = 0x5c721497;
const TRANSFER_ENTRY: u32 = 0x27f576ca;
const BURN_ENTRY: u32 = 0x859facc5;
const APPROVE_ENTRY: u32 = 0x74e21680;
const GET_POOL_ENTRY: u32 = 0x5c137711;
const FUND_POOL_ENTRY: u32 = 0x55d1b705;

const SCALE: u128 = u128.from<u64>(1000000000000000000); // the token lock's rate scale (rewards per ms, times 1e18)

const INFO_SPACE_ID = 0;
const GUARD_SPACE_ID = 1;

function isAddress(a: Uint8Array): bool {
  return a.length == 25 && a[0] == 0;
}

function validText(t: string, min: i32, max: i32): bool {
  if (t.length < min || t.length > max) return false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function isContract(address: Uint8Array): bool {
  if (!isAddress(address)) return false;
  const meta = System.getContractMetadata(address);
  return meta != null && meta!.hash.length > 0;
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

function txId(): Uint8Array {
  const v = System.getTransactionField("id");
  System.require(v != null && v!.bytes_value.length > 0, "could not read this transaction's id");
  return v!.bytes_value;
}

function u64v(v: u64): tax_splitter.uint64 {
  const o = new tax_splitter.uint64();
  o.value = v;
  return o;
}

// share = amount * bps / 10,000 without overflow (amount < 2^64, bps <= 10,000).
function shareOf(amount: u64, bps: u32): u64 {
  const whole = amount / 10000;
  const rest = amount % 10000;
  return whole * (bps as u64) + (rest * (bps as u64)) / 10000;
}

export class TaxSplitter {
  contractId: Uint8Array = System.getContractId();

  info: Storage.Obj<tax_splitter.splitter_info> = new Storage.Obj(
    this.contractId, INFO_SPACE_ID, tax_splitter.splitter_info.decode, tax_splitter.splitter_info.encode, () => new tax_splitter.splitter_info()
  );
  guard: Storage.Obj<tax_splitter.busy_lock> = new Storage.Obj(
    this.contractId, GUARD_SPACE_ID, tax_splitter.busy_lock.decode, tax_splitter.busy_lock.encode, () => new tax_splitter.busy_lock()
  );

  // ---------- token and pool calls: every failure reverts the whole transaction ----------

  balance(token: Uint8Array): u64 {
    const a = new tax_splitter.balance_of_args();
    a.owner = this.contractId;
    const res = System.call(token, BALANCE_OF_ENTRY, Protobuf.encode(a, tax_splitter.balance_of_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read the token balance");
    return Protobuf.decode<tax_splitter.uint64>(res.res.object!, tax_splitter.uint64.decode).value;
  }

  send(token: Uint8Array, to: Uint8Array, amount: u64): void {
    const t = new tax_splitter.transfer_args();
    t.from = this.contractId;
    t.to = to;
    t.value = amount;
    const res = System.call(token, TRANSFER_ENTRY, Protobuf.encode(t, tax_splitter.transfer_args.encode));
    if (res.code != 0) System.revert("the token refused to send a part (a wallet limit on the token?)");
  }

  burn(token: Uint8Array, amount: u64): void {
    const b = new tax_splitter.burn_args();
    b.from = this.contractId;
    b.value = amount;
    const res = System.call(token, BURN_ENTRY, Protobuf.encode(b, tax_splitter.burn_args.encode));
    if (res.code != 0) System.revert("the token refused to burn a part");
  }

  approve(token: Uint8Array, spender: Uint8Array, amount: u64): void {
    const a = new tax_splitter.approve_args();
    a.owner = this.contractId;
    a.spender = spender;
    a.value = amount;
    const res = System.call(token, APPROVE_ENTRY, Protobuf.encode(a, tax_splitter.approve_args.encode));
    if (res.code != 0) System.revert("the token refused the approve for the staking pool");
  }

  pool(lock: Uint8Array, id: u64): tax_splitter.lock_pool {
    const a = new tax_splitter.pool_id_args();
    a.id = id;
    const res = System.call(lock, GET_POOL_ENTRY, Protobuf.encode(a, tax_splitter.pool_id_args.encode));
    System.require(res.code == 0 && res.res.object != null, "could not read the staking pool");
    return Protobuf.decode<tax_splitter.lock_pool>(res.res.object!, tax_splitter.lock_pool.decode);
  }

  // Rewards for a staking pool: checks the pool, picks a time that can never slow a running payout, then the token
  // lock takes exactly `amount` through the approve (and checks it arrived).
  stake(token: Uint8Array, part: tax_splitter.part, amount: u64, now: u64): void {
    const p = this.pool(part.to, part.pool_id);
    System.require(p.id == part.pool_id && p.admin.length > 0, "the staking pool was not found");
    System.require(Arrays.equal(p.admin, this.contractId), "make this splitter the staking pool's admin first (set_pool_admin): until then the tax waits here");
    System.require(Arrays.equal(p.reward_token, token), "the staking pool pays its rewards in another token");
    System.require(p.schedule == 0, "the staking pool must pay its rewards evenly");
    const from = now > p.start_ms ? now : p.start_ms;
    let duration = part.duration_ms;
    if (p.period_end_ms > from) {
      const left = p.period_end_ms - from;
      if (left < duration) {
        // d = left + amount / rate keeps (amount * SCALE + rate * left) / d >= rate, which the token lock requires.
        const rate = new u128(p.rate_lo, p.rate_hi);
        if (rate > u128.Zero) {
          const extra = u128.fromU64(amount) * SCALE / rate;
          const room = u128.fromU64(duration - left);
          duration = extra >= room ? duration : left + extra.toU64();
        }
      }
      // Never by the time left alone: while nobody stakes, a payout's end keeps moving, so its last minute can last for good.
      System.require(duration >= MIN_REWARD_MS, "the staking pool's payout is in its last minute and this share is too small to go on at its rate: run again with more tax, or a minute after somebody stakes");
    }
    this.approve(token, part.to, amount);
    const f = new tax_splitter.fund_pool_args();
    f.id = part.pool_id;
    f.amount = amount;
    f.duration_ms = duration;
    const res = System.call(part.to, FUND_POOL_ENTRY, Protobuf.encode(f, tax_splitter.fund_pool_args.encode));
    if (res.code != 0) System.revert("the staking pool refused the rewards");
    this.approve(token, part.to, 0);
  }

  // ---------- set up and authority ----------

  initialize(args: tax_splitter.initialize_args): tax_splitter.empty_object {
    const i = this.info.get()!;
    System.require(i.template.length == 0, "the splitter is already set up");
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const meta = System.getContractMetadata(this.contractId);
    System.require(
      meta != null && meta!.authorizes_call_contract && meta!.authorizes_transaction_application && meta!.authorizes_upload_contract,
      "upload the splitter with all three 'authorizes' options on, so its key can never act for it"
    );
    System.require(
      i.name.length == 0 && i.token.length == 0 && i.parts.length == 0 && i.runs == 0 && i.setup_transaction.length == 0 &&
      this.guard.get()!.transaction.length == 0,
      "this address already holds data from other code: set up a splitter on a NEW, empty account"
    );
    System.require(validText(args.name, 1, 32), "name: 1 to 32 plain letters, numbers, spaces or signs");
    System.require(isContract(args.token) && !Arrays.equal(args.token, this.contractId), "token: the address of a token contract");
    System.require(args.parts.length >= 1 && args.parts.length <= MAX_PARTS, "1 to 5 parts");
    let total: u32 = 0;
    for (let k = 0; k < args.parts.length; k++) {
      const p = args.parts[k];
      System.require(p.bps >= 1 && p.bps <= 10000, "each part's share: 0.01% to 100%");
      total += p.bps;
      if (p.kind == KIND_SEND) {
        // A plain wallet only: tokens sent to a contract by a run could be stuck there, or (marked as a pool of the
        // token) taxed on every run.
        System.require(isAddress(p.to) && !isContract(p.to) && !Arrays.equal(p.to, this.contractId), "a part that sends needs a plain wallet (not a contract)");
        System.require(p.pool_id == 0 && p.duration_ms == 0, "a part that sends has no pool");
      } else if (p.kind == KIND_STAKE) {
        System.require(isContract(p.to) && !Arrays.equal(p.to, this.contractId) && !Arrays.equal(p.to, args.token), "a staking part needs the token lock's address");
        System.require(p.duration_ms >= MIN_REWARD_MS && p.duration_ms <= MAX_REWARD_MS, "a staking part pays out over 1 minute to 5 years");
        // These never change, so a wrong pool would trap the tax for good: checked now.
        const pool = this.pool(p.to, p.pool_id);
        System.require(pool.id == p.pool_id && pool.admin.length > 0, "a staking part's pool was not found in that token lock");
        System.require(Arrays.equal(pool.reward_token, args.token), "a staking part's pool must pay its rewards in this token");
        System.require(pool.schedule == 0, "a staking part's pool must pay its rewards evenly");
      } else if (p.kind == KIND_BURN) {
        System.require(p.to.length == 0 && p.pool_id == 0 && p.duration_ms == 0, "a part that burns has no address or pool");
      } else {
        System.revert("each part sends, stakes or burns");
      }
    }
    System.require(total == 10000, "the parts must add up to exactly 100%");
    const n = new tax_splitter.splitter_info();
    n.template = TEMPLATE;
    n.name = args.name;
    n.token = args.token;
    n.parts = args.parts;
    n.min_gap_ms = MIN_GAP_MS;
    n.setup_transaction = txId();
    n.setup_height = System.getHeadInfo().head_topology!.height;
    this.info.put(n);
    return new tax_splitter.empty_object();
  }

  // Before set-up: only the splitter address's own key (the upload and set-up transaction). After: nothing in its
  // name, except this contract's own calls (sending, burning, approving the staking pool during a run).
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const i = this.info.get()!;
    if (i.template.length == 0) return new authority.authorize_result(isSignedBy(this.contractId));
    if (args.type == authority.authorization_type.contract_call && args.call != null) {
      return new authority.authorize_result(Arrays.equal(args.call!.caller, this.contractId));
    }
    return new authority.authorize_result(false);
  }

  get_info(): tax_splitter.splitter_info {
    return this.info.get()!;
  }

  // ---------- run ----------

  run(): tax_splitter.uint64 {
    const i = this.info.get()!;
    System.require(i.template.length > 0, "the splitter is not set up yet");
    const id = txId();
    System.require(!Arrays.equal(this.guard.get()!.transaction, id), "the splitter is busy: a token tried to call back in");
    const l = new tax_splitter.busy_lock();
    l.transaction = id;
    this.guard.put(l);

    const now = System.getHeadInfo().head_block_time;
    System.require(i.runs == 0 || now >= i.last_run_ms + i.min_gap_ms, "the splitter ran less than an hour ago: try again later");
    const amount = this.balance(i.token);
    System.require(amount > 0, "there is no tax to split yet");

    const amounts: Array<tax_splitter.uint64> = [];
    let given: u64 = 0;
    for (let k = 0; k < i.parts.length; k++) {
      const part = i.parts[k];
      // The last part gets what rounding left, so the whole amount is always split.
      const share = k == i.parts.length - 1 ? amount - given : shareOf(amount, part.bps);
      given += share;
      amounts.push(u64v(share));
      if (share == 0) continue;
      if (part.kind == KIND_SEND) this.send(i.token, part.to, share);
      else if (part.kind == KIND_STAKE) this.stake(i.token, part, share, now);
      else this.burn(i.token, share);
    }
    // Only a real drop of exactly the amount counts (a token that says "done" without moving is refused).
    System.require(this.balance(i.token) == 0, "the token did not move every part");

    i.runs += 1;
    i.total_split = i.total_split > U64.MAX_VALUE - amount ? U64.MAX_VALUE : i.total_split + amount; // a running total, shown only
    i.last_run_ms = now;
    this.info.put(i);
    const e = new tax_splitter.run_event();
    e.run = i.runs;
    e.amount = amount;
    e.amounts = amounts;
    System.event("tax_splitter.run_event", Protobuf.encode(e, tax_splitter.run_event.encode), []);
    this.guard.remove();
    return u64v(amount);
  }
}
