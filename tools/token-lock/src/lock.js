// The Koinos Tools token lock: set one up, read it, and build every action the page offers. Signed in
// the person's own wallet (Kondor): this file never sees a private key. Works in the browser and Node.js.
//
// Set up = ONE transaction from a NEW, empty wallet account, with two operations:
//   1. upload_contract: the template code (its SHA-256 must be a build this repo published), with all
//      three "authorizes" switches on, so the contract decides everything done in that address's name;
//   2. initialize: a name. From then on the contract refuses everything in its own name, so nobody,
//      not even that account's key, can change the code or move the tokens it holds.
// Every action is one transaction from the person's wallet. Deposits put the token transfer and the
// call in the SAME transaction, so the contract can see the tokens arrive.
// Safety steps, the same as the launch-a-token page: the network is the one picked; a free dry run sizes
// the Mana; what the wallet signed is compared, field by field, with what was built; then it is sent.

import { Contract, Transaction, utils } from 'koilib';
import { assertNotRevertedInBlock, TEST_COPY_NOTE, WALLET_SAID_NO, saidNoIn, estimateMana, explainError, getMana } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, assertNoBlockKey, checkAccountAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { formatAmount, parseAmount } from '../../token-launch/src/settings.js';
import { ENTRY, TOKEN_LOCK_ABI } from './abi.js';
import { APPROVE_ENTRY, MAX_DECIMALS, TOKEN_APPROVE_ABI, safeSymbol } from '../../escrow/src/escrow.js';

import { TEMPLATE, TEMPLATE_CODE, TEMPLATE_V1 } from './builds.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { uint64Of } from '../../kit/src/chain-read.js';
import { checkSetup } from '../../kit/src/setup-proof.js';
import { isAddressTypo, isKoinosAddress } from '../../kit/src/address.js';

export { TEMPLATE, TEMPLATE_CODE, TEMPLATE_V1 };
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
const FIRST_BUILD = Object.keys(TEMPLATE_CODE)[0];
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const DAY_MS = 24 * 3600 * 1000;
export const LIMITS = Object.freeze({
  maxLockMs: 100 * 365 * DAY_MS, minRewardMs: 60 * 1000, maxRewardMs: 5 * 365 * DAY_MS, list: 50,
  // Pool options (template /2), the same numbers as the contract.
  maxStartDelayMs: 365 * DAY_MS, maxStakeLockMs: 365 * DAY_MS, minDecaySteps: 2, maxDecaySteps: 8,
});
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});
const TRANSFER = 0x27f576ca;
const REFUSE = 'The transaction is not the one that was built';
const TEXT = /^[\x20-\x7e]*$/;

export { formatAmount, parseAmount };

// ---------- reading ----------

const lockContract = (locker, provider) => new Contract({ id: locker, abi: TOKEN_LOCK_ABI, provider });
const tokenContract = (token, provider) => new Contract({ id: token, abi: utils.tokenAbi, provider });

// Numbers from koilib come as strings (uint64) or numbers; this makes them BigInt, with 0 when missing.
const big = (v) => BigInt(v ?? 0);

/** Plain lock object from the chain's answer. */
export function normalizeLock(l = {}) {
  return {
    id: big(l.id), token: l.token ?? '', creator: l.creator ?? '', beneficiary: l.beneficiary ?? '', amount: big(l.amount),
    claimed: big(l.claimed), startMs: big(l.start_ms), cliffMs: big(l.cliff_ms), endMs: big(l.end_ms), title: l.title ?? '',
    createdMs: big(l.created_ms), claimable: big(l.claimable),
  };
}

export function normalizePool(p = {}) {
  return {
    id: big(p.id), admin: p.admin ?? '', stakeToken: p.stake_token ?? '', rewardToken: p.reward_token ?? '', title: p.title ?? '',
    totalStaked: big(p.total_staked), rate: (big(p.rate_hi) << 64n) | big(p.rate_lo), periodEndMs: big(p.period_end_ms),
    lastUpdateMs: big(p.last_update_ms), rewardReserve: big(p.reward_reserve), rewardsFunded: big(p.rewards_funded),
    rewardsPaid: big(p.rewards_paid), createdMs: big(p.created_ms), stakers: big(p.stakers),
    // Template /2 (0, false or empty on older pools).
    startMs: big(p.start_ms), decaying: Number(p.schedule ?? 0) === 1, decaySteps: Number(p.decay_steps ?? 0), stepMs: big(p.step_ms),
    nextStepMs: big(p.next_step_ms), lockMs: big(p.lock_ms), earlyExit: Boolean(p.early_exit), minStake: big(p.min_stake),
    maxPerWallet: big(p.max_per_wallet), maxTotal: big(p.max_total), unallocated: big(p.unallocated), recycled: big(p.recycled),
    bonusToken: p.bonus_token ?? '', bonusRate: (big(p.bonus_rate_hi) << 64n) | big(p.bonus_rate_lo), bonusPeriodEndMs: big(p.bonus_period_end_ms),
    bonusReserve: big(p.bonus_reserve), bonusFunded: big(p.bonus_funded), bonusPaid: big(p.bonus_paid), bonusUnallocated: big(p.bonus_unallocated),
    bonusRecycled: big(p.bonus_recycled),
  };
}

const days = (ms) => {
  const d = Number(ms) / DAY_MS;
  return Number.isInteger(d) ? `${d} day${d === 1 ? '' : 's'}` : `${Math.round(d * 24 * 10) / 10} hours`;
};

/**
 * Every option of a staking pool, in plain words, for the page, the wallet safety scanner and contract
 * diff: [{ key, label, value }]. show(amount, token) formats an amount (default: base units).
 */
