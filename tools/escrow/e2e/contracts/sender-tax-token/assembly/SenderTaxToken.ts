// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { stt } from "./proto";

export class SenderTaxToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, stt.uint64> = new Storage.Map(this.contractId, 0, stt.uint64.decode, stt.uint64.encode, () => new stt.uint64());

  name(): stt.str { const r = new stt.str(); r.value = "Sender Tax Token"; return r; }
  symbol(): stt.str { const r = new stt.str(); r.value = "STAX"; return r; }
  decimals(): stt.uint32 { const r = new stt.uint32(); r.value = 8; return r; }

  balance_of(args: stt.balance_of_args): stt.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  transfer(args: stt.transfer_args): stt.empty_object {
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.from), "from has not authorized transfer");
    const b = this.balances.get(args.from)!;
    const cost = args.value + args.value / 100;
    System.require(b.value >= cost, "insufficient balance");
    b.value -= cost;
    this.balances.put(args.from, b);
    this._add(args.to, args.value);
    return new stt.empty_object();
  }

  mint(args: stt.mint_args): stt.empty_object {
    this._add(args.to, args.value);
    return new stt.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
