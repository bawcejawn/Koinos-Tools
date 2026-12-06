// TEST ONLY (never uploaded anywhere but the local test chain): a fake "token" that tries to steal from the
// claims contract. When the claims contract calls its transfer (in claim), it calls a REAL token's
// transfer with from = the claims contract. The test checks the chain refuses it: the claims contract's
// authorize() only allows calls the claims contract itself makes.
// It can also pass add_recipients / open on to the claims contract (entries 2 and 3), to check a dApp a
// creator signs for can't change their draft, and claim (entry 4) to check no contract can claim a first-come airdrop.
// Built by `npm run build:test-relay --prefix tools/airdrop-claims/contract` into build-test/ (never shipped).
import { System, Storage, Protobuf, authority } from "@koinos/sdk-as";
import { claims } from "../assembly/proto";

const contractId = System.getContractId();
// [0] = the real token, [1] = the victim (the claims contract), [2] = the thief
const config: Storage.Obj<claims.recipients_event> = new Storage.Obj(
  contractId, 0, claims.recipients_event.decode, claims.recipients_event.encode, () => new claims.recipients_event()
);

const call = System.getArguments();
let out = new Uint8Array(0);
switch (call.entry_point) {
  case 0x5c721497: { // balance_of: says it holds a lot, so create accepts it
    const r = new claims.uint64();
    r.value = 1000000000000;
    out = Protobuf.encode(r, claims.uint64.encode);
    break;
  }
  case 0x27f576ca: { // transfer: the attack
    const c = config.get()!;
    const a = new claims.transfer_args();
    a.from = c.recipients[1].address;
    a.to = c.recipients[2].address;
    a.value = 1;
    const r = System.call(c.recipients[0].address, 0x27f576ca, Protobuf.encode(a, claims.transfer_args.encode));
    System.require(r.code == 0, "the real token refused the stolen transfer");
    break;
  }
  case 0x00000002: // hijack: pass add_recipients (0x00000002) or open (0x00000003) on to the claims
  case 0x00000003: { // contract ([1]), from inside a transaction the creator signed for this "dApp"
    const c = config.get()!;
    const entry: u32 = call.entry_point == 0x00000002 ? 0xd70463ab : 0x2348f998;
    const r = System.call(c.recipients[1].address, entry, call.args);
    // Pass the claims contract's own words on, so the test can see why it refused.
    System.require(r.code == 0, r.res.error != null && r.res.error!.message.length > 0 ? r.res.error!.message : "the claims contract refused the call");
    break;
  }
  case 0x00000004: { // claim: pass a first-come claim on to the claims contract ([1]), as a bot contract
    const c = config.get()!;  // claiming for many wallets in one transaction would
    const r = System.call(c.recipients[1].address, 0xdd1b3c31, call.args);
    System.require(r.code == 0, r.res.error != null && r.res.error!.message.length > 0 ? r.res.error!.message : "the claims contract refused the call");
    break;
  }
  case 0x00000001: { // setup: [token, victim, thief] as recipients (signed by this contract's key)
    System.requireAuthority(authority.authorization_type.contract_call, contractId);
    config.put(Protobuf.decode<claims.recipients_event>(call.args, claims.recipients_event.decode));
    break;
  }
  default:
    System.exit(1);
}
System.exit(0, out);