export function describePoolOptions(pool, nowMs = Date.now(), show = (v) => `${v} (base units)`) {
  const out = [];
  const add = (key, label, value) => out.push({ key, label, value });
  const now = BigInt(nowMs);
  if (pool.startMs > now) add('start', 'Start', `Rewards start ${new Date(Number(pool.startMs)).toISOString().slice(0, 16).replace('T', ' ')} UTC. You can stake before.`);
  add('schedule', 'Payout', pool.decaying
    ? `Decaying: each time the admin adds rewards, the payout rate halves ${pool.decaySteps} times over the chosen time, so early stakers get more.`
    : 'Even: rewards are paid at the same rate over the chosen time.');
  if (pool.lockMs > 0n) {
    add('lock', 'Lock time', pool.earlyExit
      ? `Each stake is locked for ${days(pool.lockMs)} after the wallet's own last stake (only the wallet itself can stake in its name here). Leaving earlier is allowed, but gives up all unclaimed rewards: they go to the others while a payout is running, otherwise into the admin's next payout. Rewards can be claimed only once the lock time is over.`
      : `Each stake is locked for ${days(pool.lockMs)} after the wallet's own last stake (only the wallet itself can stake in its name here): nobody can take it out sooner. Rewards can be claimed any time.`);
  } else {
    add('lock', 'Lock time', 'None: stakes can be taken back at any time.');
  }
  const limits = [];
  if (pool.minStake > 0n) limits.push(`at least ${show(pool.minStake, pool.stakeToken)} per wallet`);
  if (pool.maxPerWallet > 0n) limits.push(`at most ${show(pool.maxPerWallet, pool.stakeToken)} per wallet`);
  if (pool.maxTotal > 0n) limits.push(`at most ${show(pool.maxTotal, pool.stakeToken)} in all`);
  add('limits', 'Limits', limits.length ? `${limits.join(', ')}. The admin can only loosen them.` : 'None.');
  if (pool.bonusToken) add('bonus', 'Bonus token', `A second reward, ${pool.bonusToken}, paid evenly and claimed on its own.`);
  add('admin', 'Admin', 'Can add rewards, loosen the limits and hand the pool over. Can never take rewards or stakes, stop a payout or change the options above.');
  return out;
}

export const SCALE = 10n ** 18n;
/** Rewards a pool pays per day right now, in base units (rate is per ms, in 10^18ths). */
export const rewardsPerDay = (pool) => (pool.rate * 86_400_000n + SCALE / 2n) / SCALE;
/** Bonus rewards a pool pays per day right now, in base units. */
export const bonusPerDay = (pool) => ((pool.bonusRate ?? 0n) * 86_400_000n + SCALE / 2n) / SCALE;

