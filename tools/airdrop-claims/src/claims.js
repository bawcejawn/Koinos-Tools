// Airdrop claims: build the operations the page asks the wallet to sign, read airdrops and claims, and
// say in plain words what an airdrop's end date means. Works in Node and in the browser (koilib).
// Nothing here signs or sends: the page hands the operations to the person's own wallet.
//
// The contract (tools/airdrop-claims/contract) keeps the whole list on chain, so anyone can look up
// every claim waiting for an address with nothing else to download.

import { Contract, utils } from 'koilib';
import { CLAIMS_ABI, ENTRY } from './abi.js';
import { checkSetupProof } from '../../token-lock/src/lock.js';
import { base64ToBytes, readContractState, rpc, sha256Hex } from '../../upgrade-transparency/src/upgrades.js';
import { MAINNET_TOKENS, listAllowances } from '../../allowances/src/allowances.js';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import { checkUpgraderChoice, describeUpgrade, readUpgrade } from '../../kit/src/upgrade.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const TEMPLATE = 'koinos-tools-airdrop-claims/6';
// SHA-256 of contract/build/airdrop-claims.wasm (= contract/wasm.sha256; a test keeps them equal).
export const CLAIMS_SHA256 = '856af71a04c034b960b96aad2e6f2219a8ce18ba678dd8162e1cd3a8f3fb9815';
// Earlier builds this site published, so a contract running one is named, not just refused. None is on mainnet.
// Builds 1 and 2 counted tokens already in the contract as a new airdrop's deposit and did not measure payouts
// (audit AB-012, AB-013), so the pages no longer set up airdrops on them.
// Build 3 could be uploaded over records planted by other code, with no set-up proof (audit AB-125).
// Build 4 (/4) was sealed for good; build 5 (/5, Carl 2026-12-16) is the same contract with the shared upgrade rule
// (tools/kit/src/upgrade.js), so the shared contract can be fixed openly. /4 was never deployed.
// Build 6 (/6, audit 2026-12-21) takes a per-transaction busy lock in every action and reads an airdrop again after
// the creator's authority check. /5 was never deployed.
export const OLD_BUILDS = Object.freeze({
  '0ddf78d0ed7b6b9bac032af016e267438991dcbe9abbb0b4eefa12929f71a3cf': Object.freeze({ build: 5, template: 'koinos-tools-airdrop-claims/5', usable: false, firstCome: true, upgradeRule: true }),
  '91d5389a4ce9d6130504a16cad7fbdb5e62e134bba13a11cde3c71eb2c85d125': Object.freeze({ build: 4, template: 'koinos-tools-airdrop-claims/4', usable: false, firstCome: true }),
  '97dda127b1b46c1913b07512519d8388c24bdf13b0859b5e6f0c51a674d1ee98': Object.freeze({ build: 3, template: 'koinos-tools-airdrop-claims/3', usable: false, firstCome: true }),
  e6ca7a496128a0ab69e7699b814067a029f7debf14d12971d99b1d9cd0dc9a8d: Object.freeze({ build: 2, template: 'koinos-tools-airdrop-claims/2', usable: false, firstCome: true }),
  cd206f85c6d68ae236a4cf61905ac14309c5920495022a5b4f3f97e38cf48b90: Object.freeze({ build: 1, template: 'koinos-tools-airdrop-claims/1', usable: false, firstCome: false }),
  '60e2eea02823fc7d8441adef08108901013652e43ad599c0d57608c82e49494e': Object.freeze({ build: 0, template: 'koinos-tools-airdrop-claims/1', usable: false, firstCome: false }),
});
export const CURRENT_BUILD = Object.freeze({ build: 6, template: TEMPLATE, usable: true, firstCome: true, upgradeRule: true });
/** What this site knows about a claims contract build, by its code fingerprint (null = not ours). */
export const buildOf = (sha) => (sha === CLAIMS_SHA256 ? CURRENT_BUILD : OLD_BUILDS[sha] ?? null);
/** sha256 -> template of every usable build with the upgrade rule: the codes a claims contract may run, or be set up with. */
export const UPGRADE_CODES = Object.freeze(Object.fromEntries(
  [[CLAIMS_SHA256, CURRENT_BUILD], ...Object.entries(OLD_BUILDS)].filter(([, b]) => b.usable && b.upgradeRule).map(([sha, b]) => [sha, b.template]),
));
// The shared claims contract on each network. Empty until Carl uploads it on mainnet (see README).
export const CLAIMS_CONTRACTS = Object.freeze({ mainnet: '' });

export const LIMITS = Object.freeze({
  perCall: 100, // addresses per add_recipients call (the contract's own limit)
  perTransaction: 2, // add_recipients calls per transaction (keeps each one well inside a block)
  recipients: 100000,
  title: 60,
  minExpiryMs: 86400000,
  maxExpiryMs: 315576000000,
});
export const DAY_MS = 86400000;
/** How many transactions planClaimTransactions makes for n addresses. */
export const transactionCount = (n) => 1 + Math.ceil(Math.max(0, Math.ceil(n / LIMITS.perCall) - 1) / LIMITS.perTransaction);
export const STATUS = Object.freeze({ 0: 'draft', 1: 'open', 2: 'cancelled' });
// How an airdrop shares out its tokens (campaign.mode).
export const MODES = Object.freeze({ list: 0, shrinking: 1, share: 2 });
export const MODE_NAMES = Object.freeze({ 0: 'list', 1: 'shrinking', 2: 'share' });
export const FIRST_COME = Object.freeze({ maxClaims: 100000, maxRatePpm: 100000, ppm: 1000000n });

