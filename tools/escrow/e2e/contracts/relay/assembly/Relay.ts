// TEST ONLY (see messages.js). Passes one call on to another contract.
import { System, authority } from "@koinos/sdk-as";
import { relay } from "./proto";

export class Relay {
  relay(args: relay.relay_args): relay.empty_object {
    const res = System.call(args.target, args.entry, args.args);
    // pass on the inner error, so a test can tell WHY the call was refused
    if (res.code != 0) System.revert(res.res.error != null ? res.res.error!.message : "the relayed call failed");
    return new relay.empty_object();
  }

  // the call's failure is caught and ignored: the transaction goes on (and is kept) as if nothing happened
  try_relay(args: relay.relay_args): relay.empty_object {
    System.call(args.target, args.entry, args.args);
    return new relay.empty_object();
  }

  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(false);
  }
}
