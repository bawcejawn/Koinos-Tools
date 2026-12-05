// Reading a token's holder list for an airdrop. The token-holders reader skips a balance it could
// not read (a busy node) and remembers it in progress.failed for the next run. For an airdrop a
// silently missing holder is wrong, so read again until every balance is in, or refuse.

import { readMore } from '../../token-holders/src/holders.js';

/**
 * Read the holders, then try again for balances the node did not answer (up to `tries` times in all,
 * waiting `pauseMs` between). Throws when some are still missing: the list would be incomplete.
 */
export async function readAllHolders(url, progress, { tries = 4, pauseMs = 2000, read = readMore, sleep, ...options } = {}) {
  const signal = options.signal;
  const wait = sleep ?? ((ms) => new Promise((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
  }));
  await read(url, progress, options);
  for (let i = 1; i < tries && progress.failed.length > 0 && !signal?.aborted; i += 1) {
    await wait(pauseMs * i);
    if (signal?.aborted) break;
    await read(url, progress, { ...options, maxEntries: 0 });
  }
  if (signal?.aborted) throw new Error('stopped before the list was finished, so it was not used');
  if (progress.failed.length > 0) {
    throw new Error(`the node did not answer for ${progress.failed.length} holder balance(s), so the list would be incomplete. Try again in a minute, or use another node`);
  }
  return progress;
}
