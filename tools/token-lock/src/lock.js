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
import { assertNotRevertedInBlock, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances } from '../../allowances/src/allowances.js';
import { formatAmount, parseAmount } from '../../token-launch/src/settings.js';
import { ENTRY, TOKEN_LOCK_ABI } from './abi.js';

export const TEMPLATE = 'koinos-tools-token-lock/1';
// SHA-256 of every token lock build this repo published -> template. Keep old ones once used on mainnet.
// The last one is the current build; set-up only uses it.
export const TEMPLATE_CODE = Object.freeze({
  // First build (PR 57): actions in a person's name also passed for any app contract they signed a transaction for.
  'ce22fdddf6fa4e9fff919ab156a143f73f8753e70bd0e4257134b84a415d4610': TEMPLATE,
  '8a2f7ef11dccf7e6cf6af75b7dd071e03dd669aba921c45ebcc3e0a93b63f9f6': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const LIMITS = Object.freeze({ maxLockMs: 100 * 365 * 24 * 3600 * 1000, minRewardMs: 60 * 1000, maxRewardMs: 5 * 365 * 24 * 3600 * 1000, list: 50 });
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
  };
}

export const SCALE = 10n ** 18n;
/** Rewards a pool pays per day right now, in base units (rate is per ms, in 10^18ths). */
export const rewardsPerDay = (pool) => (pool.rate * 86_400_000n) / SCALE;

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
 * and published builds in `options`.
 */
export async function checkSetupProof(provider, locker, info, { initializeEntry = ENTRY.initialize, codes = TEMPLATE_CODE } = {}) {
  if (!info.setupTransaction || !info.setupHeight) return { ok: false, reason: 'It does not say how it was set up.' };
  const txId = `0x${toHex(fromB64(info.setupTransaction))}`;
  const head = await provider.getHeadInfo();
  const answer = await provider.call('block_store.get_blocks_by_height', {
    head_block_id: head.head_topology.id, ancestor_start_height: Number(info.setupHeight), num_blocks: 2, return_block: true, return_receipt: true,
  });
  for (const item of answer?.block_items ?? []) {
    const tx = (item.block?.transactions ?? []).find((x) => x?.id === txId);
    if (!tx) continue;
    const receipt = (item.receipt?.transaction_receipts ?? []).find((x) => x?.id === txId);
    if (!receipt || receipt.reverted) return { ok: false, reason: 'Its set-up transaction was reverted.' };
    const ops = tx.operations ?? [];
    const up = ops[0]?.upload_contract;
    const init = ops[1]?.call_contract;
    if (ops.length !== 2 || !up || !init) return { ok: false, reason: 'Its set-up transaction is not an upload followed by initialize.' };
    if (up.contract_id !== locker || init.contract_id !== locker || Number(init.entry_point) !== initializeEntry) return { ok: false, reason: 'Its set-up transaction is for another address.' };
    if (!(up.authorizes_call_contract && up.authorizes_transaction_application && up.authorizes_upload_contract)) return { ok: false, reason: 'It was set up with a safety switch off.' };
    const sha = await sha256Hex(fromB64(up.bytecode));
    if (!codes[sha]) return { ok: false, reason: 'It was set up with code that is not a Koinos Tools build.' };
    return { ok: true };
  }
  return { ok: false, reason: 'Its set-up transaction was not found where it says.' };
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
  const oldBuild = Boolean(knownTemplate) && state.codeSha256 !== TEMPLATE_SHA256;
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
  return { staked: big(result?.staked), earned: big(result?.earned), owed: big(result?.owed) };
}

/** { symbol, name, decimals } of a token, read with the built-in token ABI. */
export async function readToken(provider, token) {
  if (!ADDRESS.test(String(token))) throw new Error('That is not a Koinos address.');
  const fns = tokenContract(token, provider).functions;
  try {
    const [{ result: s }, { result: d }] = await Promise.all([fns.symbol(), fns.decimals()]);
    return { symbol: s?.value ?? '', decimals: Number(d?.value ?? 0) };
  } catch {
    throw new Error('That address is not a token (it does not answer symbol and decimals).');
  }
}

// ---------- dates ----------

/** A date typed in a page's date-time field (local time) -> milliseconds. */
export function parseDate(text, label = 'Date') {
  const ms = Date.parse(String(text ?? ''));
  if (!Number.isFinite(ms)) throw new Error(`${label}: pick a date and time.`);
  return BigInt(ms);
}

// ---------- building actions ----------

/**
 * Builds one action -> { operations, lines } (lines = plain sentences of what it does). Pure: nothing
 * is signed or sent. ctx: { locker, wallet, nowMs, token: { symbol, decimals } (the token involved),
 * lock (for lock actions), pool (for pool actions), stake (for unstake) }.
 * params are the form's text values.
 */
