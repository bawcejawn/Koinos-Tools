// TEST ONLY (see messages.js).
import { System, Storage, Protobuf, authority } from "@koinos/sdk-as";
import { hook } from "./proto";


export class HookToken {
  contractId: Uint8Array = System.getContractId();
  balances: Storage.Map<Uint8Array, hook.uint64> = new Storage.Map(this.contractId, 0, hook.uint64.decode, hook.uint64.encode, () => new hook.uint64());
  target: Storage.Obj<hook.hook_args> = new Storage.Obj(this.contractId, 1, hook.hook_args.decode, hook.hook_args.encode, () => new hook.hook_args());

  name(): hook.str { const r = new hook.str(); r.value = "Hook Token"; return r; }
  symbol(): hook.str { const r = new hook.str(); r.value = "HOOK"; return r; }
  decimals(): hook.uint32 { const r = new hook.uint32(); r.value = 8; return r; }

  balance_of(args: hook.balance_of_args): hook.uint64 {
    return this.balances.get(args.owner)!;
  }

  _add(who: Uint8Array, v: u64): void {
    const b = this.balances.get(who)!;
    b.value += v;
    this.balances.put(who, b);
  }

  transfer(args: hook.transfer_args): hook.empty_object {
    System.require(System.checkAuthority(authority.authorization_type.contract_call, args.from), "from has not authorized transfer");
    const b = this.balances.get(args.from)!;
    System.require(b.value >= args.value, "insufficient balance");
    b.value -= args.value;
    this.balances.put(args.from, b);
    this._add(args.to, args.value);
    // the attack: call back into a contract (the DAO) while it is paying us out; ignore the result
    const g = this.target.get()!;
    if (g.target.length > 0) System.call(g.target, g.entry, g.args);
    return new hook.empty_object();
  }

  mint(args: hook.mint_args): hook.empty_object {
    this._add(args.to, args.value);
    return new hook.empty_object();
  }

  set_hook(args: hook.hook_args): hook.empty_object {
    this.target.put(args);
    return new hook.empty_object();
  }

  allowance(args: hook.allowance_args): hook.uint64 {
    return new hook.uint64();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
