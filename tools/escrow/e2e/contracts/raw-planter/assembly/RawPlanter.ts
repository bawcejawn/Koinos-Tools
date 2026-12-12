// TEST ONLY: see messages.js. Writes raw bytes into any storage space of its own address.
import { System, Protobuf, Arrays, Crypto, authority, chain, value } from "@koinos/sdk-as";
import { raw_planter } from "./proto";

function isSignedBy(address: Uint8Array): bool {
  const field = System.getTransactionField("signatures");
  if (!field || !field.message_value) return false;
  const signatures = Protobuf.decode<value.list_type>(field.message_value!.value!, value.list_type.decode);
  const txId = System.getTransactionField("id")!.bytes_value;
  for (let i = 0; i < signatures.values.length; i++) {
    const publicKey = System.recoverPublicKey(signatures.values[i].bytes_value, txId);
    if (publicKey && Arrays.equal(Crypto.addressFromPublicKey(publicKey!), address)) return true;
  }
  return false;
}

export class RawPlanter {
  contractId: Uint8Array = System.getContractId();

  plant(args: raw_planter.plant_args): raw_planter.empty_object {
    System.require(isSignedBy(this.contractId), "only the address's own key plants");
    System.putBytes(new chain.object_space(false, this.contractId, args.space), args.key, args.value);
    return new raw_planter.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(isSignedBy(this.contractId));
  }
}