export class ClaimsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ClaimsError';
  }
}
const refuse = (m) => {
  throw new ClaimsError(m);
};

const isAddress = (a) => typeof a === 'string' && utils.isChecksumAddress(a);
const big = (v) => BigInt(v ?? 0);

export function claimsContract(id, provider, signer) {
  if (!isAddress(id)) refuse('The claims contract address is not a Koinos address.');
  return new Contract({ id, abi: CLAIMS_ABI, provider, signer });
}

export function checkTitle(title = '') {
  if (title.length > LIMITS.title) refuse(`The name can be at most ${LIMITS.title} characters.`);
  if (!/^[\x20-\x7e]*$/.test(title)) refuse('The name can only use plain letters, numbers, spaces and signs.');
  return title;
}

// Time to allow for each transaction of the setup, so the airdrop can still open with a day to spare.
export const SETUP_MS_PER_TRANSACTION = 2 * 60_000;
export const SETUP_SPARE_MS = 60 * 60_000;
/** The earliest end date a plan of `transactions` transactions may pick (ms). */
export const earliestExpiry = (nowMs, transactions = 1) => nowMs + LIMITS.minExpiryMs + SETUP_SPARE_MS + transactions * SETUP_MS_PER_TRANSACTION;

/**
 * Checks an end date (ms since 1970, 0 = never) against the chain's current time. The contract opens an
 * airdrop only while its end date is at least 1 day away, so the setup time (transactions) is added.
 */
export function checkExpiry(expires, nowMs, transactions = 1) {
  const e = Number(expires);
  if (e === 0) return 0;
  if (!Number.isSafeInteger(e) || e < 0) refuse('The end date is not a date.');
  const first = earliestExpiry(nowMs, transactions);
  if (e < first) refuse(`The end date must be at least ${new Date(first).toISOString().slice(0, 16).replace('T', ' ')} UTC: people need at least 1 day, and setting it up takes time.`);
  if (e > nowMs + LIMITS.maxExpiryMs - DAY_MS) refuse('The end date must be less than 10 years away.');
  return e;
}

/** rows: [{ address, amount (BigInt, smallest unit) }] -> groups of at most LIMITS.perCall, no repeats. */
const U64_MAX = 2n ** 64n - 1n;

export function checkRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) refuse('The list is empty.');
  if (rows.length > LIMITS.recipients) refuse(`At most ${LIMITS.recipients} addresses.`);
  const seen = new Set();
  for (const r of rows) {
    if (!isAddress(r.address)) refuse(`Not a Koinos address: ${r.address}`);
    if (seen.has(r.address)) refuse(`${r.address} is in the list twice.`);
    seen.add(r.address);
    if (big(r.amount) <= 0n) refuse(`${r.address}: the amount must be more than 0.`);
    if (big(r.amount) > U64_MAX) refuse(`${r.address}: that amount is more than a Koinos token can hold.`);
  }
  const total = rows.reduce((s, r) => s + big(r.amount), 0n);
  // Audit AB-146: the total is written as a u64: past it, it would wrap to a tiny number.
  if (total > U64_MAX) refuse('All the amounts together are more than a Koinos token can hold. Split the list.');
  return total;
}

// ---- first-come airdrops (build 2): the same math as the contract, in exact whole numbers ----

/** sum of floor((a*i + b) / m) for i = 0 .. n-1 (BigInt): the contract's floorSum, step for step. */
export function floorSum(n, m, a, b) {
  let ans = 0n;
  for (;;) {
    if (a >= m) {
      ans += (((n - 1n) * n) / 2n) * (a / m);
      a %= m;
    }
    if (b >= m) {
      ans += n * (b / m);
      b %= m;
    }
    const yMax = a * n + b;
    if (yMax < m) break;
    n = yMax / m;
    b = yMax % m;
    [m, a] = [a, m];
  }
  return ans;
}

// Mode 1, as the contract does it (see shrinkingAmount in contract/assembly/AirdropClaims.ts): claim k gets
// a - ceil(k*P/Q), P = 2*(n*a - total), Q = n*(n-1); the R units left over go 1 each to claims 1 .. R.
function shrinkingParts(total, first, n) {
  const T = big(total);
  const A = big(first);
  const N = big(n);
  const P = 2n * (N * A - T);
  const Q = N * (N - 1n);
  const R = T - (N * A - floorSum(N, Q, P, Q - 1n));
  return { A, P, Q, R };
}

/** What claim number k (0 = the first) gets in mode 1 (BigInt). */
export function shrinkingAmount(total, first, n, k) {
  const { A, P, Q, R } = shrinkingParts(total, first, n);
  const K = big(k);
  const amount = A - (K * P + Q - 1n) / Q + (K >= 1n && K <= R ? 1n : 0n);
  return amount > 0n ? amount : 0n; // like the contract: never below 0
}