/** What a lock is, in plain words: { kind, status } */
export function describeLock(lock, nowMs) {
  const now = BigInt(nowMs);
  const allAtOnce = lock.cliffMs === lock.endMs;
  const left = lock.amount - lock.claimed;
  let status;
  if (left === 0n) status = 'fully claimed';
  else if (now >= lock.endMs) status = 'fully unlocked';
  else if (now < lock.cliffMs) status = 'locked';
  else status = 'unlocking';
  return { kind: allAtOnce ? 'all at once' : 'vesting', status, left };
}

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromB64 = (text) => utils.decodeBase64url(String(text ?? '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

/**
 * Checks the token lock's proof of a clean start: the transaction initialize saved must be on the chain,
 * in a block near the saved height, not reverted, with exactly two operations: this code uploaded to
 * this address with all three switches on, then initialize. (initialize refuses when the address holds
 * data written by earlier code, so a copy with fake records can never have such a transaction.)
 * Returns { ok, reason }. Other sealed templates (the multisig wallet) pass their own initialize entry point
 * and published builds in `options`. The check itself is in tools/kit/src/setup-proof.js.
 */
export async function checkSetupProof(provider, locker, info, { initializeEntry = ENTRY.initialize, codes = TEMPLATE_CODE } = {}) {
  const call = (method, params) => (method === 'chain.get_head_info' ? provider.getHeadInfo() : provider.call(method, params));
  return checkSetup(call, locker, info, { initializeEntry, codes });
}

/**
 * Reads a token lock: { exists, isTokenLock, knownTemplate, codeSha256, sealed, proven, info, reason }.
 * sealed: all three "authorizes" switches are on. proven: checkSetupProof passed. Use it only when
 * knownTemplate, sealed and proven are all true. oldBuild: an older Koinos Tools build (OLD_BUILD_WARNING).
 * Token allowances its address gave are checked separately: checkLockerAllowances.
 */
export async function readTokenLock({ provider, nodeUrl }, locker) {
  if (!ADDRESS.test(String(locker))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, locker);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  // Only the first build has the problem OLD_BUILD_WARNING describes; build 2 is template /1 without pool options.
  const oldBuild = state.codeSha256 === FIRST_BUILD;
  const base = { exists: true, isTokenLock: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, oldBuild, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a token lock published by Koinos Tools.' };
  const { result } = await lockContract(locker, provider).functions.get_info({});
  const info = {
    template: result?.template ?? '', name: result?.name ?? '', lockCount: big(result?.lock_count), poolCount: big(result?.pool_count),
    setupTransaction: result?.setup_transaction ?? '', setupHeight: big(result?.setup_height),
  };
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This token lock is not set up yet.' };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, locker, info);
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it: it may hold fake records.` };
  return { ...base, proven: true, info };
}

export const OLD_BUILD_WARNING = 'This token lock uses an older build. It works, but actions in a person\'s name (for example handing a lock over, extending it or changing a pool\'s admin) could also be done by another app\'s contract inside a transaction they sign there. Only sign transactions in apps you trust.';

/**
 * Token allowances the token lock's address gave. Any found is DANGER: it can only have been given by the
 * address's key before set-up, it survives the set-up, nothing can cancel it, and its spender can take
 * the lock's tokens. Checks KOIN and VHP on mainnet, every token the history shows an approve for, and
 * extraTokens (pass the tokens of its locks and pools). info: readTokenLock's info of a PROVEN token lock,
 * so only the history up to its set-up is read. Returns { rows, complete, failed, unreadable }.
 */
export async function checkLockerAllowances(provider, locker, { network = 'test', extraTokens = [], info } = {}) {
  // Once the set-up is proven, only the history before it matters: nothing in its name can approve after.
  const untilTransaction = info?.setupTransaction ? `0x${toHex(fromB64(info.setupTransaction))}` : undefined;
  return checkAccountAllowances(provider, locker, { network, extraTokens, untilTransaction });
}

export async function readLock(provider, locker, id) {
  const { result } = await lockContract(locker, provider).functions.get_lock({ id: String(id) });
  return normalizeLock(result);
}

/** Locks by token, by wallet, or all. by: 'token' | 'beneficiary' | 'all'. Reads every page. */
export async function listLocks(provider, locker, { by = 'all', address = '', max = 500 } = {}) {
  const fns = lockContract(locker, provider).functions;
  const out = [];
  let start = 0n;
  while (out.length < max) {
    const args = by === 'all' ? { start: String(start), limit: LIMITS.list } : { address, start: String(start), limit: LIMITS.list };
    const fn = by === 'token' ? fns.get_locks_by_token : by === 'beneficiary' ? fns.get_locks_by_beneficiary : fns.get_locks;
    const { result } = await fn(args);
    const page = (result?.locks ?? []).map(normalizeLock);
    out.push(...page);
    if (page.length < LIMITS.list) break;
    start = page.at(-1).id;
  }
  return out;
}

export async function listPools(provider, locker, { max = 500 } = {}) {
  const fns = lockContract(locker, provider).functions;
  const out = [];
  let start = 0n;
  while (out.length < max) {
    const { result } = await fns.get_pools({ start: String(start), limit: LIMITS.list });
    const page = (result?.pools ?? []).map(normalizePool);
    out.push(...page);
    if (page.length < LIMITS.list) break;
    start = page.at(-1).id;
  }
  return out;
}

export async function readPool(provider, locker, id) {
  const { result } = await lockContract(locker, provider).functions.get_pool({ id: String(id) });
  return normalizePool(result);
}

export async function readStake(provider, locker, id, staker) {
  const { result } = await lockContract(locker, provider).functions.get_stake({ id: String(id), staker });
  return {
    staked: big(result?.staked), earned: big(result?.earned), owed: big(result?.owed),
    unlockMs: big(result?.unlock_ms), bonusEarned: big(result?.bonus_earned), bonusOwed: big(result?.bonus_owed),
  };
}

/** { symbol, name, decimals } of a token, read with the built-in token ABI. */
export async function readToken(provider, token) {
  if (!ADDRESS.test(String(token))) throw new Error('That is not a Koinos address.');
  const fns = tokenContract(token, provider).functions;
  let symbol;
  let decimals;
  try {
    const [{ result: s }, { result: d }] = await Promise.all([fns.symbol(), fns.decimals()]);
    symbol = s?.value ? safeSymbol(s.value) : ''; // AB-117: a symbol must never read like the page's own words in the review
    decimals = Number(d?.value ?? 0);
  } catch {
    throw new Error('That address is not a token (it does not answer symbol and decimals).');
  }
  // A token can say anything: a huge number of decimals would freeze the page.
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) throw new Error('This token says it has more decimals than any real token.');
  return { symbol, decimals };
}

// ---------- dates ----------

/** A date typed in a page's date-time field (local time) -> milliseconds. */
export function parseDate(text, label = 'Date') {
  const ms = Date.parse(String(text ?? ''));
  if (!Number.isFinite(ms)) throw new Error(`${label}: pick a date and time.`);
  return BigInt(ms);
}

// ---------- building actions ----------

/** How a token lock of this template takes deposits: 'pull' for template /3 (it takes them itself), else 'transfer'. */
export function depositStyleFor(template) {
  return template === TEMPLATE ? 'pull' : 'transfer';
}

/** Whether a token has KCS-4 approve: reading its allowance answers (any address pair will do). */
export async function tokenHasApprove(provider, token) {
  if (!ADDRESS.test(String(token))) throw new Error('The token is not a Koinos address.');
  const self = utils.decodeBase58(token);
  try {
    await provider.readContract({ contract_id: token, entry_point: 0x32f09fa1, args: utils.encodeBase64url(new Uint8Array([0x0a, 25, ...self, 0x12, 25, ...self])) });
    return true;
  } catch (e) {
    // Only the token refusing the call means "no approve". A busy or unreachable node is not an answer: guessing
    // would build the wrong transaction (independent review, Dec 9).
    if (isNetworkError(e)) throw new Error('Could not ask the token whether it has approve (the node did not answer). Nothing was sent: try again.');
    return false;
  }
}

/** True for a failed or busy connection (no answer from the token at all). */
export function isNetworkError(e) {
  const m = String(e?.message ?? e ?? '');
  return e?.name === 'TypeError' || e?.name === 'AbortError' || e?.name === 'TimeoutError'
    || /failed to fetch|fetch failed|network|timed? ?out|ECONN|ENOTFOUND|EAI_AGAIN|socket|\b(429|502|503|504)\b|too many requests/i.test(m);
}

/**
 * The deposit style for one token on one token lock: template /3 with a token that has approve -> 'approve',
 * /3 without -> 'pull', older builds -> 'transfer'. hasApprove(token) answers whether the token has approve.
 */
export async function depositStyle(template, token, hasApprove) {
  if (depositStyleFor(template) === 'transfer') return 'transfer';
  return (await hasApprove(token)) ? 'approve' : 'pull';
}


// Audit AB-122 (2026-12-10): anyone can make a lock (or a pool) in any token for anyone, and the page lists it under
// that wallet. Claiming, staking, collecting or adding tokens runs that token's own code inside a transaction the
// person's wallet signed, and on Koinos a plain wallet's signature counts for every contract in the transaction, so
// a fake token can move everything the wallet holds. On mainnet every action whose token is not on the verified token
// list therefore needs an explicit "I understand the risk" (the same rule and words as the escrow, AB-108).
export const UNVERIFIED_RISK = 'A token that is not on the verified token list runs its own code inside your transaction, '
  + 'and a fake one can take everything in your wallet, not only this amount.';

/** The tokens whose code an action's transaction runs (kind + the lock/pool/params it was built from). */
export function actionTokens(kind, params = {}, ctx = {}) {
  const pool = ctx.pool ?? {};
  switch (kind) {
    case 'create_lock': return [params.token];
    case 'claim_lock': return [ctx.lock?.token];
    case 'stake': case 'unstake': return [pool.stakeToken];
    case 'claim_rewards': case 'fund_pool': return [pool.rewardToken];
    case 'claim_bonus': case 'fund_bonus': return [pool.bonusToken];
    default: return []; // set_beneficiary, extend_lock, create_pool, loosen_pool_limits, set_pool_admin: no token call
  }
}

/** Which of `tokens` are not on the verified list. Mainnet only (on a test chain nothing is real). */
export function unverifiedActionTokens(tokens, network, verified) {
  if (network !== 'mainnet') return [];
  const ok = verified instanceof Set ? verified : new Set(verified ?? []);
  return [...new Set((tokens ?? []).map((t) => String(t ?? '')))].filter((t) => !ok.has(t));
}

/** Builds one action: { operations, lines, deposit?, oneWay?, tokens } (tokens: see actionTokens). */
export async function buildAction(kind, params, ctx) {
  const built = await buildActionOps(kind, params, ctx);
  return { ...built, tokens: actionTokens(kind, params, ctx) };
}

// The most a staking pool should hold in all, in the token's smallest units. Only a token with about this many units or
// more needs the limit; the page then sets it when a pool is made and does not offer to go past it.
export const POOL_TOTAL_MAX = 2n ** 63n - 1n;

/** True when pools of this token need POOL_TOTAL_MAX: a very large supply, or one that can not be read. */
export async function needsPoolTotal(provider, token) {
  try {
    const { result } = await provider.readContract({ contract_id: token, entry_point: 0xb0da3934, args: '' }); // total_supply
    // Half of the limit already counts, so a supply that still grows is covered too.
    return uint64Of(utils.decodeBase64url(result ?? '')) >= POOL_TOTAL_MAX / 2n;
  } catch {
    return true;
  }
}

/**
 * Builds one action -> { operations, lines } (lines = plain sentences of what it does). Pure: nothing
 * is signed or sent. ctx: { locker, wallet, nowMs, token: { symbol, decimals } (the token involved),
 * lock (for lock actions), pool (for pool actions), stake (for unstake), poolTotal (true = needsPoolTotal) }.
 * params are the form's text values.
 */
async function buildActionOps(kind, params, ctx) {
  const { locker, wallet } = ctx;
  if (!ADDRESS.test(String(locker))) throw new Error('Open a token lock first.');
  if (!ADDRESS.test(String(wallet))) throw new Error('Connect your wallet first.');
  const fns = lockContract(locker).functions;
  const op = async (name, args) => (await fns[name](args, { onlyOperation: true })).operation;
  // How tokens go in (AB-030): template /3 takes them itself, so the wallet only adds an approve for tokens
  // that have one ('approve') or nothing ('pull'); older builds count what was sent first ('transfer').
  const style = ctx.depositStyle;
  const depositOps = async (token, amount) => {
    if (style === 'transfer') return [(await tokenContract(token).functions.transfer({ from: wallet, to: locker, value: String(amount) }, { onlyOperation: true })).operation];
    if (style === 'approve') return [(await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: wallet, spender: locker, value: String(amount) }, { onlyOperation: true })).operation];
    if (style === 'pull') return [];
    throw new Error('Open the token lock again: it is not known yet how this token lock takes tokens.');
  };
  const now = BigInt(ctx.nowMs ?? Date.now());
  const sym = ctx.token?.symbol ?? '';
  const dec = ctx.token?.decimals ?? 0;
  const show = (v) => `${formatAmount(v, dec)} ${sym}`.trim();
  const address = (v, label) => {
    const a = String(v ?? '').trim();
    if (isAddressTypo(a)) throw new Error(`${label}: that address has a typo (its checksum does not match). Copy it again.`);
    if (!isKoinosAddress(a)) throw new Error(`${label}: paste a Koinos address.`);
    if (a === locker) throw new Error(`${label}: must be a wallet, not the token lock itself.`);
    return a;
  };
  const amountOf = (v) => {
    const a = parseAmount(v, dec);
    if (a <= 0n) throw new Error('Amount must be more than 0.');
    return a;
  };
  const title = (v) => {
    const t = String(v ?? '').trim();
    if (t.length > 64 || !TEXT.test(t)) throw new Error('Title: up to 64 plain letters, numbers, spaces or signs.');
    return t;
  };

  switch (kind) {
    case 'create_lock': {
      const token = address(params.token, 'Token');
      const beneficiary = address(params.beneficiary || wallet, 'Wallet that receives the tokens');
      const amount = amountOf(params.amount);
      const end = parseDate(params.end, 'Unlock date');
      const vesting = params.mode === 'vesting';
      const start = vesting && params.start ? parseDate(params.start, 'Start date') : 0n;
      const cliff = vesting ? (params.cliff ? parseDate(params.cliff, 'Cliff date') : 0n) : end;
      if (end <= now) throw new Error('Unlock date: must be in the future.');
      if (end - now > BigInt(LIMITS.maxLockMs)) throw new Error('Unlock date: at most 100 years ahead.');
      const startEff = start === 0n ? now : start;
      if (vesting && start !== 0n && start >= end) throw new Error('Start date: must be before the end date.');
      if (vesting && start !== 0n && start + 600_000n < now) throw new Error('Start date: can not be in the past (leave it empty to start now).');
      if (vesting && cliff !== 0n && (cliff < startEff || cliff > end)) throw new Error('Cliff date: must be between the start and the end date.');
      const t = title(params.title);
      const lines = [
        `Send ${show(amount)} from your wallet to the token lock and lock it.`,
        vesting
          ? `It unlocks bit by bit from ${start === 0n ? 'now' : new Date(Number(start)).toLocaleString()} to ${new Date(Number(end)).toLocaleString()}${cliff ? `, with nothing before ${new Date(Number(cliff)).toLocaleString()}` : ''}.`
          : `It all unlocks on ${new Date(Number(end)).toLocaleString()}.`,
        `Only ${beneficiary === wallet ? 'your wallet' : beneficiary} can receive it. Nobody can cancel the lock or take the tokens back early.`,
      ];
      return {
        operations: [...await depositOps(token, amount), await op('create_lock', {
          token, beneficiary, amount: String(amount), start_ms: String(start), cliff_ms: String(cliff), end_ms: String(end), title: t, creator: wallet,
        })],
        lines,
        deposit: { token, amount, style },
      };
    }
    case 'claim_lock': {
      const lock = ctx.lock;
      if (!lock) throw new Error('Open the lock first.');
      if (lock.claimable <= 0n) throw new Error('Nothing has unlocked yet, or it was all claimed.');
      return { operations: [await op('claim_lock', { id: String(lock.id) })], lines: [`Send about ${show(lock.claimable)} that has unlocked to ${lock.beneficiary}.`] };
    }
    case 'set_beneficiary': {
      const lock = ctx.lock;
      if (!lock) throw new Error('Open the lock first.');
      if (lock.beneficiary !== wallet) throw new Error('Only the lock\'s wallet can hand it over. Connect that wallet.');
      const to = address(params.beneficiary, 'New wallet');
      return { operations: [await op('set_beneficiary', { id: String(lock.id), beneficiary: to })], lines: [`Hand lock ${lock.id} to ${to}. From then on only that wallet receives it. This can not be undone by you.`], oneWay: true };
    }
    case 'extend_lock': {
      const lock = ctx.lock;
      if (!lock) throw new Error('Open the lock first.');
      if (lock.beneficiary !== wallet) throw new Error('Only the lock\'s wallet can extend it. Connect that wallet.');
      if (lock.cliffMs !== lock.endMs) throw new Error('Only a lock that opens all at once can be extended.');
      const end = parseDate(params.end, 'New unlock date');
      if (end <= lock.endMs) throw new Error('New unlock date: must be later than the current one.');
      if (end - now > BigInt(LIMITS.maxLockMs)) throw new Error('New unlock date: at most 100 years ahead.');
      return { operations: [await op('extend_lock', { id: String(lock.id), end_ms: String(end) })], lines: [`Keep lock ${lock.id} locked until ${new Date(Number(end)).toLocaleString()}. It can never be shortened again.`], oneWay: true };
    }
    case 'create_pool': {
      const stakeToken = address(params.stakeToken, 'Stake token');
      const rewardToken = address(params.rewardToken, 'Reward token');
      const t = title(params.title);
      const whole = (v, label, min, max) => {
        const x = String(v ?? '').trim() || '0';
        if (!/^\d{1,4}$/.test(x) || Number(x) < min || Number(x) > max) throw new Error(`${label}: a whole number from ${min} to ${max}.`);
        return Number(x);
      };
      const optAmount = (v, label) => {
        const x = String(v ?? '').trim();
        if (!x) return 0n;
        try {
          return parseAmount(x, dec);
        } catch (e) {
          throw new Error(`${label}: ${e.message}`);
        }
      };
      const startDays = whole(params.startDays, 'Start in (days)', 0, 365);
      const decaying = params.schedule === 'decaying';
      const steps = decaying ? whole(params.decaySteps || '4', 'Halvings', LIMITS.minDecaySteps, LIMITS.maxDecaySteps) : 0;
      const lockDays = whole(params.lockDays, 'Lock time (days)', 0, 365);
      const earlyExit = Boolean(params.earlyExit) && lockDays > 0;
      const minStake = optAmount(params.minStake, 'Minimum stake');
      const maxPerWallet = optAmount(params.maxPerWallet, 'Most per wallet');
      const typedTotal = optAmount(params.maxTotal, 'Most in all');
      if (ctx.poolTotal && typedTotal > POOL_TOTAL_MAX) throw new Error(`Most in all: at most ${show(POOL_TOTAL_MAX)} for this token.`);
      const maxTotal = ctx.poolTotal && typedTotal === 0n ? POOL_TOTAL_MAX : typedTotal;
      if (maxPerWallet > 0n && maxPerWallet < minStake) throw new Error('Most per wallet: at least the minimum stake.');
      if (maxTotal > 0n && (maxTotal < minStake || (maxPerWallet > 0n && maxTotal < maxPerWallet))) throw new Error('Most in all: at least the most per wallet.');
      const bonusText = String(params.bonusToken ?? '').trim();
      const bonusToken = bonusText ? address(bonusText, 'Bonus token') : '';
      if (bonusToken && bonusToken === rewardToken) throw new Error('Bonus token: must differ from the reward token.');
      // The start gets an hour of room, so a start "in 365 days" still passes at the block's time.
      const startMs = startDays > 0 ? now + BigInt(startDays * DAY_MS) - 3_600_000n : 0n;
      const lockMs = BigInt(lockDays * DAY_MS);
      const pool = {
        startMs, decaying, decaySteps: steps, lockMs, earlyExit, minStake, maxPerWallet, maxTotal, bonusToken, stakeToken,
      };
      const lines = [`Start a staking pool: people stake ${stakeToken} and earn ${rewardToken}. Your wallet is its admin: you add the rewards, and you can never take them or anyone's stake back.`];
      for (const o of describePoolOptions(pool, Number(now), (v) => show(v))) if (o.key !== 'admin') lines.push(`${o.label}: ${o.value}`);
      lines.push('These options are fixed for good once the pool starts, except the limits, which you can only loosen.');
      return {
        operations: [await op('create_pool', {
          admin: wallet, stake_token: stakeToken, reward_token: rewardToken, title: t, start_ms: String(startMs), schedule: decaying ? 1 : 0,
          decay_steps: steps, lock_ms: String(lockMs), early_exit: earlyExit, min_stake: String(minStake), max_per_wallet: String(maxPerWallet),
          max_total: String(maxTotal), bonus_token: bonusToken,
        })],
        lines,
      };
    }
    case 'fund_bonus': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (!pool.bonusToken) throw new Error('This pool has no bonus token.');
      if (pool.admin !== wallet) throw new Error('Only the pool\'s admin can add rewards. Connect that wallet.');
      const amount = amountOf(params.amount);
      const d = Number(String(params.days ?? '').trim());
      if (!(d > 0)) throw new Error('Days: how many days to pay the bonus over (for example 30).');
      const ms = BigInt(Math.round(d * 86_400_000));
      if (ms < BigInt(LIMITS.minRewardMs) || ms > BigInt(LIMITS.maxRewardMs)) throw new Error('Days: from 1 minute (0.0007) to 5 years (1825).');
      return {
        operations: [...await depositOps(pool.bonusToken, amount), await op('fund_bonus', { id: String(pool.id), amount: String(amount), duration_ms: String(ms) })],
        lines: [rewardLine(show(amount), d, pool.bonusPeriodEndMs, now > pool.startMs ? now : pool.startMs, ms).replace('of rewards', 'of bonus rewards')],
        deposit: { token: pool.bonusToken, amount, style },
      };
    }
    case 'claim_bonus': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.earlyExit && now < (ctx.stake?.unlockMs ?? 0n)) throw new Error(`Rewards in this pool can be claimed once your lock time is over (${new Date(Number(ctx.stake.unlockMs)).toLocaleString()}).`);
      if ((ctx.stake?.bonusEarned ?? 0n) <= 0n) throw new Error('No bonus rewards to collect yet.');
      return { operations: [await op('claim_bonus', { id: String(pool.id), staker: wallet })], lines: ['Collect the bonus rewards you have earned.'] };
    }
    case 'loosen_pool_limits': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.admin !== wallet) throw new Error('Only the pool\'s admin can change the limits. Connect that wallet.');
      const pick = (v, nowValue, label) => {
        const x = String(v ?? '').trim();
        if (!x) return nowValue;
        try {
          return parseAmount(x, dec);
        } catch (e) {
          throw new Error(`${label}: ${e.message}`);
        }
      };
      const min = pick(params.minStake, pool.minStake, 'Minimum stake');
      const most = pick(params.maxPerWallet, pool.maxPerWallet, 'Most per wallet');
      const all = pick(params.maxTotal, pool.maxTotal, 'Most in all');
      const looser = (old, v) => (old === 0n ? v === 0n : v === 0n || v >= old);
      if (min > pool.minStake) throw new Error('The minimum stake can only go down.');
      if (!looser(pool.maxPerWallet, most) || !looser(pool.maxTotal, all)) throw new Error('The most per wallet and in all can only go up, or be removed (0).');
      if (ctx.poolTotal && all !== pool.maxTotal && (all === 0n || all > POOL_TOTAL_MAX)) throw new Error(`Most in all: for this token it can go up to ${show(POOL_TOTAL_MAX)}, and not be removed.`);
      return {
        operations: [await op('loosen_pool_limits', { id: String(pool.id), min_stake: String(min), max_per_wallet: String(most), max_total: String(all) })],
        lines: [`Set the pool's limits to: minimum ${show(min)}, most per wallet ${most ? show(most) : 'none'}, most in all ${all ? show(all) : 'none'}. They can never be made tighter again.`],
        oneWay: true,
      };
    }
    case 'fund_pool': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.admin !== wallet) throw new Error('Only the pool\'s admin can add rewards. Connect that wallet.');
      const amount = amountOf(params.amount);
      const days = Number(String(params.days ?? '').trim());
      if (!(days > 0)) throw new Error('Days: how many days to pay the rewards over (for example 30).');
      const ms = BigInt(Math.round(days * 86_400_000));
      if (ms < BigInt(LIMITS.minRewardMs) || ms > BigInt(LIMITS.maxRewardMs)) throw new Error('Days: from 1 minute (0.0007) to 5 years (1825).');
      const from = now > (pool.startMs ?? 0n) ? now : pool.startMs;
      if (pool.decaying && pool.periodEndMs > from) throw new Error(`A decaying pool can get new rewards only after its payout ends (${new Date(Number(pool.periodEndMs)).toLocaleString()}).`);
      const line = pool.decaying
        ? `Send ${show(amount)} of rewards to the pool${pool.unallocated > 0n ? ` (plus ${show(pool.unallocated)} given back by early leavers)` : ''}, paid out over ${days} day(s) from ${new Date(Number(from)).toLocaleString()}, the rate halving ${pool.decaySteps} times, so early stakers get more. You can not take them back.`
        : rewardLine(show(amount), days, pool.periodEndMs, from, ms);
      return {
        operations: [...await depositOps(pool.rewardToken, amount), await op('fund_pool', { id: String(pool.id), amount: String(amount), duration_ms: String(ms) })],
        lines: [line],
        deposit: { token: pool.rewardToken, amount, style },
      };
    }
    case 'stake': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      const amount = amountOf(params.amount);
      return {
        operations: [...await depositOps(pool.stakeToken, amount), await op('stake', { id: String(pool.id), staker: wallet, amount: String(amount) })],
        lines: [
          `Stake ${show(amount)} in pool ${pool.id}.`,
          (pool.lockMs ?? 0n) > 0n
            ? `Your whole stake in this pool is then locked until about ${new Date(Number((now > pool.startMs ? now : pool.startMs) + pool.lockMs)).toLocaleString()}${pool.earlyExit ? ' (you may leave sooner, but you give up your unclaimed rewards)' : ': nobody can take it out sooner, not even you'}.`
            : 'You can take it back at any time.',
          // (a minimum of 0 never shows: a positive amount is never below it; AB-147 M0026 was this redundant check)
          ...((ctx.stake?.staked ?? 0n) + amount < (pool.minStake ?? 0n) ? [`Note: this pool's minimum stake is ${show(pool.minStake)}: the contract will refuse less.`] : []),
        ],
        deposit: { token: pool.stakeToken, amount, style },
      };
    }
    case 'unstake': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      const amount = amountOf(params.amount);
      if (amount > (ctx.stake?.staked ?? 0n)) throw new Error('That is more than your wallet has staked here.');
      // Rewards are collected separately, so a broken reward token can never stop a stake coming back.
      const lines = [`Take ${show(amount)} back from pool ${pool.id}.`];
      const locked = now < (ctx.stake?.unlockMs ?? 0n);
      if (locked && !pool.earlyExit) throw new Error(`Your stake here is locked until ${new Date(Number(ctx.stake.unlockMs)).toLocaleString()}. Nobody can take it out sooner.`);
      if (locked) {
        lines.push(`You leave before your lock time ends (${new Date(Number(ctx.stake.unlockMs)).toLocaleString()}): ALL your unclaimed rewards in this pool go to the others (into the running payout, or the admin's next one). This can not be undone.`);
        return { operations: [await op('unstake', { id: String(pool.id), staker: wallet, amount: String(amount), accept_forfeit: true })], lines, oneWay: true };
      }
      // Without accept_forfeit the contract refuses an early exit, so a clock that runs ahead can never
      // give rewards away without this warning.
      if ((ctx.stake?.earned ?? 0n) > 0n) lines.push('Your rewards stay in the pool for you: collect them with Collect rewards.');
      return { operations: [await op('unstake', { id: String(pool.id), staker: wallet, amount: String(amount), accept_forfeit: false })], lines };
    }
    case 'claim_rewards': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.earlyExit && now < (ctx.stake?.unlockMs ?? 0n)) throw new Error(`Rewards in this pool can be claimed once your lock time is over (${new Date(Number(ctx.stake.unlockMs)).toLocaleString()}).`);
      if ((ctx.stake?.earned ?? 0n) <= 0n) throw new Error('No rewards to collect yet.');
      return { operations: [await op('claim_rewards', { id: String(pool.id), staker: wallet })], lines: ['Collect the rewards you have earned.'] };
    }
    case 'set_pool_admin': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.admin !== wallet) throw new Error('Only the pool\'s admin can hand it over. Connect that wallet.');
      const to = address(params.admin, 'New admin');
      return { operations: [await op('set_pool_admin', { id: String(pool.id), admin: to })], lines: [`Hand pool ${pool.id} to ${to}. Only that address can add rewards or a bonus from then on, not you: add everything you plan to give first.`], oneWay: true };
    }
    default:
      throw new Error(`Unknown action ${kind}`);
  }
}

