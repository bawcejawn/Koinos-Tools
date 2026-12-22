// The example behind "Try an example with mistakes" on the pre-deploy checklist: a small tip jar with the mistakes
// the checklist looks for. Never build or upload it. test/example.test.js checks that each one is caught.

import { OLD_KOIN } from './predeploy-check.js';

export const EXAMPLE_SOURCE = `import { System, authority } from "@koinos/sdk-as";
import { tipjar } from "./proto/tipjar";

// This example has mistakes on purpose. Never upload it.
const KOIN = "${OLD_KOIN}";

export class TipJar {
  // Anyone may do anything as this contract!
  authorize(args: authority.authorize_arguments): authority.authorize_result {
    return new authority.authorize_result(true);
  }

  // Takes the tips out, and never asks who is calling.
  take_tips(args: tipjar.take_arguments): tipjar.empty {
    this.koin.transfer(this.contractId, args.to, args.amount);
    return new tipjar.empty();
  }
}
`;