/** What the first k claims of mode 1 get together (BigInt). */
export function shrinkingCum(total, first, n, k) {
  const { A, P, Q, R } = shrinkingParts(total, first, n);
  const K = big(k);
  if (K <= 0n) return 0n;
  const extra = K - 1n < R ? K - 1n : R;
  return K * A - floorSum(K, Q, P, Q - 1n) + extra;
}

/** Mode 2: what one claim gets when `left` is left. */
export const shareAmount = (left, ratePpm) => (big(left) * big(ratePpm)) / FIRST_COME.ppm;

/** What the next claim of an airdrop gets (0n = none left), from its campaign as read (campaignFrom). */
export function nextAmount(c) {
  if (c.mode === 'shrinking') return c.claims >= c.maxClaims ? 0n : shrinkingAmount(c.total, c.firstAmount, c.maxClaims, c.claims);
  if (c.mode === 'share') {
    if (c.maxClaims !== 0 && c.claims >= c.maxClaims) return 0n;
    return shareAmount(c.total - c.claimed - c.burned, c.ratePpm);
  }
  return 0n;
}

/** "0.001" (percent) -> 10 (millionths, the contract's rate_ppm). At most 4 digits after the dot. */
export function percentToPpm(text) {
  const t = String(text ?? '').trim().replace(/%$/, '').trim();
  const m = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(t);
  if (!m) refuse('Type the share as a percent, like 0.001 or 1 (at most 4 digits after the dot).');
  return Number(m[1]) * 10000 + Number((m[2] ?? '').padEnd(4, '0'));
}