// What fund_pool really does: the end date only ever moves later (the contract keeps the later one), and
// the rewards still unpaid are spread together with the new ones until that end.
export function rewardLine(amountText, days, periodEndMs, nowMs, durationMs) {
  const old = BigInt(periodEndMs ?? 0);
  const now = BigInt(nowMs);
  const mine = now + BigInt(durationMs);
  const end = old > now && old > mine ? old : mine;
  const when = new Date(Number(end)).toLocaleString();
  return old > now
    ? `Send ${amountText} of rewards to the pool. Together with the rewards still unpaid, they are paid out evenly to everyone staking until ${when}${end !== mine ? ' (the current end, which is later than your choice: it never moves earlier)' : ''}. You can not take them back.`
    : `Send ${amountText} of rewards to the pool, paid out evenly over ${days} day(s) to everyone staking, until ${when}. You can not take them back.`;
}

export const ACTIONS = Object.freeze(['create_lock', 'claim_lock', 'set_beneficiary', 'extend_lock', 'create_pool', 'fund_pool', 'stake', 'unstake', 'claim_rewards', 'set_pool_admin',
  'fund_bonus', 'claim_bonus', 'loosen_pool_limits']);

// ---------- checking what the wallet signs ----------

export function checkHeader(h, payer, expect, refuse, payee = payer) {
  if (h.payer !== payer) refuse('another account pays for it');
  if (h.payee && h.payee !== payee) refuse('another account is its payee');
  // Paid by another wallet: the new account must be the payee, so the transaction uses its turn number (nonce).
  if (payee !== payer && h.payee !== payee) refuse('the new account is not its payee');
  // A wallet may write base64 header fields its own way (+/ and padding): compare the bytes, not the text.
  if (expect.chainId !== undefined && b64(h.chain_id) !== b64(expect.chainId)) refuse('it is for another chain');
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      const base64 = ['chain_id', 'nonce', 'operation_merkle_root'].includes(field);
      const got = base64 ? b64(h[field]) : String(h[field] ?? '');
      const want = base64 ? b64(expect.header[field]) : String(expect.header[field] ?? '');
      if (got !== want) refuse(`the wallet changed its ${field}`);
    }
  }
}

