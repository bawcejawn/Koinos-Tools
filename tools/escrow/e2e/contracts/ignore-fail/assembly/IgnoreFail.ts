// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { ignf } from "./proto";

const COUNT_SPACE = 0;
const AUTHORIZE_SPACE = 1;

export class IgnoreFail {
  contractId: Uint8Array = System.getContractId();
  count: Storage.Obj<ignf.uint32> = new Storage.Obj(this.contractId, COUNT_SPACE, ignf.uint32.decode, ignf.uint32.encode, () => new ignf.uint32());
  auth: Storage.Obj<ignf.authorize_args> = new Storage.Obj(this.contractId, AUTHORIZE_SPACE, ignf.authorize_args.decode, ignf.authorize_args.encode, () => new ignf.authorize_args());

  poke(args: ignf.poke_args): ignf.empty_object {
    const c = this.count.get()!;
    c.value += 1;
    this.count.put(c);
    if (args.how == 1) System.fail("poke failed on purpose");
    if (args.how == 2) System.revert("poke reverted on purpose");
    return new ignf.empty_object();
  }

  call_ignore(args: ignf.call_args): ignf.uint32 {
    const res = System.call(args.target, args.entry, args.args);
    const code = res.code < 0 ? -res.code : res.code;
    const out = new ignf.uint32();
    out.value = code as u32;
    return out;
  }

  get_count(): ignf.uint32 {
    return this.count.get()!;
  }

  set_authorize(args: ignf.authorize_args): ignf.empty_object {
    this.auth.put(args);
    return new ignf.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    const a = this.auth.get()!;
    if (a.how == 1) System.fail("authorize failed on purpose");
    if (a.how == 2) {
      System.call(a.target, a.entry, a.args);
      return new authority.authorize_result(true);
    }
    return new authority.authorize_result(false);
  }
}
