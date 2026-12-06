// TEST ONLY: a stand-in with the same write methods and argument layout as KoinCity's staking and token lock
// contracts on mainnet (entry points and field numbers from their ABIs, read 2026-12-06). It is NOT KoinCity's
// code: it only checks the arguments the page sends and who signed, then reports them in an event, so the
// end-to-end test can prove the page calls exactly what KoinCity expects. Deployed only on a local test chain.
import { System, Protobuf, authority } from "@koinos/sdk-as";
import { Reader, Writer } from "as-proto";

class Args {
  pool: u32 = 0;
  user: Uint8Array = new Uint8Array(0);
  amount: u64 = 0;
  kind: u32 = 0;

  static decode(reader: Reader, length: i32): Args {
    const end: usize = length < 0 ? reader.end : reader.ptr + length;
    const a = new Args();
    while (reader.ptr < end) {
      const tag = reader.uint32();
      switch (tag >>> 3) {
        case 1: a.pool = reader.uint32(); break;
        case 2: a.user = reader.bytes(); break;
        case 3: a.amount = reader.uint64(); break;
        default: System.revert("unexpected argument field"); break;
      }
    }
    return a;
  }

  // Event data: field 1 = what was called (1 claim, 2 unstake, 3 unlock), 2 = pool or lock id, 3 = user, 4 = amount.
  static encode(a: Args, w: Writer): void {
    w.uint32(8); w.uint32(a.kind);
    w.uint32(16); w.uint32(a.pool);
    if (a.user.length > 0) { w.uint32(26); w.bytes(a.user); }
    if (a.amount > 0) { w.uint32(32); w.uint64(a.amount); }
  }
}

const readArgs = (bytes: Uint8Array): Args => Protobuf.decode<Args>(bytes, Args.decode);

function report(kind: u32, a: Args): void {
  a.kind = kind;
  const impacted: Uint8Array[] = [];
  if (a.user.length > 0) impacted.push(a.user);
  System.event("koincity_double.called", Protobuf.encode(a, Args.encode), impacted);
}

function signedBy(user: Uint8Array): void {
  System.require(user.length == 25, "user must be an address");
  System.require(System.checkAuthority(authority.authorization_type.contract_call, user), "not signed by the user");
}

const call = System.getArguments();
switch (call.entry_point) {
  case 0xdd1b3c31: { // claim { contract uint32 = 1, user bytes = 2 }
    const a = readArgs(call.args);
    System.require(a.pool > 0 && a.amount == 0, "bad claim arguments");
    signedBy(a.user);
    report(1, a);
    break;
  }
  case 0x453c505b: { // unstake { contract = 1, user = 2, amount uint64 = 3 }
    const a = readArgs(call.args);
    System.require(a.pool > 0 && a.amount > 0, "bad unstake arguments");
    signedBy(a.user);
    report(2, a);
    break;
  }
  case 0xaa99387b: { // unlockTokenLock { value uint32 = 1 }
    const a = readArgs(call.args);
    System.require(a.pool > 0 && a.user.length == 0 && a.amount == 0, "bad unlock arguments");
    report(3, a);
    break;
  }
  default: {
    System.exit(1);
    break;
  }
}
System.exit(0, new Uint8Array(0));
