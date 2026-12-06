// TEST ONLY, never published: an attacker's throwaway code for the reward token's end-to-end test.
// Uploaded to an address BEFORE the real reward token code, it writes any record into any storage space of
// that address. The test then checks that initialize refuses such an address, and that a token whose info
// was faked this way is never shown as proven.
// Arguments: space (1 byte), key length (1 byte), key, then the record's bytes. authorize = the address's own
// signature, so its owner can upload other code over it.
import { System, Protobuf, Arrays, Crypto, authority, chain, value } from "@koinos/sdk-as";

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
const a = call.args;
const space = <u32>a[0];
const keyLength = <i32>a[1];
const key = a.slice(2, 2 + keyLength);
System.putBytes(new chain.object_space(false, me, space), key, a.slice(2 + keyLength));
System.exit(0, new Uint8Array(0));
