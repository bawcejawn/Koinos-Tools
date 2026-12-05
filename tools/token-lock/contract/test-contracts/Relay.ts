// TEST ONLY, never published: a "dApp" contract that calls the token lock inside a transaction a wallet
// signed for it. Its arguments are [25-byte contract address][4-byte entry point, big endian][the
// arguments for that call]; it makes that call and fails with the callee's error if it fails.
import { System } from "@koinos/sdk-as";

const call = System.getArguments();
const a = call.args;
System.require(a.length >= 29, "arguments too short");
const target = a.slice(0, 25);
const entry: u32 = (<u32>a[25] << 24) | (<u32>a[26] << 16) | (<u32>a[27] << 8) | <u32>a[28];
const r = System.call(target, entry, a.slice(29));
if (r.code != 0) {
  System.fail(r.res.error && r.res.error!.message.length > 0 ? r.res.error!.message : "the relayed call failed");
}
System.exit(0, new Uint8Array(0));