/** 10 -> "0.001%". */
export function ppmToPercent(ppm) {
  const n = Number(ppm);
  const whole = Math.floor(n / 10000);
  const frac = String(n % 10000).padStart(4, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''}%`;
}

/**
 * Checks first-come settings the way the contract does, and says what goes wrong in plain words.
 * { mode: 'shrinking' | 'share', total, firstAmount, maxClaims, ratePpm, eligibleToken, minHolding } (amounts in
 * the smallest unit). Returns the settings, cleaned.
 */
export function checkFirstCome({ mode, total, firstAmount = 0n, maxClaims = 0, ratePpm = 0, eligibleToken = '', minHolding = 0n }) {
  const T = big(total);
  if (T <= 0n) refuse('The total must be more than 0.');
  const n = Number(maxClaims);
  if (!Number.isSafeInteger(n) || n < 0) refuse('The number of claims must be a whole number.');
  if (eligibleToken) {
    if (!isAddress(eligibleToken)) refuse('The holders\' token is not a Koinos address.');
    if (big(minHolding) <= 0n) refuse('Say how many of the holders\' token a wallet must hold (more than 0).');
  } else if (big(minHolding) !== 0n) refuse('A minimum holding needs a holders\' token.');
  if (mode === 'shrinking') {
    const a = big(firstAmount);
    if (n < 2 || n > FIRST_COME.maxClaims) refuse(`The number of claims must be 2 to ${FIRST_COME.maxClaims.toLocaleString('en-US')}.`);
    if (a <= 0n || a > T) refuse('The first claim must be more than 0 and at most the total.');
    if (a * BigInt(n) < T) refuse(`The first claim is too small: with ${n.toLocaleString('en-US')} claims it must be at least the total divided by ${n.toLocaleString('en-US')}, or the total is never all given out.`);
    if (shrinkingAmount(T, a, n, n - 1) < 1n) refuse('The first claim is too big: the last claims would get nothing. Lower the first claim or the number of claims.');
    return { mode: MODES.shrinking, total: T, firstAmount: a, maxClaims: n, ratePpm: 0, eligibleToken, minHolding: big(minHolding) };
  }
  if (mode === 'share') {
    const r = Number(ratePpm);
    if (!Number.isSafeInteger(r) || r < 1 || r > FIRST_COME.maxRatePpm) refuse('The share must be from 0.0001% to 10% of what is left.');
    if (n > FIRST_COME.maxClaims) refuse(`At most ${FIRST_COME.maxClaims.toLocaleString('en-US')} claims.`);
    if (shareAmount(T, r) <= 0n) refuse('The first claim would get nothing: use a bigger total or a bigger share.');
    return { mode: MODES.share, total: T, firstAmount: 0n, maxClaims: n, ratePpm: r, eligibleToken, minHolding: big(minHolding) };
  }
  return refuse('Pick how the airdrop shares out its tokens.');
}

/**
 * Mode 1: the first claim amounts the contract accepts for this total and number of claims, as
 * { min, max } (BigInt, smallest unit), or null when none works (too few units for that many claims).
 */
export function shrinkingFirstRange(total, n) {
  const T = big(total);
  const N = BigInt(n);
  if (T <= 0n || N < 2n) return null;
  const min = (T + N - 1n) / N;
  const ok = (a) => a <= T && shrinkingAmount(T, a, n, n - 1) >= 1n;
  if (!ok(min)) return null;
  let lo = min;
  let hi = T;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (ok(mid)) lo = mid;
    else hi = mid - 1n;
  }
  return { min, max: lo };
}

/**
 * The amounts claim by claim, for the page's chart and table: up to `points` evenly spread claims (always the
 * first and the last), each { claim (1 = first), amount, given (all claims up to and with it) }. Also how many
 * claims it takes to give out half and 90% of the total. Works on checkFirstCome settings.
 */
export function firstComeSchedule(s, { points = 60, limit = FIRST_COME.maxClaims } = {}) {
  const T = big(s.total);
  const out = [];
  const examples = [];
  const exampleClaims = (count) => [...new Set([1, 2, 3, 10, 100, 1000, Math.ceil(count / 2), count])].filter((k) => k >= 1 && k <= count).sort((a, b) => a - b);
  let half = null;
  let ninety = null;
  let count;
  if (s.mode === MODES.shrinking) {
    count = s.maxClaims;
    const at = (k) => ({ claim: k + 1, amount: shrinkingAmount(T, s.firstAmount, count, k), given: shrinkingCum(T, s.firstAmount, count, k + 1) });
    for (const k of spread(count, points)) out.push(at(k));
    for (const k of exampleClaims(count)) examples.push(at(k - 1));
    // The cumulative amount only goes up, so search for the halfway and 90% points.
    half = 1 + firstReaching((k) => shrinkingCum(T, s.firstAmount, count, k + 1) * 2n >= T, count);
    ninety = 1 + firstReaching((k) => shrinkingCum(T, s.firstAmount, count, k + 1) * 10n >= T * 9n, count);
  } else {
    // Each claim leaves (1 - share) of what was left: walk it (whole units, like the contract), up to a limit.
    const cap = s.maxClaims === 0 ? limit : Math.min(s.maxClaims, limit);
    const all = [];
    let left = T;
    for (let k = 0; k < cap; k++) {
      const amount = shareAmount(left, s.ratePpm);
      if (amount === 0n) break;
      left -= amount;
      all.push({ claim: k + 1, amount, given: T - left });
      if (half === null && (T - left) * 2n >= T) half = k + 1;
      if (ninety === null && (T - left) * 10n >= T * 9n) ninety = k + 1;
    }
    count = all.length;
    for (const k of spread(count, points)) out.push(all[k]);
    for (const k of exampleClaims(count)) examples.push(all[k - 1]);
  }
  const last = out.length ? out[out.length - 1] : null;
  return { points: out, examples, claims: count, first: out[0]?.amount ?? 0n, last: last?.amount ?? 0n, given: last?.given ?? 0n, left: T - (last?.given ?? 0n), half, ninety };
}

function spread(count, points) {
  if (count <= 0) return [];
  if (count <= points) return Array.from({ length: count }, (_, i) => i);
  const set = new Set();
  for (let i = 0; i < points; i++) set.add(Math.round((i * (count - 1)) / (points - 1)));
  return [...set].sort((a, b) => a - b);
}

function firstReaching(test, count) {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

async function op(contract, name, args) {
  const { operation } = await contract.functions[name](args, { onlyOperation: true });
  return operation;
}

/**
 * Does this token have KCS-4 allowances (approve)? Reads allowance(token, token), which a token without them
 * refuses. The claims contract pulls the total itself (audit AB-012), so such a token gets an approve first.
 */
export async function tokenHasApprove(provider, token) {
  if (!isAddress(token)) refuse('The token is not a Koinos address.');
  const self = utils.decodeBase58(token);
  try {
    await provider.readContract({ contract_id: token, entry_point: 0x32f09fa1, args: utils.encodeBase64url(new Uint8Array([0x0a, 25, ...self, 0x12, 25, ...self])) });
    return true;
  } catch (e) {
    // Only the token refusing the call means "no approve". A busy or unreachable node is not an answer: guessing
    // would build the wrong transaction (independent review, Dec 9).
    if (isNetworkError(e)) refuse('Could not ask the token whether it has approve (the node did not answer). Nothing was sent: try again.');
    return false;
  }
}

/** True for a failed or busy connection (no answer from the token at all). */
export function isNetworkError(e) {
  const m = String(e?.message ?? e ?? '');
  return e?.name === 'TypeError' || e?.name === 'AbortError' || e?.name === 'TimeoutError'
    || /failed to fetch|fetch failed|network|timed? ?out|ECONN|ENOTFOUND|EAI_AGAIN|socket|\b(429|502|503|504)\b|too many requests/i.test(m);
}

// The creator's approve for the claims contract to pull exactly the total (only for tokens that have approve).
const approveFor = async (token, creator, claimsId, total) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve(
  { owner: creator, spender: claimsId, value: total.toString() }, { onlyOperation: true })).operation;

/**
 * The transactions for a whole claim airdrop, in order. Each is a list of operations.
 *  1. approve (tokens that have it) + create, which pulls the total from the creator, + approve 0 (+ the first addresses)
 *  2.. more addresses, LIMITS.perTransaction calls of LIMITS.perCall each
 *  last: open (in the last address transaction).
 * nextId: get_info.next_id read just before. create must get exactly this number (expected_id), or the
 * whole first transaction is refused and nothing moves: the plan can never add to another airdrop.
 */
export async function planClaimTransactions({ contract: claimsId, token, creator, rows, expires = 0, title = '', nextId, approve = false }) {
  if (!isAddress(token)) refuse('The token is not a Koinos address.');
  if (!isAddress(creator)) refuse('Your wallet address is not a Koinos address.');
  if (token === claimsId || creator === claimsId) refuse('The token and your wallet must not be the claims contract.');
  const total = checkRows(rows);
  if (rows.some((r) => r.address === claimsId)) refuse('The claims contract can not be in the list.');
  checkTitle(title);
  const c = claimsContract(claimsId);
  const id = big(nextId);
  if (id <= 0n) refuse('Read the next airdrop number first.');
  const first = [
    ...(approve ? [await approveFor(token, creator, claimsId, total)] : []),
    await op(c, 'create', { creator, token, total: total.toString(), expires: String(expires), title, expected_id: id.toString() }),
    // audit 2026-12-19: a token that takes the creator's signature instead of the allowance leaves the allowance
    // unspent, and new code (the open upgrade rule) could use it later: set it back to 0 in the same transaction
    ...(approve ? [await approveFor(token, creator, claimsId, 0n)] : []),
  ];
  const adds = [];
  for (let i = 0; i < rows.length; i += LIMITS.perCall) {
    const part = rows.slice(i, i + LIMITS.perCall).map((r) => ({ address: r.address, amount: big(r.amount).toString() }));
    adds.push(await op(c, 'add_recipients', { id: id.toString(), recipients: part }));
  }
  const txs = [first];
  // The first transaction also carries the first address call, so a small airdrop is one or two signatures.
  first.push(adds.shift());
  while (adds.length) txs.push(adds.splice(0, LIMITS.perTransaction));
  txs[txs.length - 1].push(await op(c, 'open', { id: id.toString() }));
  return { id, total, expires: Number(expires), transactions: txs };
}

/**
 * A first-come airdrop is ONE transaction: approve (tokens that have it), create with the rules (it pulls the
 * total from the creator), approve 0 (no allowance left behind), open. nextId: get_info.next_id read just before (create refuses any other number).
 */
export async function planFirstComeTransaction({ contract: claimsId, token, creator, expires = 0, title = '', nextId, approve = false, ...settings }) {
  if (!isAddress(token)) refuse('The token is not a Koinos address.');
  if (!isAddress(creator)) refuse('Your wallet address is not a Koinos address.');
  if (token === claimsId || creator === claimsId) refuse('The token and your wallet must not be the claims contract.');
  const s = checkFirstCome(settings);
  if (s.eligibleToken === claimsId) refuse('The holders\' token must not be the claims contract.');
  checkTitle(title);
  const id = big(nextId);
  if (id <= 0n) refuse('Read the next airdrop number first.');
  const c = claimsContract(claimsId);
  const operations = [
    ...(approve ? [await approveFor(token, creator, claimsId, s.total)] : []),
    await op(c, 'create', {
      creator, token, total: s.total.toString(), expires: String(expires), title, expected_id: id.toString(),
      mode: s.mode, first_amount: s.firstAmount.toString(), max_claims: s.maxClaims, rate_ppm: s.ratePpm,
      eligible_token: s.eligibleToken || undefined, min_holding: s.minHolding.toString(),
    }),
    ...(approve ? [await approveFor(token, creator, claimsId, 0n)] : []), // any unspent allowance back to 0
    await op(c, 'open', { id: id.toString() }),
  ];
  return { id, total: s.total, expires: Number(expires), settings: s, transactions: [operations] };
}

// minAmount (first come): refuse on chain if someone claimed first and this claim would now get less.
export const claimOperation = (claimsId, id, address, minAmount = 0n) => op(claimsContract(claimsId), 'claim', { id: String(id), address, min_amount: big(minAmount).toString() });
export const cancelOperation = (claimsId, id) => op(claimsContract(claimsId), 'cancel', { id: String(id) });
export const openOperation = (claimsId, id) => op(claimsContract(claimsId), 'open', { id: String(id) });
export const burnExpiredOperation = (claimsId, id) => op(claimsContract(claimsId), 'burn_expired', { id: String(id) });

/**
 * The one-time upload of the shared contract (Carl does this on mainnet himself). All three "authorizes"
 * switches are on, so the contract's own authorize() decides, and it says no to new code forever.
 */
/** The set-up: the upload (deployOperation), then initialize in the same transaction (AB-125: the set-up proof). */
/** Upload + initialize in one transaction. upgrader: the separate upgrade wallet, or '' to seal the code for good. */
export async function deployOperations(claimsId, bytecode, upgrader = '') {
  const init = (await claimsContract(claimsId).functions.initialize(upgrader ? { upgrader } : {}, { onlyOperation: true })).operation;
  return [deployOperation(claimsId, bytecode), init];
}

export function deployOperation(claimsId, bytecode) {
  if (!isAddress(claimsId)) refuse('Not a Koinos address.');
  return {
    upload_contract: {
      contract_id: claimsId,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(CLAIMS_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
}

// ---- reads ----

const campaignFrom = (c = {}) => ({
  id: big(c.id),
  creator: c.creator ?? '',
  token: c.token ?? '',
  title: c.title ?? '',
  total: big(c.total),
  assigned: big(c.assigned),
  claimed: big(c.claimed),
  burned: big(c.burned),
  recipients: Number(c.recipients ?? 0),
  claims: Number(c.claims ?? 0),
  expires: Number(c.expires ?? 0),
  status: STATUS[Number(c.status ?? 0)] ?? 'unknown',
  created: Number(c.created ?? 0),
  opened: Number(c.opened ?? 0),
  mode: MODE_NAMES[Number(c.mode ?? 0)] ?? 'unknown',
  firstAmount: big(c.first_amount),
  maxClaims: Number(c.max_claims ?? 0),
  ratePpm: Number(c.rate_ppm ?? 0),
  eligibleToken: c.eligible_token ?? '',
  minHolding: big(c.min_holding),
});
export { campaignFrom };

/** True when an airdrop is open to every wallet, first come (no list). */
export const isFirstCome = (c) => c.mode === 'shrinking' || c.mode === 'share';

export async function readInfo(provider, claimsId) {
  const { result = {} } = await claimsContract(claimsId, provider).functions.get_info({});
  return { template: result.template ?? '', codeLocked: result.code_locked === true, nextId: big(result.next_id), setupTransaction: result.setup_transaction ?? '', setupHeight: Number(result.setup_height ?? 0) };
}

/**
 * First-come airdrops that are open and still have claims, newest first, among the newest `scan` airdrops.
 * Each: { campaign, next } where next is what the next claim gets.
 */
export async function readFirstCome(provider, claimsId, { scan = 200, nowMs = Date.now() } = {}) {
  const info = await readInfo(provider, claimsId);
  const c = claimsContract(claimsId, provider);
  const out = [];
  let after = info.nextId - 1n - BigInt(scan);
  if (after < 0n) after = 0n;
  for (;;) {
    const { result = {} } = await c.functions.get_campaigns({ after_id: after.toString(), limit: 50 });
    const list = (result.campaigns ?? []).map(campaignFrom);
    for (const x of list) {
      if (!isFirstCome(x) || x.status !== 'open' || (x.expires !== 0 && nowMs >= x.expires)) continue;
      const next = nextAmount(x);
      if (next > 0n) out.push({ campaign: x, next });
    }
    if (list.length < 50) break;
    after = list[list.length - 1].id;
  }
  return out.reverse();
}

/** What one address sees for one airdrop: { campaign, amount, claimed } (first come: amount = the next claim's). */
export async function readClaim(provider, claimsId, id, address) {
  if (!isAddress(address)) refuse('That is not a Koinos address.');
  const { result = {} } = await claimsContract(claimsId, provider).functions.get_claim({ id: String(id), address });
  return { campaign: campaignFrom(result.campaign), amount: big(result.amount), claimed: result.claimed === true };
}

export async function readCampaign(provider, claimsId, id) {
  const { result } = await claimsContract(claimsId, provider).functions.get_campaign({ id: String(id) });
  return campaignFrom(result);
}

/**
 * Open airdrops an address is in (drafts and cancelled ones are left out by the contract), oldest first,
 * from after airdrop number `after` (0 = the start).
 * Returns { claims, more, next }: more = true when it stopped at max (or maxReads) with more left; then
 * call again with after = next to read on.
 */
/** Entries one get_claims read looks at (the contract's own cap), and the least we fall back to. */
export const MAX_SCAN = 50;
const MIN_SCAN = 5;

export async function readClaims(provider, claimsId, address, { max = 1000, maxReads = 50, after = '0' } = {}) {
  if (!isAddress(address)) refuse('That is not a Koinos address.');
  const c = claimsContract(claimsId, provider);
  const out = [];
  let cursor = String(after);
  let scan = MAX_SCAN;
  for (let reads = 0; ; reads += 1) {
    if (reads >= maxReads) return { claims: out, more: true, next: cursor };
    let result;
    for (;;) {
      try {
        ({ result = {} } = await c.functions.get_claims({ address, after_id: cursor, limit: 50, max_scan: scan }));
        break;
      } catch (e) {
        // A node with a lower read limit: look at fewer entries per read and try again.
        if (!/compute bandwidth/i.test(String(e?.message ?? e)) || scan <= MIN_SCAN) throw e;
        scan = Math.max(MIN_SCAN, Math.floor(scan / 2));
      }
    }
    for (const x of result.claims ?? []) out.push({ campaign: campaignFrom(x.campaign), amount: big(x.amount), claimed: x.claimed === true });
    const next = big(result.next_after_id);
    if (next === 0n || String(next) === cursor) return { claims: out, more: false, next: '0' };
    cursor = String(next);
    if (out.length >= max) return { claims: out, more: true, next: cursor };
  }
}

/** Drafts (set up but never opened) by this creator for this token, among the newest `scan` airdrops. */
export async function findDrafts(provider, claimsId, { creator, token, scan = 500 } = {}) {
  const info = await readInfo(provider, claimsId);
  const c = claimsContract(claimsId, provider);
  const out = [];
  let after = info.nextId - 1n - BigInt(scan);
  if (after < 0n) after = 0n;
  for (;;) {
    const { result = {} } = await c.functions.get_campaigns({ after_id: after.toString(), limit: 50 });
    const list = (result.campaigns ?? []).map(campaignFrom);
    for (const x of list) if (x.status === 'draft' && x.creator === creator && x.token === token) out.push(x);
    if (list.length < 50) return out;
    after = list[list.length - 1].id;
  }
}

/**
 * The claims contract must run a build this repo publishes, uploaded with all three "authorizes" switches on (so
 * its key counts for nothing), and its code can change only by the open upgrade rule (an announced build, 2 days
 * later; an announced build this site does not know is refused). Read from the chain, not from the contract.
 * Returns its info plus upgrade (tools/kit/src/upgrade.js) and upgradeText / upgradeLevel in plain words.
 * exitOnly: true lets an announced upgrade to unknown code through for taking out only (the result says exitOnly).
 */
export async function checkClaimsContract(url, claimsId, provider, { tokens = [], network = 'test', exitOnly = false, ...options } = {}) {
  const state = await readContractState(url, claimsId, options);
  if (!state?.exists) refuse('There is no contract at that claims address.');
  const build = buildOf(state.codeSha256);
  if (!build) refuse('That address does not run the claims contract this site publishes. Nothing was done.');
  if (!build.usable) refuse('That address runs an early test build of the claims contract that this site no longer uses. Nothing was done.');
  if (!(state.flags?.call && state.flags?.transaction && state.flags?.upload)) refuse('That claims contract was not uploaded with its code locked. Nothing was done.');
  const info = await readInfo(provider, claimsId);
  if (info.template !== build.template || !info.codeLocked) refuse('That claims contract does not say it is locked. Nothing was done.');
  // AB-125: set up by uploading this code and calling initialize in one transaction, which refuses an address that
  // held data: a copy can't start with airdrops planted by other code
  // (set up with a build that has the upgrade rule: an upgrade may have replaced it since)
  const codes = build.upgradeRule ? UPGRADE_CODES : { [state.codeSha256]: build.template };
  const proof = await checkSetupProof(provider, claimsId, info, { initializeEntry: ENTRY.initialize, codes });
  if (!proof.ok) refuse(`That claims contract can't prove it started empty: ${proof.reason} Nothing was done.`);
  const upgrade = await readUpgrade({ provider, contract: claimsId, abi: CLAIMS_ABI });
  const head = await provider.getHeadInfo().catch(() => null);
  const upgradeChain = await provider.getChainId().catch(() => '');
  if (!upgradeChain) refuse('The node did not say which chain it is on. Try again. Nothing was done.');
  const said = describeUpgrade(upgrade, { now: Number(head?.head_block_time ?? Date.now()), codes: UPGRADE_CODES, mainnet: isMainnetChainId(upgradeChain) });
  // exitOnly (claim, cancel, burn): during an announced upgrade to unknown code people can still take out what is
  // theirs; anything that puts tokens in (create, open) keeps refusing (audit 2026-12-19)
  if (said.level === 'danger' && !(exitOnly && said.exit)) refuse(`${said.text} Nothing was done.`);
  await checkSealedAllowances(url, provider, claimsId, { tokens, network, codes, ...options });
  return { ...info, build: build.build, firstCome: build.firstCome, upgrade, upgradeText: said.text, upgradeLevel: said.level, exitOnly: said.level === 'danger' };
}

