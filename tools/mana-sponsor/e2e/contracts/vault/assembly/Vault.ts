// TEST ONLY (see messages.js). Pulls tokens from a wallet that approved the vault.
import { System, Protobuf, authority } from "@koinos/sdk-as";
import { vault } from "./proto";

const TRANSFER: u32 = 0x27f576ca;

export class Vault {
  contractId: Uint8Array = System.getContractId();

  pull(args: vault.deposit_args): vault.empty_object {
    const t = new vault.transfer_args();
    t.from = args.from;
    t.to = this.contractId;
    t.value = args.amount;
    const r = System.call(args.token, TRANSFER, Protobuf.encode(t, vault.transfer_args.encode));
    if (r.code != 0) System.revert(r.res.error != null ? r.res.error!.message : "the pull failed");
    return new vault.empty_object();
  }

  deposit_to(args: vault.deposit_args): vault.empty_object {
    return this.pull(args);
  }

  deposit_other(args: vault.deposit_args): vault.empty_object {
    return this.pull(args);
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