/** Base64 written either way (+/ or -_, with or without padding) as one form, so the same bytes compare equal. */
export const b64 = (v) => String(v ?? '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const clone = (x) => JSON.parse(JSON.stringify(x));

// The wallet's signed copy, written our way where it holds the same bytes: base64 header fields equal to ours as
// bytes are put back as we wrote them, and our operations are put back when the signed id proves they are the ones
// signed (keepOwnOperations). Anything else is left as the wallet wrote it, for the checks to refuse. The node
// reads base64url only, so this is also what lets the dry run and the send go through.
async function ourWay(signed, ours) {
  if (!signed?.header || !ours?.header) return signed;
  const header = { ...signed.header };
  for (const field of ['chain_id', 'nonce', 'operation_merkle_root']) {
    if (header[field] !== undefined && b64(header[field]) === b64(ours.header[field])) header[field] = ours.header[field];
  }
  return keepOwnOperations({ ...signed, header }, ours.operations);
}

/** Kondor may set its own Mana limit when it signs: a whole number above 0, at most the Mana the payer has, and at least
 * what the free test run used (needed): below that it would only waste the Mana. */
export function checkWalletRc(rc, available, needed = 0n) {
  if (!/^\d+$/.test(String(rc)) || BigInt(rc) <= 0n || BigInt(rc) > BigInt(available)) refuser('the wallet set a Mana limit that is not a whole number above 0, or is above what the account has');
  if (BigInt(rc) < BigInt(needed)) refuser('the wallet set a Mana limit below what this needs');
  return BigInt(rc);
}

/**
 * Kondor (the real extension) hands back the operations it signed written its own way (key order, base64 padding,
 * default fields left out), so comparing them as text refuses a transaction that is in fact the one built. What the
 * signature covers is the id. This rebuilds the id from the signed header and OUR operations; when it is the signed id,
 * the transaction keeps the signature with our own operations put back, so what is sent is exactly what was checked.
 * Otherwise the wallet's copy is returned unchanged, and the full check after it refuses it.
 */
export async function keepOwnOperations(tx, operations) {
  const h = tx?.header;
  if (!h || !tx.id) return tx;
  let rebuilt;
  try {
    rebuilt = await Transaction.prepareTransaction({
      header: { chain_id: h.chain_id, rc_limit: h.rc_limit, nonce: h.nonce, payer: h.payer, ...(h.payee ? { payee: h.payee } : {}) },
      operations: clone(operations),
    });
  } catch {
    return tx;
  }
  if (rebuilt.id !== tx.id || b64(rebuilt.header.operation_merkle_root) !== b64(h.operation_merkle_root)) return tx;
  return { ...tx, operations: clone(operations) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const refuser = (why) => {
  throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
};

/**
 * Throws unless tx is exactly the set-up that was built: upload + initialize, paid by `payer` (the lock address
 * itself, or another wallet that pays the Mana; then the lock address is the payee).
 */
export function verifySetupTransaction(tx, { locker, payer = locker, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, payer, expect, refuser, locker);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== locker) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the token lock');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

/**
 * Mana room for a set-up, over what its free test run used: 20% and 0.02 Mana. The paying wallet must hold this much, so
 * asking for double would turn people away; the test run is the real transaction, so its use barely differs.
 */
export const SETUP_ROOM = Object.freeze({ marginPercent: 20, extraRc: 2_000_000n });

/**
 * Throws unless tx is exactly the action that was built, paid by `wallet`: calls to the token lock only,
 * plus (for a deposit) first one approve of the token for the token lock (template /3, tokens with approve), or one
 * transfer of the token to the token lock (older builds); template /3 with a token without approve adds nothing.
 */
export function verifyActionTransaction(tx, { wallet, locker, operations, deposit }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== operations.length) refuser('it has a different number of operations');
  ops.forEach((o, i) => {
    const call = o?.call_contract;
    if (!call || Object.keys(o).length !== 1) refuser('an operation is not a contract call');
    if (deposit && i === 0 && deposit.style !== 'pull') {
      const entry = deposit.style === 'approve' ? APPROVE_ENTRY : deposit.style === 'transfer' ? TRANSFER : -1;
      if (call.contract_id !== deposit.token || call.entry_point !== entry) refuser(`the first operation is not the token ${deposit.style ?? 'deposit'}`);
    } else if (call.contract_id !== locker) refuser('it calls another contract');
  });
  if (!same(ops, operations)) refuser('the operations were changed');
}

// ---------- sending ----------

export async function checkNetwork(provider, network) {
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  return chainId;
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

// check(signedTx) throws to stop. The wallet's copy is first written our way (ourWay), so a wallet that only wrote
// the same transaction differently passes; one that signed other operations is refused before any dry run.
export function checkedSigner(signer, check) {
  return {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const ours = clone(tx);
      const signed = await ourWay(await signer.signTransaction(tx) ?? tx, ours);
      check(signed); // runs before the copy goes anywhere, even to a dry run
      return signed;
    },
  };
}

// room: the Mana kept above the dry run (estimateMana options).
export async function signAndSend(transaction, verify, onStep, waitMs, room = { marginPercent: 100, extraRc: 2_000_000n }) {
  onStep('estimate');
  // Generous room: a staking pool's reward counter does more work in the block than in the test run
  // when time has passed since its last update. Unused Mana is not charged.
  const estimate = await estimateMana(transaction, room);
  verify(transaction.transaction, {});
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  const operations = clone(transaction.transaction.operations); // checked just above: exactly what was built
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  // Kondor may put its own Mana limit in the header (so a new id): allowed only up to the Mana the payer has. Every
  // other header field must stay, and the signed id must be the hash of that header with OUR operations.
  const signedRc = String(transaction.transaction.header?.rc_limit ?? '');
  const rcChanged = signedRc !== String(header.rc_limit ?? '');
  if (rcChanged) checkWalletRc(signedRc, (await getMana(transaction.provider, header.payer)).available, estimate.rcUsed);
  const wantHeader = rcChanged ? { ...header, rc_limit: signedRc } : header;
  const wantId = rcChanged
    ? (await Transaction.prepareTransaction({ header: { chain_id: header.chain_id, rc_limit: signedRc, nonce: header.nonce, payer: header.payer, ...(header.payee ? { payee: header.payee } : {}) }, operations: clone(operations) })).id
    : id;
  transaction.transaction = await keepOwnOperations(transaction.transaction, operations);
  verify(transaction.transaction, { header: wantHeader });
  if (transaction.transaction.id !== wantId) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);
  // The same bytes as checked, written our way (the node reads base64url).
  transaction.transaction = { ...transaction.transaction, header: { ...wantHeader } };
  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The contract refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  await assertNotRevertedInBlock(transaction.provider, transaction.transaction.id, blockNumber);
  const usage = { disk: BigInt(receipt?.disk_storage_used ?? 0), network: BigInt(receipt?.network_bandwidth_used ?? 0), compute: BigInt(receipt?.compute_bandwidth_used ?? 0) };
  return { transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed), usage, receipt };
}