/**
 * Token allowances the claims address's key gave BEFORE the contract was uploaded and sealed. They
 * survive sealing (a token checks the allowance, not the contract), so the spender could take the
 * airdropped tokens. After the sealing upload (this site's claims code with all three switches on) no
 * new one can be given and the code can't change again, so only the address's history up to that upload
 * matters. Reads that history from the start (at most maxEntries entries), then lists the allowances on
 * every token it shows an approve on, on `tokens` (the airdrop's own) and on KOIN and VHP on mainnet.
 * Refuses (throws) when one is above 0, or when it can't be sure: no history, the sealing upload not
 * found, or a token it must check that can't list its allowances.
 */
export async function checkSealedAllowances(url, provider, claimsId, { tokens = [], network = 'test', maxEntries = 500, pageSize = 100, list = listAllowances, codes = UPGRADE_CODES, ...options } = {}) {
  const approved = new Set();
  let sealed = false;
  let seq = 0;
  for (let read = 0; read < maxEntries && !sealed;) {
    let answer;
    try {
      answer = await rpc(url, 'account_history.get_account_history', { address: claimsId, seq_num: String(seq), limit: pageSize, ascending: true, irreversible: false }, options);
    } catch {
      refuse('Could not read the claims contract\'s history, so its allowances can\'t be checked. Nothing was done: try another node.');
    }
    const values = Array.isArray(answer?.values) ? answer.values : [];
    if (values.length === 0) break;
    for (const v of values) {
      read += 1;
      const trx = v?.trx;
      for (const event of trx?.receipt?.events ?? []) {
        // Any approve event from a token in this address's history (as giver or as spender): its
        // allowances are listed below. Matching loosely only means checking a token too many.
        if (typeof event?.name === 'string' && /approve/i.test(event.name) && event.source) approved.add(event.source);
      }
      if (!trx?.receipt?.reverted && await sealsHere(trx?.transaction?.operations ?? [], claimsId, codes)) {
        sealed = true;
        break;
      }
    }
    const last = Number(values[values.length - 1]?.seq_num);
    if (!Number.isFinite(last) || last < seq) break;
    seq = last + 1;
  }
  if (!sealed) refuse('Could not find where this site\'s claims code was uploaded, sealed, in the contract\'s history, so its allowances can\'t be checked. Nothing was done.');
  const must = new Set([...tokens, ...(network === 'mainnet' ? MAINNET_TOKENS.map((t) => t.address) : [])]);
  const check = new Set([...approved, ...must]);
  for (const token of check) {
    let r;
    try {
      r = await list(provider, token, claimsId);
    } catch {
      refuse(`Could not read the claims contract's allowances on token ${token}. Nothing was done: try again later.`);
    }
    if (r.allowances.length > 0) {
      refuse(`Do not use this claims contract: before it was sealed, its key let ${r.allowances[0].spender} move its tokens of ${token}. That allowance can never be cancelled, so the spender could take the airdropped tokens.`);
    }
    if (!r.supported || !r.complete || r.named === false) { // named false: a list that does not say whose it is
      if (approved.has(token)) refuse(`Do not use this claims contract: before it was sealed, its key gave an allowance on token ${token}, which can't be read back.`);
      if (must.has(token)) refuse(`Token ${token} can't list its allowances, so this page can't make sure nobody may move the claims contract's tokens of it. Use "send to everyone" for this token instead.`);
    }
  }
  return { approved: [...approved], checked: [...check] };
}

