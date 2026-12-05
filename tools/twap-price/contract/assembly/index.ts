// Entry point of the reference price feed. Each case is a method; its number is the first 4 bytes of the
// sha256 of the method name, the same rule koinos-precompiler-as uses (a test checks these numbers).
import { System, Protobuf } from "@koinos/sdk-as";
import { PriceFeed } from "./PriceFeed";
import { feed } from "./proto";

const contract = new PriceFeed();
const call = System.getArguments();
let out = new Uint8Array(0);

switch (call.entry_point) {
  case 0x90d08e58: { // configure
    contract.configure(Protobuf.decode<feed.pair_arguments>(call.args, feed.pair_arguments.decode));
    break;
  }
  case 0x567d318b: { // set_reserves
    contract.set_reserves(Protobuf.decode<feed.set_reserves_arguments>(call.args, feed.set_reserves_arguments.decode));
    break;
  }
  case 0xe7f0c49f: { // get_price_observation (read only)
    const r = contract.get_price_observation(Protobuf.decode<feed.pair_arguments>(call.args, feed.pair_arguments.decode));
    out = Protobuf.encode(r, feed.price_observation.encode);
    break;
  }
  case 0x2dc56ede: { // preview_accumulate (read only)
    const r = contract.preview_accumulate(Protobuf.decode<feed.preview_arguments>(call.args, feed.preview_arguments.decode));
    out = Protobuf.encode(r, feed.price_observation.encode);
    break;
  }
  default: {
    System.exit(1);
    break;
  }
}

System.exit(0, out);