export async function buildAction(kind, params, ctx) {
  const { locker, wallet } = ctx;
  if (!ADDRESS.test(String(locker))) throw new Error('Open a token lock first.');
  if (!ADDRESS.test(String(wallet))) throw new Error('Connect your wallet first.');
  const fns = lockContract(locker).functions;
  const op = async (name, args) => (await fns[name](args, { onlyOperation: true })).operation;
  const transfer = async (token, amount) => (await tokenContract(token).functions.transfer({ from: wallet, to: locker, value: String(amount) }, { onlyOperation: true })).operation;
  const now = BigInt(ctx.nowMs ?? Date.now());
  const sym = ctx.token?.symbol ?? '';
  const dec = ctx.token?.decimals ?? 0;
  const show = (v) => `${formatAmount(v, dec)} ${sym}`.trim();
  const address = (v, label) => {
    const a = String(v ?? '').trim();
    if (!ADDRESS.test(a)) throw new Error(`${label}: paste a Koinos address.`);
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
        operations: [await transfer(token, amount), await op('create_lock', {
          token, beneficiary, amount: String(amount), start_ms: String(start), cliff_ms: String(cliff), end_ms: String(end), title: t, creator: wallet,
        })],
        lines,
        deposit: { token, amount },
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
      return {
        operations: [await op('create_pool', { admin: wallet, stake_token: stakeToken, reward_token: rewardToken, title: t })],
        lines: [`Start a staking pool: people stake ${stakeToken} and earn ${rewardToken}. Your wallet is its admin: you add the rewards, and you can never take them or anyone's stake back.`],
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
      return {
        operations: [await transfer(pool.rewardToken, amount), await op('fund_pool', { id: String(pool.id), amount: String(amount), duration_ms: String(ms) })],
        lines: [`Send ${show(amount)} of rewards to the pool, paid out evenly over ${days} day(s) to everyone staking${pool.periodEndMs > now ? ' (with the rewards still unpaid, which start again over this new time)' : ''}. You can not take them back.`],
        deposit: { token: pool.rewardToken, amount },
      };
    }
    case 'stake': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      const amount = amountOf(params.amount);
      return {
        operations: [await transfer(pool.stakeToken, amount), await op('stake', { id: String(pool.id), staker: wallet, amount: String(amount) })],
        lines: [`Stake ${show(amount)} in pool ${pool.id}. You can take it back at any time.`],
        deposit: { token: pool.stakeToken, amount },
      };
    }
    case 'unstake': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      const amount = amountOf(params.amount);
      if (amount > (ctx.stake?.staked ?? 0n)) throw new Error('That is more than your wallet has staked here.');
      // Rewards are collected separately, so a broken reward token can never stop a stake coming back.
      const lines = [`Take ${show(amount)} back from pool ${pool.id}.`];
      if ((ctx.stake?.earned ?? 0n) > 0n) lines.push('Your rewards stay in the pool for you: collect them with Collect rewards.');
      return { operations: [await op('unstake', { id: String(pool.id), staker: wallet, amount: String(amount) })], lines };
    }
    case 'claim_rewards': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if ((ctx.stake?.earned ?? 0n) <= 0n) throw new Error('No rewards to collect yet.');
      return { operations: [await op('claim_rewards', { id: String(pool.id), staker: wallet })], lines: ['Collect the rewards you have earned.'] };
    }
    case 'set_pool_admin': {
      const pool = ctx.pool;
      if (!pool) throw new Error('Open the pool first.');
      if (pool.admin !== wallet) throw new Error('Only the pool\'s admin can hand it over. Connect that wallet.');
      const to = address(params.admin, 'New admin');
      return { operations: [await op('set_pool_admin', { id: String(pool.id), admin: to })], lines: [`Hand pool ${pool.id} to ${to}. Only that wallet can add rewards from then on.`], oneWay: true };
    }
    default:
      throw new Error(`Unknown action ${kind}`);
  }
}

export const ACTIONS = Object.freeze(['create_lock', 'claim_lock', 'set_beneficiary', 'extend_lock', 'create_pool', 'fund_pool', 'stake', 'unstake', 'claim_rewards', 'set_pool_admin']);

// ---------- checking what the wallet signs ----------

