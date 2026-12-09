// TEST ONLY (see messages.js).
import { System, Storage, authority } from "@koinos/sdk-as";
import { planter } from "./proto";

function idKey(id: u64): Uint8Array {
  const k = new Uint8Array(8);
  for (let i = 0; i < 8; i++) k[i] = u8((id >> (u64(56) - u64(i) * 8)) & 0xff);
  return k;
}

export class Planter {
  plant(args: planter.plant_args): planter.empty_object {
    const deals = new Storage.Map<Uint8Array, planter.deal>(System.getContractId(), 0, planter.deal.decode, planter.deal.encode, () => new planter.deal());
    const d = new planter.deal();
    d.id = args.id;
    d.maker = args.maker;
    d.give_token = args.give_token;
    d.give_amount = args.give_amount;
    d.get_token = args.get_token;
    d.get_amount = 1;
    d.deadline = 0xfffffffffff;
    d.state = 1; // open
    deals.put(idKey(args.id), d);
    return new planter.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
