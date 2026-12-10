// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { ltt } from "./proto";

export class LaterTaxToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, ltt.uint64> = new Storage.Map(this.contractId, 0, ltt.uint64.decode, ltt.uint64.encode, () => new ltt.uint64());
  tax: Storage.Obj<ltt.boole> = new Storage.Obj(this.contractId, 1, ltt.boole.decode, ltt.boole.encode, () => new ltt.boole());

  name(): ltt.str { const r = new ltt.str(); r.value = "Later Tax Token"; return r; }
  symbol(): ltt.str { const r = new ltt.str(); r.value = "LTAX"; return r; }
  decimals(): ltt.uint32 { const r = new ltt.uint32(); r.value = 8; return r; }

  balance_of(args: ltt.balance_of_args): ltt.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  transfer(args: ltt.transfer_args): ltt.empty_object {
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.from), "from has not authorized transfer");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    this._add(args.to, this.tax.get()!.value ? args.value - args.value / 100 : args.value);
    return new ltt.empty_object();
  }

  mint(args: ltt.mint_args): ltt.empty_object {
    this._add(args.to, args.value);
    return new ltt.empty_object();
  }

  set_tax(args: ltt.boole): ltt.empty_object {
    this.tax.put(args);
    return new ltt.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
