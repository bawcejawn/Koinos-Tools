// The escrow's checked sending pipeline (tools/escrow/src/escrow.js signAndSend), plus one last look: the block that
// holds the transaction can still have reverted it, and waiting for a block does not say so. Every tool that sends
// through that pipeline uses this, so a send that failed on chain is never shown as done. Browsers and Node.js 22+.

import { describeError as describePipelineError, signAndSend as signSendAndWait } from '../../escrow/src/escrow.js';
import { assertNotRevertedInBlock } from '../../koilib-fixes/src/index.js';

/** signAndSend, then an error (revertedInBlock) when the block reverted it. */
export async function signAndSend(options) {
  const sent = await signSendAndWait(options);
  await assertNotRevertedInBlock(options.provider, sent.transactionId, sent.blockNumber);
  return sent;
}

/** Plain words for an error. One the block itself reported is said as it is: it is final, never "try again in a minute". */
export function describeError(error, step) {
  if (error?.revertedInBlock) return String(error.message).replace(/^The block reverted it/, 'It failed on chain, so nothing changed');
  return describePipelineError(error, step);
}
