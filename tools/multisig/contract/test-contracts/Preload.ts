// TEST ONLY, never published: an attacker's throwaway code for the multisig's end-to-end test.
// Uploaded to an address BEFORE the real multisig code, it writes the wallet_info it is given into the
// space the multisig uses for it (space 0): fake owners, and a set-up transaction that is not its own.
// The test then checks that initialize refuses such an address and that pages do not trust it.
// Any call writes the record; authorize = the address's own signature.
import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { multisig } from "../assembly/proto";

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

const me = System.getContractId();
const call = System.getArguments();
if (call.entry_point == 0x4a2dbd90) {
  System.exit(0, Protobuf.encode(new authority.authorize_result(isSignedBy(me)), authority.authorize_result.encode));
}
const info = Protobuf.decode<multisig.wallet_info>(call.args, multisig.wallet_info.decode);
new Storage.Obj<multisig.wallet_info>(me, 0, multisig.wallet_info.decode, multisig.wallet_info.encode, () => new multisig.wallet_info()).put(info);
System.exit(0, new Uint8Array(0));
