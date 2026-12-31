// The tax splitter (an upgrade of the launch token, real-wallet test 2026-12-17): a sealed contract that a launch
// token's tax goes to (its tax_to), which shares the tax out by fixed, public rules: up to 5 parts that send to a
// wallet, add rewards to a Koinos Tools staking pool, or burn. Anyone can run it, at most once an hour.
//
// Set up = ONE transaction for a NEW, empty wallet account: upload (all three "authorizes" switches on) + initialize.
// Another wallet may pay its Mana (twoSigner), so no KOIN ever has to sit on the splitter's address. Then:
//   1. the token's owner points the tax at it (the launch token's set_tax_to);
//   2. for a staking part, the pool's admin hands the pool to the splitter (the token lock's set_pool_admin).
// Signed in the person's own wallet: this file never sees a private key. Works in the browser and Node.js.

import { Contract, Transaction, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { readLaunchToken } from './settings.js';
import {
  SETUP_ROOM, checkHeader, checkNetwork, checkSetupProof, checkedSigner, readPool, readTokenLock, refuser, sha256Hex, signAndSend, twoSigner,
  verifySetupTransaction,
} from '../../token-lock/src/lock.js';
import { ENTRY, TAX_SPLITTER_ABI } from './splitter-abi.js';

export const SPLITTER_TEMPLATE = 'koinos-tools-tax-splitter/1';
// Every tax splitter build this repo published, by code fingerprint (SHA-256). The last one is the one to upload.
export const SPLITTER_CODE = Object.freeze({
  'd39acf2790d9750507605a62b9dcf35e0f5bb2232ff5f7b5497f51f08eb855f9': SPLITTER_TEMPLATE,
  // The same template: a staking part goes on in a payout's last minute, so a pool everyone left can't hold it up.
  '2ae6f2738d6495ba124cdd86bd0d2edf78844d5195eec77ac4c63092578066f9': SPLITTER_TEMPLATE,
});
export const SPLITTER_SHA256 = Object.keys(SPLITTER_CODE).at(-1);
export const KINDS = Object.freeze({ send: 1, stake: 2, burn: 3 });
const KIND_NAME = Object.freeze({ 1: 'send', 2: 'stake', 3: 'burn' });
export const SPLIT_LIMITS = Object.freeze({ maxParts: 5, minGapMs: 3600 * 1000, minRewardMs: 60 * 1000, maxRewardMs: 5 * 365 * 86_400_000 });
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const DAY_MS = 86_400_000;
const big = (v) => BigInt(v ?? 0);

const splitterContract = (splitter, provider) => new Contract({ id: splitter, abi: TAX_SPLITTER_ABI, provider });

/** "12.5" (percent, up to 2 decimals) -> 1250 hundredths of a percent. Throws on anything else. */
export function percentToBps(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) throw new Error(`Share "${t}": a percent like 45 or 12.5 (at most 2 decimals).`);
  const [whole, frac = ''] = t.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (bps < 1 || bps > 10000) throw new Error('Each share: 0.01% to 100%.');
  return bps;
}

const percentOf = (bps) => `${(Number(bps) / 100).toString()}%`;

/**
 * The splitter's initialize arguments from a plain form, with the contract's own rules checked first:
 * { name, token, parts: [{ kind: 'send', to, percent } | { kind: 'stake', to: tokenLock, poolId, days, percent } | { kind: 'burn', percent }] }.
 */