export function checkHeader(h, payer, expect, refuse) {
  if (h.payer !== payer) refuse('another account pays for it');
  if (h.payee && h.payee !== payer) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && h.chain_id === MAINNET_CHAIN_ID) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && h.chain_id !== MAINNET_CHAIN_ID) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      if (String(h[field] ?? '') !== String(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const refuser = (why) => {
  throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
};

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the lock address. */
export function verifySetupTransaction(tx, { locker, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, locker, expect, refuser);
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
 * Throws unless tx is exactly the action that was built, paid by `wallet`: calls to the token lock only,
 * plus (for a deposit) one transfer of the token, from the wallet to the token lock, first.
 */
export function verifyActionTransaction(tx, { wallet, locker, operations, deposit }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== operations.length) refuser('it has a different number of operations');
  ops.forEach((o, i) => {
    const call = o?.call_contract;
    if (!call || Object.keys(o).length !== 1) refuser('an operation is not a contract call');
    if (deposit && i === 0) {
      if (call.contract_id !== deposit.token || call.entry_point !== TRANSFER) refuser('the first operation is not the token transfer');
    } else if (call.contract_id !== locker) refuser('it calls another contract');
  });
  if (!same(ops, operations)) refuser('the operations were changed');
}

// ---------- sending ----------

export async function checkNetwork(provider, network) {
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && chainId !== MAINNET_CHAIN_ID) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && chainId === MAINNET_CHAIN_ID) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  return chainId;
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function checkedSigner(signer, check) {
  return {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const signed = await signer.signTransaction(tx);
      check(signed ?? tx);
      return signed;
    },
  };
}

export async function signAndSend(transaction, verify, onStep, waitMs) {
  onStep('estimate');
  // Generous room: a staking pool's reward counter does more work in the block than in the test run
  // when time has passed since its last update. Unused Mana is not charged.
  const estimate = await estimateMana(transaction, { marginPercent: 100, extraRc: 2_000_000n });
  verify(transaction.transaction, {});
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  verify(transaction.transaction, { header });
  if (transaction.transaction.id !== id) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);
  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The contract refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  await assertNotRevertedInBlock(transaction.provider, transaction.transaction.id, blockNumber);
  const usage = { disk: BigInt(receipt?.disk_storage_used ?? 0), network: BigInt(receipt?.network_bandwidth_used ?? 0), compute: BigInt(receipt?.compute_bandwidth_used ?? 0) };
  return { transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed), usage, receipt };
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
 * Sets up a new token lock. signer is a NEW, empty wallet account (it signs and pays the Mana; after
 * this its key can do nothing more for the token lock). Refused when the account has given token allowances
 * (checkLockerAllowances; extraTokens: more tokens to check). Returns { locker, transactionId, blockNumber, rcUsed, usage, read }.
 */
export async function setupTokenLock({ provider, nodeUrl, signer, bytecode, name, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const locker = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (sha !== TEMPLATE_SHA256) throw new Error(`The token lock code is not the current build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const state = await readContractState(nodeUrl, locker);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the token lock, and pick it. Nothing was sent.');
  // An allowance this account gave before would let its spender take the tokens locked here, forever.
  const allowances = await checkLockerAllowances(provider, locker, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s): the spender could take the tokens locked here. Create a NEW account in Kondor for the token lock. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(await buildSetupOperations({ locker, bytecode, name })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { locker, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: locker } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readTokenLock({ provider, nodeUrl }, locker);
  if (!read.isTokenLock || !read.knownTemplate || !read.sealed || !read.proven || read.notSetUp || read.info.name !== String(name).trim()) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the token lock does not read back as expected yet. Open it below in a minute.`);
  }
  return { locker, ...sent, read };
}

/** Sends one built action from the signer's wallet. built = buildAction(...)'s answer. */
export async function sendAction({ provider, nodeUrl, signer, locker, built, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !built) throw new TypeError('provider, nodeUrl, signer and built are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readTokenLock({ provider, nodeUrl }, locker);
  if (!read.isTokenLock || read.notSetUp || !read.proven) throw new Error(`${read.reason ?? 'This is not a token lock.'} Nothing was sent.`);
  if (built.deposit) {
    // Never put tokens where an old allowance of the token lock's address could take them.
    const allowances = await checkLockerAllowances(provider, locker, { network, extraTokens: [built.deposit.token], info: read.info });
    if (allowances.rows.length) throw new Error(`DANGER: this token lock's address gave ${allowances.rows.length} token allowance(s) before it was set up. Nothing can cancel them, and their spenders can take tokens put in it. Do not put tokens in it. Nothing was sent.`);
    if (!allowances.complete) throw new Error('Could not check this token lock for token allowances on this node, so nothing was put in it. Try again, or use a node with account history. Nothing was sent.');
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
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && /\b(reject(ed)?|denied|declined|cancell?ed by (the )?user|user (closed|cancell?ed))\b/i.test(message)) {
    return 'You said no in Kondor. Nothing was sent.';
  }
  return explainError(error)?.message ?? message;
}

export { ENTRY, TOKEN_LOCK_ABI };
