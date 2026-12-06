// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { fz } from "./proto";

export class FreezeToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, fz.uint64> = new Storage.Map(this.contractId, 0, fz.uint64.decode, fz.uint64.encode, () => new fz.uint64());
  frozen: Storage.Obj<fz.boole> = new Storage.Obj(this.contractId, 1, fz.boole.decode, fz.boole.encode, () => new fz.boole());

  name(): fz.str { const r = new fz.str(); r.value = "Freeze Token"; return r; }
  symbol(): fz.str { const r = new fz.str(); r.value = "FRZ"; return r; }
  decimals(): fz.uint32 { const r = new fz.uint32(); r.value = 8; return r; }

  balance_of(args: fz.balance_of_args): fz.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  transfer(args: fz.transfer_args): fz.empty_object {
    System.require(!this.frozen.get()!.value, "transfers are frozen");
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.from), "from has not authorized transfer");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    this._add(args.to, args.value);
    return new fz.empty_object();
  }

  mint(args: fz.mint_args): fz.empty_object {
    this._add(args.to, args.value);
    return new fz.empty_object();
  }

  set_frozen(args: fz.boole): fz.empty_object {
    this.frozen.put(args);
    return new fz.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
