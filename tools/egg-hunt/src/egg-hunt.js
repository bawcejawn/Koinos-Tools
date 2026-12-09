// Easter egg hunt: the rules, as pure functions (no DOM, no network), so they are tested in Node and
// used by the page. TODO(new-tool): the real rules and the transaction plan.

import { formatUnits, isAddress } from '../../kit/src/chain-read.js';

/**
 * What the person will sign, in plain lines for the "Check before you sign" box.
 * from: their address; amount: BigInt in the smallest unit (8 decimals).
 */
export function describeAction({ from, amount }) {
  if (!isAddress(from)) throw new Error('That is not a Koinos address.');
  if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('Type an amount above 0.');
  return {
    lines: [
      `From your wallet: ${from}`,
      `Amount: ${formatUnits(amount, 8)}`,
      'TODO(new-tool): what the contract will do, in plain words.',
    ],
  };
}