/**
 * One signer from two wallets accounts, for a set-up paid by another wallet: the new account signs (its signature
 * allows the upload), then the paying wallet signs the same transaction (its signature pays the Mana). Refuses
 * when the second signature changed what the first one signed, or when either signature is missing.
 */
export function twoSigner(accountSigner, payerSigner) {
  return {
    getAddress: () => payerSigner.getAddress(),
    async signTransaction(tx) {
      const first = await accountSigner.signTransaction(clone(tx)) ?? tx;
      const n = first?.signatures?.length ?? 0;
      if (!first?.id || n < 1) throw new Error('The new account did not sign. Nothing was sent.');
      const second = await payerSigner.signTransaction(clone(first)) ?? first;
      const sameHeader = ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root'].every((f) => (['chain_id', 'nonce', 'operation_merkle_root'].includes(f)
        ? b64(second?.header?.[f]) === b64(first.header?.[f]) : String(second?.header?.[f] ?? '') === String(first.header?.[f] ?? '')));
      if (b64(second?.id) !== b64(first.id) || !sameHeader) {
        refuser('the paying wallet changed the transaction after the new account signed it (for example its Mana limit)');
      }
      if ((second?.signatures?.length ?? 0) < n + 1 || !same(second.signatures.slice(0, n), first.signatures)) refuser('the paying wallet did not add its own signature');
      return second;
    },
  };
}

