// Reference price feed for the Open Price Feed standard (standards/twap-price/README.md).
//
// This is NOT a pool and holds no tokens. Its reserves are set by its own key (set_reserves), so tests
// and demos can drive it. The part a real pool copies is accumulate() plus the two rules around it:
//   1. call accumulate() with the reserves that held until now, BEFORE they change (swap, deposit, withdrawal);
//   2. answer get_price_observation with the totals carried forward to the current block, without writing.
//
// MIT licensed, written for Koinos Tools. The design (running price-times-seconds totals in Q64.64 that wrap at
// 2^128) is the public cumulative-price idea also used by the A Few Pools v2 pool oracle.
import { System, Storage, authority, u128 } from "@koinos/sdk-as";
import { feed } from "./proto";

const STATE_SPACE_ID: u32 = 0;

// One step of the accumulator. Pure: returns a new observation, never changes the one given.
//  - first reading (time_s = 0): only starts the clock;
//  - same second or earlier: nothing changes;
//  - a reserve is 0 (no price): the clock moves, the totals do not;
//  - otherwise each total grows by (price in Q64.64) * (seconds), wrapping at 2^128.
export function accumulate(o: feed.price_observation, nowS: u64): feed.price_observation {
  if (o.time_s != 0 && nowS <= o.time_s) return o.copy();
  const r = o.copy();
  r.time_s = nowS;
  if (o.time_s == 0 || o.reserve_a == 0 || o.reserve_b == 0) return r;
  const dt = u128.fromU64(nowS - o.time_s);
  // reserve * 2^64 fits in 128 bits because a reserve is below 2^64.
  const pa = u128.div(new u128(0, o.reserve_b), u128.fromU64(o.reserve_a));
  const pb = u128.div(new u128(0, o.reserve_a), u128.fromU64(o.reserve_b));
  const ca = u128.add(new u128(o.price_a_lo, o.price_a_hi), u128.mul(pa, dt));
  const cb = u128.add(new u128(o.price_b_lo, o.price_b_hi), u128.mul(pb, dt));
  r.price_a_hi = ca.hi; r.price_a_lo = ca.lo;
  r.price_b_hi = cb.hi; r.price_b_lo = cb.lo;
  return r;
}

function equal(a: Uint8Array, b: Uint8Array): bool {
  if (a.length != b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] != b[i]) return false;
  return true;
}

export class PriceFeed {
  contractId: Uint8Array = System.getContractId();
  state: Storage.Obj<feed.price_observation> = new Storage.Obj(
    this.contractId,
    STATE_SPACE_ID,
    feed.price_observation.decode,
    feed.price_observation.encode,
    () => new feed.price_observation()
  );

  nowS(): u64 {
    return System.getHeadInfo().head_block_time / 1000;
  }

  // Sets the pair once. Only this contract's own key may call it.
  configure(args: feed.pair_arguments): feed.empty_object {
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const s = this.state.get()!;
    if (s.token_a.length != 0) System.fail("already configured");
    if (args.token_a.length != 25 || args.token_b.length != 25) System.fail("token_a and token_b must be addresses");
    if (equal(args.token_a, args.token_b)) System.fail("token_a and token_b must differ");
    s.token_a = args.token_a;
    s.token_b = args.token_b;
    this.state.put(s);
    return new feed.empty_object();
  }

  // Stands in for a swap, deposit or withdrawal: carries the totals forward with the OLD reserves, then sets
  // the new ones. Only this contract's own key may call it.
  set_reserves(args: feed.set_reserves_arguments): feed.empty_object {
    System.requireAuthority(authority.authorization_type.contract_call, this.contractId);
    const s = this.state.get()!;
    if (s.token_a.length == 0) System.fail("not configured");
    const n = accumulate(s, this.nowS());
    n.reserve_a = args.reserve_a;
    n.reserve_b = args.reserve_b;
    this.state.put(n);
    return new feed.empty_object();
  }

  // The standard's read method. The pair may be given in either order; the answer always uses the feed's own
  // order (token_a, token_b in the result). Totals are carried forward to the current block.
  get_price_observation(args: feed.pair_arguments): feed.price_observation {
    const s = this.state.get()!;
    if (s.token_a.length == 0) System.fail("not configured");
    const same = equal(args.token_a, s.token_a) && equal(args.token_b, s.token_b);
    const swapped = equal(args.token_a, s.token_b) && equal(args.token_b, s.token_a);
    if (!same && !swapped) System.fail("unknown pair");
    return s.time_s == 0 ? s : accumulate(s, this.nowS());
  }

  // The accumulator step on any input, for checking implementations against the published test vectors.
  preview_accumulate(args: feed.preview_arguments): feed.price_observation {
    if (args.observation == null) System.fail("observation missing");
    return accumulate(args.observation!, args.now_s);
  }
}
