// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { ft } from "./proto";

export class FeeToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, ft.uint64> = new Storage.Map(this.contractId, 0, ft.uint64.decode, ft.uint64.encode, () => new ft.uint64());

  name(): ft.str { const r = new ft.str(); r.value = "Fee Token"; return r; }
  symbol(): ft.str { const r = new ft.str(); r.value = "FEE"; return r; }
  decimals(): ft.uint32 { const r = new ft.uint32(); r.value = 8; return r; }

  balance_of(args: ft.balance_of_args): ft.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  transfer(args: ft.transfer_args): ft.empty_object {
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.from), "from has not authorized transfer");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    this._add(args.to, args.value - args.value / 100);
    return new ft.empty_object();
  }

  mint(args: ft.mint_args): ft.empty_object {
    this._add(args.to, args.value);
    return new ft.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