export function buildSplitArgs({ name, token, parts } = {}) {
  const n = String(name ?? '').trim();
  if (!/^[\x20-\x7e]{1,32}$/.test(n)) throw new Error('Name: 1 to 32 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(String(token ?? ''))) throw new Error('Token: the address of your launch token.');
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > SPLIT_LIMITS.maxParts) throw new Error('Add 1 to 5 parts.');
  let total = 0;
  const out = parts.map((p, i) => {
    const label = `Part ${i + 1}`;
    const bps = percentToBps(p?.percent);
    total += bps;
    const kind = KINDS[p?.kind];
    if (!kind) throw new Error(`${label}: pick send, staking pool or burn.`);
    if (kind === KINDS.send) {
      if (!ADDRESS.test(String(p.to ?? '')) || p.to === token) throw new Error(`${label}: the wallet that gets this share (not the token).`);
      return { kind, to: p.to, pool_id: '0', duration_ms: '0', bps };
    }
    if (kind === KINDS.stake) {
      if (!ADDRESS.test(String(p.to ?? '')) || p.to === token) throw new Error(`${label}: the token lock's address.`);
      if (!/^\d+$/.test(String(p.poolId ?? '').trim())) throw new Error(`${label}: the staking pool's number.`);
      const ms = Math.round(Number(p.days) * DAY_MS);
      if (!Number.isFinite(ms) || ms < SPLIT_LIMITS.minRewardMs || ms > SPLIT_LIMITS.maxRewardMs) throw new Error(`${label}: pay out over 1 minute to 5 years (in days).`);
      return { kind, to: p.to, pool_id: String(p.poolId).trim(), duration_ms: String(ms), bps };
    }
    return { kind, to: '', pool_id: '0', duration_ms: '0', bps };
  });
  if (total !== 10000) throw new Error(`The shares add up to ${percentOf(total)}: they must add up to exactly 100%.`);
  return {
    name: n, token,
    // koilib writes an empty address as no bytes: a burn part carries no address.
    parts: out.map((p) => (p.kind === KINDS.burn ? { kind: p.kind, pool_id: p.pool_id, duration_ms: p.duration_ms, bps: p.bps } : p)),
  };
}

/** Plain parts from the chain's answer. */
export function normalizeParts(parts = []) {
  return parts.map((p) => ({
    kind: KIND_NAME[Number(p.kind ?? 0)] ?? 'unknown', to: p.to ?? '', poolId: big(p.pool_id), durationMs: big(p.duration_ms), bps: Number(p.bps ?? 0),
  }));
}

export function normalizeSplitter(r = {}) {
  return {
    template: r.template ?? '', name: r.name ?? '', token: r.token ?? '', parts: normalizeParts(r.parts ?? []), runs: big(r.runs),
    totalSplit: big(r.total_split), lastRunMs: big(r.last_run_ms), minGapMs: big(r.min_gap_ms),
    setupTransaction: r.setup_transaction ?? '', setupHeight: big(r.setup_height),
  };
}

const shortAddress = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const daysText = (ms) => {
  const d = Number(ms) / DAY_MS;
  return Number.isInteger(d) ? `${d} day${d === 1 ? '' : 's'}` : `${Math.round(d * 24 * 10) / 10} hours`;
};

/**
 * One plain line per part, e.g. "55%: rewards for staking pool #3 (token lock 1AbcDe…wxyz), paid out over 30 days".
 * { full: true } shows whole addresses (the "Check before you sign" box: look-alike addresses share their ends).
 */
export function describeParts(parts, { full = false } = {}) {
  const short = full ? (a) => a : shortAddress;
  return parts.map((p) => {
    if (p.kind === 'send') return `${percentOf(p.bps)}: sent to ${short(p.to)}`;
    if (p.kind === 'stake') return `${percentOf(p.bps)}: rewards for staking pool #${p.poolId} (token lock ${short(p.to)}), paid out over ${daysText(p.durationMs)} (less if a payout is already running)`;
    if (p.kind === 'burn') return `${percentOf(p.bps)}: burned`;
    return `${percentOf(p.bps)}: unknown`;
  });
}

/** When the next run is allowed (ms since 1970): now if it never ran. */
export function nextRunMs(info) {
  return info.runs === 0n ? 0n : info.lastRunMs + info.minGapMs;
}

/**
 * Reads a tax splitter: { exists, isSplitter, knownTemplate, codeSha256, sealed, proven, notSetUp, info, reason }.
 * Use it only when isSplitter, sealed and proven are all true.
 */
export async function readSplitter({ provider, nodeUrl, network = 'test' }, splitter) {
  if (!ADDRESS.test(String(splitter))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, splitter);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = SPLITTER_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isSplitter: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a tax splitter published by Koinos Tools.' };
  const { result } = await splitterContract(splitter, provider).functions.get_info({});
  const info = normalizeSplitter(result ?? {});
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This tax splitter is not set up yet.' };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, splitter, info, { initializeEntry: ENTRY.initialize, codes: SPLITTER_CODE });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it.` };
  // An allowance its address gave before the set-up (possible with a hand-made set-up) would let the spender take the tax.
  try {
    await assertNoAllowances(provider, splitter, [info.token], { network });
  } catch (e) {
    return { ...base, info, reason: e.message.replace(/ Nothing was sent\.$/, '') };
  }
  return { ...base, proven: true, info };
}

