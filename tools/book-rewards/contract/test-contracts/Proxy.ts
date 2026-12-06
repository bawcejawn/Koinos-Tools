// TEST ONLY, never published: a contract that calls the reward token for whoever signs the transaction.
// Arguments: the token address (25 bytes), the entry point (4 bytes, big-endian), then that entry point's
// arguments. A refusal inside the token undoes the whole transaction with the token's own message, so the test
// sees exactly which rule refused it (the revert below is only a fallback).
// It checks that a wallet's signature does not let another contract claim in its name, that a contract can
// claim only for its own address, and how allowances and zero-value calls behave when a contract is the caller.
import { System } from "@koinos/sdk-as";

const call = System.getArguments();
const a = call.args;
const tokenAddress = a.slice(0, 25);
const entry: u32 = (<u32>a[25] << 24) | (<u32>a[26] << 16) | (<u32>a[27] << 8) | <u32>a[28];
const r = System.call(tokenAddress, entry, a.slice(29));
if (r.code != 0) {
  const e = r.res.error;
  System.revert(e && e.message ? "token said: " + e.message : "token call failed");
}
System.exit(0, new Uint8Array(0));
