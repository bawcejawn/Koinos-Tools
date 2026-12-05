// TEST ONLY, never published: an attacker's throwaway code for the token lock's end-to-end test.
// Uploaded to an address BEFORE the real token lock code, it writes fake records into the spaces the
// token lock uses: the lock_info it is given (space 0) and a fake stake of 10^12 for its caller in pool 1
// (spaces 4 and 5). The test then checks that initialize refuses such an address and that pages do not
// trust it. Any call: entry 0x01 = write the records; authorize = the address's own signature.
import { System, Storage, Protobuf, Arrays, Crypto, authority, value } from "@koinos/sdk-as";
import { token_lock } from "../assembly/proto";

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
const info = Protobuf.decode<token_lock.lock_info>(call.args, token_lock.lock_info.decode);
new Storage.Obj<token_lock.lock_info>(me, 0, token_lock.lock_info.decode, token_lock.lock_info.encode, () => new token_lock.lock_info()).put(info);
const key = new Uint8Array(8);
key[7] = 1;
const pool = new token_lock.pool();
pool.id = 1;
pool.total_staked = 1000000000000;
new Storage.Map<Uint8Array, token_lock.pool>(me, 4, token_lock.pool.decode, token_lock.pool.encode, () => new token_lock.pool()).put(key, pool);
const stake = new token_lock.stake();
stake.pool_id = 1;
stake.staked = 1000000000000;
const caller = System.getCaller().caller;
const sk = new Uint8Array(8 + caller.length);
sk.set(key, 0);
sk.set(caller, 8);
new Storage.Map<Uint8Array, token_lock.stake>(me, 5, token_lock.stake.decode, token_lock.stake.encode, () => new token_lock.stake()).put(sk, stake);
System.exit(0, new Uint8Array(0));