// True when these operations upload this site's claims code (codes: sha256 -> template) to claimsId with all three
// switches on: the first such upload is the one after which its key can give no allowance (and the code changes
// only by the upgrade rule). An earlier, unsealed upload doesn't count.
async function sealsHere(operations, claimsId, codes) {
  for (const op of operations) {
    const up = op?.upload_contract;
    if (!up || up.contract_id !== claimsId) continue;
    if (!(up.authorizes_call_contract === true && up.authorizes_transaction_application === true && up.authorizes_upload_contract === true)) continue;
    try {
      if (up.bytecode && codes[await sha256Hex(base64ToBytes(up.bytecode))]) return true;
    } catch { /* unreadable: not it */ }
  }
  return false;
}

/** Plain words for one claim: what the person can do now. nowMs = chain head time. */
export function describeClaim({ campaign: c, amount, claimed }, nowMs) {
  const ended = c.expires !== 0 && nowMs >= c.expires;
  let state;
  if (claimed) state = 'claimed';
  else if (c.status === 'cancelled') state = 'cancelled';
  else if (c.status !== 'open') state = 'not-open';
  else if (ended) state = 'ended';
  else if (isFirstCome(c) && nextAmount(c) === 0n) state = 'all-taken';
  else state = 'ready';
  return { state, ended, amount, expiry: describeExpiry(c, nowMs) };
}