/** The two set-up operations. Pure. */
export async function buildSetupOperations({ locker, bytecode, name }) {
  if (!ADDRESS.test(String(locker))) throw new Error('Pick the new token lock account.');
  const n = String(name ?? '').trim();
  if (!/^[\x20-\x7e]{1,32}$/.test(n)) throw new Error('Name: 1 to 32 plain letters, numbers, spaces or signs.');
  const upload = {
    upload_contract: {
      contract_id: locker,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(TOKEN_LOCK_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await lockContract(locker).functions.initialize({ name: n }, { onlyOperation: true });
  return [upload, operation];
}

/**
 * Sets up a new token lock. signer is a NEW, empty wallet account (it signs; it pays the Mana too unless payerSigner,
 * another wallet account, pays it, so no KOIN has to go to the new account; after
 * this its key can do nothing more for the token lock). Refused unless the account never sent a transaction and
 * gave no token allowance (checkSetupAccount; extraTokens: more tokens to check). Returns { locker, transactionId, blockNumber, rcUsed, usage, read }.
 */
export async function setupTokenLock({ provider, nodeUrl, signer, payerSigner, bytecode, name, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const locker = signer.getAddress();
  // Another wallet may pay the Mana (FINDING 1, real-wallet test): KOIN on the new account would stay there for good.
  const payer = payerSigner ? payerSigner.getAddress() : locker;
  if (!ADDRESS.test(String(payer))) throw new Error('Pick the wallet that pays the Mana.');
  const separate = payer !== locker;
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (sha !== TEMPLATE_SHA256) throw new Error(`The token lock code is not the current build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const state = await readContractState(nodeUrl, locker);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the token lock, and pick it. Nothing was sent.');
  // An allowance this account gave before would let its spender take the tokens locked here, forever.
  await checkSetupAccount(provider, locker, { network, tokens: extraTokens });
  await assertNoBlockKey(provider, locker, { network, unclearIsFine: true });
  const operations = JSON.parse(JSON.stringify(await buildSetupOperations({ locker, bytecode, name })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { locker, payer, operations }, { chainId, network, ...extra });
  const signWith = separate ? twoSigner(signer, payerSigner) : signer;
  const options = separate ? { chainId, payer, payee: locker } : { chainId, payer: locker };
  const transaction = new Transaction({ signer: checkedSigner(signWith, (tx) => verify(tx, {})), provider, options });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs, SETUP_ROOM);
  onStep('confirm');
  const read = await readTokenLock({ provider, nodeUrl }, locker);
  if (!read.isTokenLock || !read.knownTemplate || !read.sealed || !read.proven || read.notSetUp || read.info.name !== String(name).trim()) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the token lock does not read back as expected yet. Open it below in a minute.`);
  }
  return { locker, ...sent, read };
}

/** Sends one built action from the signer's wallet. built = buildAction(...)'s answer. */
export async function sendAction({ provider, nodeUrl, signer, locker, built, network, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !built) throw new TypeError('provider, nodeUrl, signer and built are required');
  // AB-122: built by buildAction, so it always names its tokens; an unknown token list is refused, never guessed.
  if (!Array.isArray(built.tokens)) throw new Error('This action does not say which tokens it runs. Press Review again. Nothing was sent.');
  const risky = unverifiedActionTokens(built.tokens, network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readTokenLock({ provider, nodeUrl }, locker);
  if (!read.isTokenLock || read.notSetUp || !read.proven) throw new Error(`${read.reason ?? 'This is not a token lock.'} Nothing was sent.`);
  if (built.deposit) {
    const want = depositStyleFor(read.info?.template);
    if (want === 'transfer' ? built.deposit.style !== 'transfer' : built.deposit.style === 'transfer') {
      throw new Error('This token lock takes tokens in another way than this action was built for. Open the token lock again. Nothing was sent.');
    }
    // Never put tokens where an old allowance of the token lock's address could take them.
    await assertNoAllowances(provider, locker, [built.deposit.token], { network });
  }
  const wallet = signer.getAddress();
  const operations = JSON.parse(JSON.stringify(built.operations));
  const verify = (tx, extra) => verifyActionTransaction(tx, { wallet, locker, operations, deposit: built.deposit }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  return sent;
}

export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if (error?.name === 'ManaError' || /out_of_mana|not enough mana/i.test(message)) {
    return 'The paying account does not have enough Mana. Mana comes from the KOIN an account holds: add some KOIN, wait a minute, and try again. Nothing was sent.';
  }
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted|does not read back/i.test(message)) {
    return 'It was sent, but the node did not confirm it in time. Look again in a minute before trying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}

export { ENTRY, TOKEN_LOCK_ABI };
export { hasBlockKey } from '../../allowances/src/sealed.js';