// One staking part's pool, checked: { problem: '' when fine, else what is wrong (these never change, except the
// admin), pool }.
async function poolProblem({ provider, nodeUrl }, token, p, label) {
  const lock = await readTokenLock({ provider, nodeUrl }, p.to);
  if (!lock.isTokenLock || !lock.proven) return { problem: `${label}: ${p.to} is not a proven Koinos Tools token lock.` };
  const pool = await readPool(provider, p.to, p.poolId).catch(() => null);
  if (!pool?.admin) return { problem: `${label}: the pool was not found.` };
  if (pool.rewardToken !== token) return { problem: `${label}: the pool pays its rewards in another token.`, pool };
  if (pool.decaying) return { problem: `${label}: the pool's payout shrinks over time; the splitter needs an even one.`, pool };
  return { problem: '', pool };
}

/**
 * What still stops a run, and good steps still open, in plain words: { todo: [...], tips: [...] } (todo [] = a run
 * can go). Checks each staking pool (and that this splitter is its admin), and the token: a launch token's wallet
 * limits, or the owner marking the splitter or a part as a pool, would make runs fail unless the splitter is tax-free.
 */
export async function splitterTodo({ provider, nodeUrl }, splitter, info, nowMs = Date.now()) {
  const todo = [];
  const tips = [];
  for (const [i, p] of info.parts.entries()) {
    if (p.kind !== 'stake') continue;
    const label = `Part ${i + 1} (staking pool #${p.poolId})`;
    const { problem, pool } = await poolProblem({ provider, nodeUrl }, info.token, p, label);
    if (problem) {
      todo.push(`${problem} This part can never run: set up a new splitter.`);
      continue;
    }
    if (pool.admin !== splitter) todo.push(`${label}: its admin (${shortAddress(pool.admin)}) hands the pool to this splitter on the token lock page (Change the pool's admin).`);
  }
  const t = await readLaunchToken(nodeUrl, info.token).catch(() => null);
  if (t?.isLaunchToken && !t.notSetUp) {
    const s = t.settings;
    if (s.tax_to !== splitter) tips.push('The token\'s tax does not go here yet: in Manage a token, pick "Change where the tax goes" and paste this splitter\'s address.');
    const exempt = (t.exempt ?? []).includes(splitter);
    if (!exempt) {
      // The wallet limit counts only transfers to plain wallets, so it can only block a part that sends.
      const limits = BigInt(s.limits_end_ms ?? 0) > BigInt(nowMs) && BigInt(s.max_wallet ?? 0) > 0n && info.parts.some((p) => p.kind === 'send');
      const marked = [splitter, ...info.parts.map((p) => p.to).filter(Boolean)].some((a) => (t.pools ?? []).includes(a));
      const fix = 'in Manage a token, pick "Add or remove a tax-free address" and add this splitter\'s address.';
      if (limits) todo.push(`The token's launch wallet limit could refuse what a run sends to a wallet: ${fix}`);
      else if (marked) todo.push(`The splitter or one of its parts is marked as a pool of the token, so every run would be taxed and fail: ${fix}`);
      else tips.push(`Make the splitter tax-free, so the token's owner can never make runs fail by marking it as a pool: ${fix}`);
    }
  }
  return { todo, tips };
}

