// The escrow's checked sending pipeline (tools/escrow/src/escrow.js signAndSend) for the other tools that send
// through it (token locks, launches and multisig have their own, in tools/token-lock/src/lock.js). The pipeline
// itself reads the block's receipt before it returns, so a send that failed on chain is never shown as done.
// Don't read the block again here: one more read that fails would turn a confirmed send into "not confirmed".
// Browsers and Node.js 22+.

import { describeError as describePipelineError } from '../../escrow/src/escrow.js';

export { signAndSend } from '../../escrow/src/escrow.js';

/** Plain words for an error. One the block itself reported is said as it is: it is final, never "try again in a minute". */
export function describeError(error, step) {
  if (error?.revertedInBlock) return String(error.message).replace(/^The block reverted it/, 'It failed on chain, so nothing changed');
  return describePipelineError(error, step);
}
