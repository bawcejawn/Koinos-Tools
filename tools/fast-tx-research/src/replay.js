// The race on the "Faster back-to-back transactions" page: when each of `count` sends lands in a block, once by
// waiting for a block between sends and once back to back. Plain arithmetic from two measured facts (a block about
// every 3 seconds, at most 10 waiting sends per account); no imports, no network, nothing is sent.

export const BLOCK_SECONDS = 3;
export const WAITING_LIMIT = 10; // the same number as PENDING_LIMIT in back-to-back.js (a test compares them)

export function race(count) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new RangeError('1 to 100 sends');
  const sends = Array.from({ length: count }, (_, i) => i);
  const waiting = sends.map((i) => i + 1); // one send per block
  const together = sends.map((i) => Math.floor(i / WAITING_LIMIT) + 1); // up to 10 in the same block
  const seconds = (blocks) => blocks.at(-1) * BLOCK_SECONDS;
  return {
    waiting: { blocks: waiting, seconds: seconds(waiting) },
    together: { blocks: together, seconds: seconds(together) },
  };
}
