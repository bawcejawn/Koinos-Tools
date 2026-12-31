// Token locks on the report card: a lock counts only when the same checks as on the token lock page pass, and only
// for the tokens its own records keep locked for LONG_LOCK_DAYS or more. Anything else is an ordinary holder. Read only, no koilib.

import { encodeMessage, listAllowances } from '../../wallet-scanner/src/scanner.js';
import { TEMPLATE_CODE } from '../../token-lock/src/builds.js';
import { addressBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { createReader } from '../../kit/src/chain-read.js';
import { readerSetupProof } from '../../kit/src/setup-proof.js';

// Entry points of the token lock contract (tools/token-lock/src/abi.js; a test keeps them equal).
export const LOCK_ENTRY = Object.freeze({ initialize: 1192148610, get_info: 3179243600, get_locks_by_token: 803775682, held: 3255691853 });
/** Tokens that stay locked at least this long count as locked. */
export const LONG_LOCK_DAYS = 30;
const PAGE = 50;
const MAX_PAGES = 10;

const num = (fields, n) => {
  const v = fields[n]?.at(-1) ?? 0n;
  if (typeof v !== 'bigint') throw new Error('bad number in the node\'s answer');
  return v;
};

const min = (a, b) => (a < b ? a : b);

/** What a lock record still keeps locked at time `at` (ms): the contract's own rule (claimable() in TokenLock.ts). */
export function lockedAt({ amount, claimed, startMs, cliffMs, endMs }, at) {
  let open = 0n;
  if (at >= endMs) open = amount;
  else if (at >= cliffMs) open = endMs > startMs && at > startMs ? (amount * (at - startMs)) / (endMs - startMs) : 0n;
  return amount - (open > claimed ? open : claimed);
}

/**
 * Checks one holder that runs token lock code, for one token. Returns
 *   { ok: true, locked, soon, loose, staked, firstEndMs, lastEndMs }
 *       locked: stays locked for LONG_LOCK_DAYS or more; soon: locked now, open before that; loose: everything on it that
 *       is not in `locked`, so `soon` and staked tokens too (raw units); staked: it holds staking pool tokens;
 *       firstEndMs, lastEndMs: when the first and the last of the locks in `locked` end (in `soon`, when there are none);
 *   { ok: false, unread }        not confirmed as a clean lock (unread: a check could not be made).
 * state: readContractState's answer. codes: published builds (a test chain may add its own).
 */
export async function checkLockHolder(url, { address, token, balance, state, codes = TEMPLATE_CODE, options = {} }) {
  const bad = (unread = false) => ({ ok: false, unread, locked: 0n, soon: 0n, loose: BigInt(balance) });
  if (!(Object.hasOwn(codes, state.codeSha256) && state.flags?.call && state.flags?.transaction && state.flags?.upload)) return bad();
  const reader = createReader({ nodes: [url], fetch: options.fetchFn ?? ((...a) => globalThis.fetch(...a)), timeoutMs: options.timeoutMs ?? 15_000, retries: 2 });
  try {
    const info = decodeFields(await reader.readContract(address, LOCK_ENTRY.get_info));
    if (!info[1]?.[0]?.length || !(info[8]?.[0] instanceof Uint8Array)) return bad();
    const proof = await readerSetupProof(reader, address, { setupTransaction: bytesToBase64url(info[8][0]), setupHeight: num(info, 9) }, { initializeEntry: LOCK_ENTRY.initialize, codes });
    if (!proof.ok) return bad(Boolean(proof.unread));
    const given = await listAllowances(url, token, address, options);
    if (given.allowances.length) return bad();
    if (!given.supported || !given.complete || !given.named) return bad(true);

    const tokenBytes = await addressBytes(token);
    const held = num(decodeFields(await reader.readContract(address, LOCK_ENTRY.held, encodeMessage([[1, tokenBytes]]))), 1);
    // The later of the two clocks: a node that is behind, or a slow clock here, must not make a lock look longer.
    const head = (await reader.headInfo()).time;
    if (!(head > 0)) return bad(true);
    const now = BigInt(Math.max(head, Math.floor(options.nowMs ?? Date.now())));
    const later = now + BigInt(LONG_LOCK_DAYS) * 86_400_000n;
    let locked = 0n;
    let still = 0n;
    let recorded = 0n;
    const ends = { long: [], soon: [] };
    let start = 0n;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const list = decodeFields(await reader.readContract(address, LOCK_ENTRY.get_locks_by_token, encodeMessage([[1, tokenBytes], [2, start], [3, PAGE]])))[1] ?? [];
      for (const bytes of list) {
        const l = decodeFields(bytes);
        const lock = { amount: num(l, 5), claimed: num(l, 6), startMs: num(l, 7), cliffMs: num(l, 8), endMs: num(l, 9) };
        const long = lockedAt(lock, later);
        const today = lockedAt(lock, now);
        locked += long;
        still += today;
        recorded += lock.amount - lock.claimed;
        if (long > 0n) ends.long.push(lock.endMs);
        else if (today > 0n) ends.soon.push(lock.endMs);
        const id = num(l, 1);
        if (id <= start) throw new Error('the lock list is out of order');
        start = id;
      }
      if (list.length < PAGE) break; // past MAX_PAGES the rest is simply not credited
    }
    const total = BigInt(balance);
    const most = min(held, total);
    locked = min(locked, most);
    const soon = min(still, most) - locked;
    const dates = (ends.long.length ? ends.long : ends.soon).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { ok: true, unread: false, locked, soon, loose: total - locked, staked: held > recorded, firstEndMs: dates[0] ?? 0n, lastEndMs: dates.at(-1) ?? 0n };
  } catch (e) {
    return bad(e?.kind !== 'chain');
  }
}
