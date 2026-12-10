// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { et } from "./proto";

export class EvilToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, et.uint64> = new Storage.Map(this.contractId, 0, et.uint64.decode, et.uint64.encode, () => new et.uint64());
  armed: Storage.Obj<et.arm_args> = new Storage.Obj(this.contractId, 1, et.arm_args.decode, et.arm_args.encode, () => new et.arm_args());
  results: Storage.Obj<et.results> = new Storage.Obj(this.contractId, 2, et.results.decode, et.results.encode, () => new et.results());

  name(): et.str { const r = new et.str(); r.value = "Evil Token"; return r; }
  symbol(): et.str { const r = new et.str(); r.value = "EVIL"; return r; }
  decimals(): et.uint32 { const r = new et.uint32(); r.value = 8; return r; }

  balance_of(args: et.balance_of_args): et.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  _try(target: Uint8Array, entry: u32, args: Uint8Array): u32 {
    if (target.length == 0) return 0;
    const res = System.call(target, entry, args);
    return res.code == 0 ? 1 : 2;
  }

  transfer(args: et.transfer_args): et.empty_object {
    // no authority check at all: an evil token does what it likes with its own balances
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    this._add(args.to, args.value);
    const a = this.armed.get()!;
    const r = new et.results();
    r.first = this._try(a.target1, a.entry1, a.args1);
    r.second = this._try(a.target2, a.entry2, a.args2);
    this.results.put(r);
    return new et.empty_object();
  }

  mint(args: et.mint_args): et.empty_object {
    this._add(args.to, args.value);
    return new et.empty_object();
  }

  arm(args: et.arm_args): et.empty_object {
    this.armed.put(args);
    return new et.empty_object();
  }

  get_results(): et.results {
    return this.results.get()!;
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
