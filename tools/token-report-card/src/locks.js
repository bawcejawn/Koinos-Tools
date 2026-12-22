// Token locks on the report card: a lock counts only when the same checks as on the token lock page pass, and only
// for the tokens its own records say are still locked. Anything else is an ordinary holder. Read only, no koilib.

import { encodeMessage, listAllowances } from '../../wallet-scanner/src/scanner.js';
import { TEMPLATE_CODE } from '../../token-lock/src/builds.js';
import { addressBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { createReader } from '../../kit/src/chain-read.js';
import { readerSetupProof } from '../../kit/src/setup-proof.js';

// Entry points of the token lock contract (tools/token-lock/src/abi.js; a test keeps them equal).
export const LOCK_ENTRY = Object.freeze({ initialize: 1192148610, get_info: 3179243600, get_locks_by_token: 803775682, held: 3255691853 });
const PAGE = 50;
const MAX_PAGES = 10;

const num = (fields, n) => {
  const v = fields[n]?.at(-1) ?? 0n;
  if (typeof v !== 'bigint') throw new Error('bad number in the node\'s answer');
  return v;
};

/**
 * Checks one holder that runs token lock code, for one token. Returns
 *   { ok: true, locked, loose }  locked: still locked by its own records; loose: on it, but not locked or staked (raw units);
 *   { ok: false, unread }        not confirmed as a clean lock (unread: a check could not be made).
 * state: readContractState's answer. codes: published builds (a test chain may add its own).
 */
export async function checkLockHolder(url, { address, token, balance, state, codes = TEMPLATE_CODE, options = {} }) {
  const bad = (unread = false) => ({ ok: false, unread, locked: 0n, loose: BigInt(balance) });
  if (!(Object.hasOwn(codes, state.codeSha256) && state.flags?.call && state.flags?.transaction && state.flags?.upload)) return bad();
  const reader = createReader({ nodes: [url], fetch: options.fetchFn ?? ((...a) => globalThis.fetch(...a)), timeoutMs: options.timeoutMs ?? 15_000, retries: 2 });
  try {
    const info = decodeFields(await reader.readContract(address, LOCK_ENTRY.get_info));
    if (!info[1]?.[0]?.length || !(info[8]?.[0] instanceof Uint8Array)) return bad();
    const proof = await readerSetupProof(reader, address, { setupTransaction: bytesToBase64url(info[8][0]), setupHeight: num(info, 9) }, { initializeEntry: LOCK_ENTRY.initialize, codes });
    if (!proof.ok) return bad(Boolean(proof.unread));
    const given = await listAllowances(url, token, address, options);
    if (given.allowances.length) return bad();
    if (!given.supported || !given.complete) return bad(true);

    const tokenBytes = await addressBytes(token);
    const held = num(decodeFields(await reader.readContract(address, LOCK_ENTRY.held, encodeMessage([[1, tokenBytes]]))), 1);
    let locked = 0n;
    let claimable = 0n;
    let start = 0n;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const list = decodeFields(await reader.readContract(address, LOCK_ENTRY.get_locks_by_token, encodeMessage([[1, tokenBytes], [2, start], [3, PAGE]])))[1] ?? [];
      for (const bytes of list) {
        const l = decodeFields(bytes);
        const left = num(l, 5) - num(l, 6);
        const free = num(l, 12);
        locked += left > free ? left - free : 0n;
        claimable += free;
        const id = num(l, 1);
        if (id <= start) throw new Error('the lock list is out of order');
        start = id;
      }
      if (list.length < PAGE) break; // past MAX_PAGES the rest is simply not credited
    }
    const total = BigInt(balance);
    const min = (a, b) => (a < b ? a : b);
    locked = min(locked, min(held, total));
    // Not in any lock or pool record, or already unlocked.
    const loose = min((total > held ? total - held : 0n) + claimable, total - locked);
    return { ok: true, unread: false, locked, loose };
  } catch (e) {
    return bad(e?.kind !== 'chain');
  }
}
