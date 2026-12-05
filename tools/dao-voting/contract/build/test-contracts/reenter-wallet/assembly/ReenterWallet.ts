// TEST ONLY (see messages.js). Approves every contract call for its own address, and the first time it is
// asked after arm(), it first makes the armed call (into the escrow) and remembers its result code.
import { System, Storage, authority } from "@koinos/sdk-as";
import { rw } from "./proto";

export class ReenterWallet {
  contractId: Uint8Array = System.getContractId();
  armed: Storage.Obj<rw.arm_args> = new Storage.Obj(this.contractId, 0, rw.arm_args.decode, rw.arm_args.encode, () => new rw.arm_args());
  last: Storage.Obj<rw.uint32> = new Storage.Obj(this.contractId, 1, rw.uint32.decode, rw.uint32.encode, () => new rw.uint32());

  arm(args: rw.arm_args): rw.empty_object {
    this.armed.put(args);
    const l = new rw.uint32();
    l.value = 99;
    this.last.put(l);
    return new rw.empty_object();
  }

  get_last_code(): rw.uint32 {
    return this.last.get()!;
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    if (args.type != authority.authorization_type.contract_call) return new authority.authorize_result(false);
    const a = this.armed.get()!;
    if (a.target.length > 0) {
      this.armed.put(new rw.arm_args());
      const res = System.call(a.target, a.entry, a.args);
      const l = new rw.uint32();
      l.value = u32(res.code);
      this.last.put(l);
    }
    return new authority.authorize_result(true);
  }
}
