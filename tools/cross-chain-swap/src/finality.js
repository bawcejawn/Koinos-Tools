// AB-110 (A Few Pools audit, 2026-12-15; the same root cause as AB-148): a block that is not final can still be undone
// by a reorg. A lock read from such a block could vanish after the other side acted on it: the maker shows the secret
// for a lock that then disappears, or the taker locks real coins for a maker's lock that then disappears. So:
//   - a first claim (it shows the secret) and the taker's lock (it answers the maker's lock) wait until the lock they
//     rely on is in a FINAL block (EVM: the node's 'finalized' block; Koinos: the last irreversible block);
//   - a refund waits until its deadline is in a final block (the same rule: only final blocks decide);
//   - the lock is read again right before the claim is sent.
// No dependencies: the final block times are read by evm.js (evmFinalNow) and koinos.js (koinosFinalNow).

export const NOT_FINAL = 'The lock is not in a final block yet, so it could still be undone. Wait a few minutes (until its block is final) and try again.';
export const REFUND_NOT_FINAL = 'Refunds open once the deadline is in a final block (a few minutes after the deadline). Try again then.';

/** '' when `lock` was made in a block older than the newest final block (finalNow, ms), else NOT_FINAL. */
export function finalityProblem(lock, finalNow) {
  const made = Number(lock?.createdAt);
  const fin = Number(finalNow);
  // strictly before: on chains that make several blocks per second, a block with the same time can still be later
  return Number.isFinite(made) && made > 0 && Number.isFinite(fin) && made < fin ? '' : NOT_FINAL;
}

/** '' when the lock's deadline is in a final block (finalNow, ms), else REFUND_NOT_FINAL. */
export function refundTimeProblem(lock, finalNow) {
  const fin = Number(finalNow);
  return Number.isFinite(fin) && fin >= Number(lock?.deadline) ? '' : REFUND_NOT_FINAL;
}

/** The final time both nodes agree on (the earlier one); `second` may be undefined (no second node). */
export const bothFinal = (first, second) => (second === undefined ? Number(first) : Math.min(Number(first), Number(second)));
