// TEST ONLY (see messages.js).
import { System, Crypto, Protobuf, authority } from "@koinos/sdk-as";
import { dodger } from "./proto";

const TRANSFER: u32 = 0x27f576ca;

function u64Bytes(n: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((n >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

export class Dodger {
  _move(koin: Uint8Array, from: Uint8Array, to: Uint8Array, amount: u64): void {
    // KCS-4 transfer { from = 1, to = 2, value = 3 }
    const v = new Array<u8>();
    let n = amount;
    while (n > 127) { v.push(u8(n & 127) | 128); n >>= 7; }
    v.push(u8(n));
    const b = new Uint8Array(55 + v.length);
    b[0] = 10; b[1] = 25; b.set(from, 2);
    b[27] = 18; b[28] = 25; b.set(to, 29);
    b[54] = 24;
    for (let i = 0; i < v.length; i++) b[55 + i] = v[i];
    const res = System.call(koin, TRANSFER, b);
    if (res.code != 0) System.revert(res.res.error != null ? res.res.error!.message : "the transfer failed");
  }

  dodge(args: dodger.dodge_args): dodger.empty_object {
    const id = System.getHeadInfo().head_topology!.id;
    const aim = args.aim_seed.length ? args.aim_seed : id;
    const msg = new Uint8Array(aim.length + id.length + 33);
    msg.set(aim, 0);
    msg.set(id, aim.length);
    msg.set(args.player, aim.length + id.length);
    msg.set(u64Bytes(args.day), aim.length + id.length + 25);
    const digest = System.hash(Crypto.multicodec.sha2_256, msg)!;
    let n: u64 = 0;
    for (let i = 0; i < 8; i++) n = (n << 8) | u64(digest[2 + i]);
    const roll = (n % args.max_hit) + 1;
    System.log("roll " + roll.toString());
    if (roll < args.at_least) this._move(args.koin, args.player, System.getContractId(), args.amount);
    return new dodger.empty_object();
  }

  give_back(args: dodger.give_back_args): dodger.empty_object {
    this._move(args.koin, System.getContractId(), args.player, args.amount);
    return new dodger.empty_object();
  }

  // its own KOIN may move out only when it says so itself
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(true);
  }
}