/** What happens to unclaimed tokens, in one sentence for the page. */
export function describeExpiry(c, nowMs) {
  if (c.status === 'draft') return { kind: 'draft', text: 'Being set up: until it opens, the sender can still cancel it and get the tokens back.' };
  if (c.status === 'cancelled') return { kind: 'cancelled', text: 'Cancelled before it opened: the tokens went back to the sender.' };
  if (isFirstCome(c) && nextAmount(c) === 0n && !(c.expires !== 0 && nowMs >= c.expires)) {
    const left = c.total - c.claimed - c.burned;
    if (left === 0n) return { kind: 'all-taken', text: 'Every claim is taken: all the tokens were given out.' };
    return c.burned > 0n
      ? { kind: 'burned', text: 'Every claim is taken. What was left over was burned (destroyed for good).' }
      : { kind: 'ended', text: 'Every claim is taken. Its rules never move what is left over again, only burn it (if the token can burn).' };
  }
  if (c.expires === 0) {
    return isFirstCome(c)
      ? { kind: 'never', text: 'No end date: open until every claim is taken. Leftovers can then only be burned, never sent back.' }
      : { kind: 'never', text: 'Never ends: unclaimed tokens stay claimable forever.' };
  }
  const when = new Date(c.expires).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (nowMs >= c.expires) {
    return c.burned > 0n
      ? { kind: 'burned', text: `Ended ${when}. Unclaimed tokens were burned (destroyed for good).` }
      : { kind: 'ended', text: `Ended ${when}. Its rules never move the unclaimed tokens again, only burn them (if the token can burn).` };
  }
  return { kind: 'ends', text: `Ends ${when}. After that, the claims contract keeps the unclaimed tokens locked for good or burns them: they never go back to the sender.` };
}