/** The two set-up operations. Pure apart from koilib's encoding. */
export async function buildSplitterSetupOperations({ splitter, bytecode, args }) {
  if (!ADDRESS.test(String(splitter))) throw new Error('Pick the new splitter account.');
  const upload = {
    upload_contract: {
      contract_id: splitter,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(TAX_SPLITTER_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await splitterContract(splitter).functions.initialize(args, { onlyOperation: true });
  return [upload, operation];
}

/**
 * Sets up a new tax splitter. signer is a NEW, empty wallet account; payerSigner (another wallet account) pays the
 * Mana, so no KOIN has to go to the new account, where it would stay for good. form = buildSplitArgs's input.
 * Returns { splitter, transactionId, blockNumber, rcUsed, usage, read }.
 */
export async function setupSplitter({ provider, nodeUrl, signer, payerSigner, bytecode, form, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const splitter = signer.getAddress();
  const payer = payerSigner ? payerSigner.getAddress() : splitter;
  if (!ADDRESS.test(String(payer))) throw new Error('Pick the wallet that pays the Mana.');
  const separate = payer !== splitter;
  const args = buildSplitArgs(form);
  if (args.parts.some((p) => p.to === splitter)) throw new Error('A part can not send to the splitter itself. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  // These never change: a wrong pool, or a send to a contract, would trap the tax for good.
  for (const [i, p] of args.parts.entries()) {
    if (p.kind === KINDS.send && (await readContractState(nodeUrl, p.to)).exists) {
      throw new Error(`Part ${i + 1}: ${p.to} is a contract. A part that sends needs a plain wallet. Nothing was sent.`);
    }
    if (p.kind === KINDS.stake) {
      const { problem } = await poolProblem({ provider, nodeUrl }, args.token, { to: p.to, poolId: p.pool_id }, `Part ${i + 1} (staking pool #${p.pool_id})`);
      if (problem) throw new Error(`${problem} Nothing was sent.`);
    }
  }
  const sha = await sha256Hex(bytecode);
  if (sha !== SPLITTER_SHA256) throw new Error(`The tax splitter code is not the current build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const state = await readContractState(nodeUrl, splitter);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the splitter, and pick it. Nothing was sent.');
  // An allowance this account gave before would let its spender take the tax waiting here.
  await checkSetupAccount(provider, splitter, { network, tokens: [args.token] });
  const operations = JSON.parse(JSON.stringify(await buildSplitterSetupOperations({ splitter, bytecode, args })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { locker: splitter, payer, operations }, { chainId, network, ...extra });
  const signWith = separate ? twoSigner(signer, payerSigner) : signer;
  const options = separate ? { chainId, payer, payee: splitter } : { chainId, payer: splitter };
  const transaction = new Transaction({ signer: checkedSigner(signWith, (tx) => verify(tx, {})), provider, options });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs, SETUP_ROOM);
  onStep('confirm');
  const read = await readSplitter({ provider, nodeUrl, network }, splitter);
  if (!read.isSplitter || !read.sealed || !read.proven || read.notSetUp || read.info.name !== args.name) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the splitter does not read back as expected yet. Open it below in a minute.`);
  }
  return { splitter, ...sent, read };
}

/** Throws unless tx is exactly one call of the splitter's run, paid by `wallet`. */
export function verifyRunTransaction(tx, { wallet, splitter }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) refuser('it must have exactly one operation');
  const call = ops[0]?.call_contract;
  if (!call || Object.keys(ops[0]).length !== 1) refuser('the operation is not a contract call');
  if (call.contract_id !== splitter || Number(call.entry_point) !== ENTRY.run) refuser('it is not the splitter\'s run');
  if ((call.args ?? '') !== '') refuser('the run was given arguments');
}

/** Runs the splitter (anyone may; the signer's wallet pays the Mana). Returns signAndSend's answer plus the amount split. */
export async function runSplitter({ provider, nodeUrl, signer, splitter, network, nowMs = Date.now(), waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readSplitter({ provider, nodeUrl, network }, splitter);
  if (!read.isSplitter || read.notSetUp || !read.proven) throw new Error(`${read.reason ?? 'This is not a tax splitter.'} Nothing was sent.`);
  const next = nextRunMs(read.info);
  if (BigInt(nowMs) < next) throw new Error(`It ran less than an hour ago: it can run again at ${new Date(Number(next)).toLocaleTimeString()}. Nothing was sent.`);
  const { todo } = await splitterTodo({ provider, nodeUrl }, splitter, read.info, nowMs);
  if (todo.length) throw new Error(`${todo.join(' ')} Nothing was sent.`);
  const wallet = signer.getAddress();
  const operations = [{ call_contract: { contract_id: splitter, entry_point: ENTRY.run, args: '' } }];
  const verify = (tx, extra) => verifyRunTransaction(tx, { wallet, splitter }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  return sent;
}

export { ENTRY as SPLITTER_ENTRY, TAX_SPLITTER_ABI };
