// The Koinos Tools 2-of-3 multisig wallet: set one up, read it and its proposals in plain words, and build
// every action the page offers. Signed in the person's own wallet (Kondor): this file never sees a private
// key. Works in the browser and Node.js.
//
// Set up = ONE transaction from a NEW, empty wallet account, with two operations:
//   1. upload_contract: the template code (its SHA-256 must be a build this repo published), with all
//      three "authorizes" switches on, so the contract decides everything done in that address's name;
//   2. initialize: a name and the 3 owners. From then on the contract refuses everything in its own name
//      except the calls of a proposal that 2 owners approved, so that account's key is useless.
// Every owner action is one transaction from an owner's wallet, with one call to the multisig: propose,
// approve (it carries the sha256 of the exact calls the owner saw, audit AB-121), revoke or cancel.
// A proposal with 2 approvals is RUN separately (runProposal): a transaction the multisig pays for itself, signed
// only by a throwaway key made for that one run and then forgotten (it holds nothing), so no owner's signature is
// ever in the transaction the proposal's calls run in (audit AB-032).
// Safety steps, the same as the token lock page: the network is the one picked; a free dry run sizes the
// Mana; what the wallet signed is compared, field by field, with what was built; then it is sent and the
// block is checked for a revert.

import { Contract, Serializer, Signer, Transaction, utils } from 'koilib';
import { assertNotRevertedInBlock, getMana } from '../../koilib-fixes/src/index.js';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { formatAmount, parseAmount } from '../../token-launch/src/settings.js';
import {
  checkHeader, checkNetwork, checkSetupProof, checkedSigner, describeError, MAINNET_CHAIN_ID, NETWORKS, refuser, sha256Hex, signAndSend,
} from '../../token-lock/src/lock.js';
import { MAX_DECIMALS, safeSymbol } from '../../escrow/src/escrow.js';
import { ENTRY, MULTISIG_ABI } from './abi.js';
import { isAddressTypo, isKoinosAddress } from '../../kit/src/address.js';

export const TEMPLATE = 'koinos-tools-multisig/2';
// SHA-256 of every multisig build this repo published -> template. Keep old ones once used on mainnet.
// Version 1 (8696d393...) was never uploaded to mainnet ("do not upload" until AB-032/AB-121 were fixed): dropped.
export const TEMPLATE_CODE = Object.freeze({
  '6b1eac376a11a56eeb739cfdf3b5614a658a58a9ba50a8fc016b6c5b71efaf0d': TEMPLATE,
});
// The most the wallet pays for one run (10 KOIN of Mana), and how often it pays for a run of the same proposal:
// the contract's RUN_RC_LIMIT and RETRY_MS.
export const RUN_RC_LIMIT = 1_000_000_000n;
export const RETRY_MS = 120_000;
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const LIMITS = Object.freeze({ owners: 3, threshold: 2, minLifeMs: 60_000, maxLifeMs: 30 * 86_400_000, maxCalls: 5, maxArgsBytes: 4096, maxTotalArgsBytes: 4096, list: 20 });
export const STATUS = Object.freeze({ 0: 'waiting', 1: 'done', 2: 'cancelled' });
// KOIN's address on mainnet (a page shortcut; any token address can be typed).
export const KOIN_MAINNET = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const TRANSFER_ENTRY = 0x27f576ca;
export const TOKEN_APPROVE_ENTRY = 0x74e21680; // KCS-4 approve (the same name, so the same number, as the multisig's own approve)
export const UNLIMITED = 2n ** 64n - 1n;
const TEXT = /^[\x20-\x7e]*$/;

export { formatAmount, parseAmount, MAINNET_CHAIN_ID, NETWORKS, describeError, sha256Hex };

const walletContract = (address, provider) => new Contract({ id: address, abi: MULTISIG_ABI, provider });
const tokenContract = (token, provider) => new Contract({ id: token, abi: utils.tokenAbi, provider });
const big = (v) => BigInt(v ?? 0);

// ---------- reading ----------

/** Plain proposal object from the chain's answer. */
export function normalizeProposal(p = {}) {
  return {
    id: big(p.id), proposer: p.proposer ?? '', title: p.title ?? '',
    calls: (p.calls ?? []).map((c) => ({ contract_id: c.contract_id ?? '', entry_point: Number(c.entry_point ?? 0), args: c.args ?? '' })),
    approvals: [...(p.approvals ?? [])], status: Number(p.status ?? 0), createdMs: big(p.created_ms), expiresMs: big(p.expires_ms),
    doneMs: big(p.done_ms), doneBy: p.done_by ?? '', ownersVersion: big(p.owners_version), lastTryMs: big(p.last_try_ms),
  };
}

export function normalizeInfo(r = {}) {
  return {
    template: r.template ?? '', name: r.name ?? '', owners: [...(r.owners ?? [])], threshold: Number(r.threshold ?? 0),
    proposalCount: big(r.proposal_count), setupTransaction: r.setup_transaction ?? '', setupHeight: big(r.setup_height),
    ownersVersion: big(r.owners_version),
  };
}

/** Approvals that still count (from wallets that are owners now). */
export const countApprovals = (proposal, owners) => proposal.approvals.filter((a) => owners.includes(a)).length;

/**
 * Where a proposal stands, in plain words: { state, text }. state: waiting | expired | stale | done | cancelled.
 * info: the wallet's { owners, ownersVersion }.
 */
export function proposalState(proposal, info, nowMs) {
  if (proposal.status === 1) return { state: 'done', text: `Done: it ran on ${new Date(Number(proposal.doneMs)).toLocaleString()}.` };
  if (proposal.status === 2) return { state: 'cancelled', text: 'Cancelled by the owner who proposed it.' };
  if (proposal.ownersVersion !== BigInt(info.ownersVersion ?? 0n)) return { state: 'stale', text: 'The owners changed since it was proposed, so it can not run. Propose it again if needed.' };
  if (BigInt(nowMs) > proposal.expiresMs) return { state: 'expired', text: 'Ran out of time without a second approval. It can not run: propose it again if needed.' };
  const n = countApprovals(proposal, info.owners);
  const until = new Date(Number(proposal.expiresMs)).toLocaleString();
  if (n >= LIMITS.threshold) return { state: 'ready', text: `Ready: approved by ${n} owners. Press Run before ${until}; the multisig pays the Mana.` };
  return { state: 'waiting', text: `Waiting: ${n} of ${LIMITS.threshold} approvals, until ${until}.` };
}

const serializer = new Serializer(MULTISIG_ABI.koilib_types);

/** sha256 (hex) of a proposal's calls, exactly as the contract hashes them for approve (a call_list message). */
export async function callsHash(calls) {
  const bytes = await serializer.serialize({ calls: calls.map((c) => ({ contract_id: c.contract_id, entry_point: c.entry_point, args: c.args })) }, 'multisig.call_list');
  return sha256Hex(bytes);
}

/**
 * Reads a multisig wallet: { exists, isMultisig, knownTemplate, codeSha256, sealed, proven, info, reason }.
 * Use it only when knownTemplate, sealed and proven are all true.
 */
export async function readMultisig({ provider, nodeUrl }, address) {
  if (!ADDRESS.test(String(address))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isMultisig: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a multisig wallet published by Koinos Tools.' };
  const { result } = await walletContract(address, provider).functions.get_info({});
  const info = normalizeInfo(result);
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This multisig wallet is not set up yet.' };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, address, info, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it: it may hold fake proposals or owners.` };
  return { ...base, proven: true, info };
}

export async function readProposal(provider, address, id) {
  const { result } = await walletContract(address, provider).functions.get_proposal({ id: String(id) });
  return normalizeProposal(result);
}

/** Proposals, newest first (at most max; see proposalCount in the wallet's info for how many there are). */
export async function listProposals(provider, address, { max = 100 } = {}) {
  const fns = walletContract(address, provider).functions;
  const out = [];
  let start = 0n;
  while (out.length < max) {
    let page;
    try {
      const { result } = await fns.get_proposals({ start: String(start), limit: LIMITS.list });
      page = (result?.proposals ?? []).map(normalizeProposal);
    } catch (e) {
      // A page of very large proposals can pass what one node read may return: read them one at a time,
      // so no proposal can hide behind a big one.
      page = await readOneByOne(fns, start, LIMITS.list, e);
    }
    out.push(...page);
    const last = page.at(-1);
    // A page can hold fewer than asked (the wallet stops before a page gets too big): go on until id 1.
    if (!last || last.id <= 1n) break;
    start = last.id - 1n;
  }
  return out;
}

async function readOneByOne(fns, start, limit, firstError) {
  let id = start;
  if (id === 0n) {
    const { result } = await fns.get_info({});
    id = BigInt(result?.proposal_count ?? 0);
  }
  const page = [];
  for (; id > 0n && page.length < limit; id--) {
    const { result } = await fns.get_proposal({ id: String(id) });
    if (result) page.push(normalizeProposal(result));
  }
  if (!page.length && start !== 0n) throw firstError;
  return page;
}

// Token allowances an address gave: the shared check, kept under its old name here.
export { checkAccountAllowances as checkAllowances };

/** { symbol, decimals } of a token, read with the built-in token ABI. */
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

export async function readBalance(provider, token, owner) {
  const { result } = await tokenContract(token, provider).functions.balanceOf({ owner });
  return big(result?.value);
}

// ---------- what a proposal does, in plain words ----------

/**
 * One call of a proposal in plain words: { kind, text, warn }. Only built-in ABIs are used to decode (a
 * token transfer or allowance, or the wallet's own replace_owner); anything else is shown as an unknown call.
 * tokens: { [address]: { symbol, decimals, verified } } already read (missing ones show base units). The
 * token's address is always shown: any contract can call itself "KOIN". verified === false (not on the
 * verified token list) adds a warning.
 */
export async function describeCall(call, { wallet, tokens = {} } = {}) {
  const op = { call_contract: { contract_id: call.contract_id, entry_point: call.entry_point, args: call.args } };
  if (call.contract_id === wallet && call.entry_point === ENTRY.replace_owner) {
    const { args } = await walletContract(wallet).decodeOperation(op);
    return { kind: 'replace_owner', text: `Swap owner ${args.old_owner} for ${args.new_owner}.`, oldOwner: args.old_owner, newOwner: args.new_owner };
  }
  if (call.entry_point === TRANSFER_ENTRY) {
    let args;
    try {
      ({ args } = await tokenContract(call.contract_id).decodeOperation(op));
    } catch {
      return { kind: 'unknown', text: `A call to ${call.contract_id} that looks like a token transfer but can not be read.`, warn: true };
    }
    const amount = tokenAmount(big(args.value), call.contract_id, tokens);
    if (args.from !== wallet) return { kind: 'unknown', text: `Move ${amount.text} from ${args.from} (NOT this wallet) to ${args.to}.`, warn: true };
    return { kind: 'transfer', text: `Send ${amount.text} to ${args.to}.`, token: call.contract_id, to: args.to, value: big(args.value), warn: amount.warn };
  }
  if (call.entry_point === TOKEN_APPROVE_ENTRY) {
    let args;
    try {
      ({ args } = await tokenContract(call.contract_id).decodeOperation(op));
    } catch {
      return { kind: 'unknown', text: `A call to ${call.contract_id} that looks like a token allowance but can not be read.`, warn: true };
    }
    const value = big(args.value);
    const amount = tokenAmount(value, call.contract_id, tokens);
    if (args.owner !== wallet) return { kind: 'unknown', text: `Set an allowance for ${args.owner} (NOT this wallet) on token ${call.contract_id}.`, warn: true };
    if (value === 0n) return { kind: 'revoke', text: `Cancel the allowance of ${args.spender} on token ${call.contract_id} (set it to 0).`, spender: args.spender };
    return {
      kind: 'allowance',
      text: `Allow ${args.spender} to take ${value === UNLIMITED ? 'ALL of this wallet\'s' : `up to ${amount.text} of this wallet's`} tokens (${call.contract_id}) at any time, with no further approval.`,
      warn: true,
    };
  }
  const bytes = call.args ? utils.decodeBase64url(call.args).length : 0;
  return {
    kind: 'unknown',
    text: `An unknown call to contract ${call.contract_id} (entry point 0x${call.entry_point.toString(16).padStart(8, '0')}, ${bytes} bytes of arguments). Only approve it if you know exactly what it does.`,
    warn: true,
  };
}

function tokenAmount(value, token, tokens) {
  const meta = tokens[token];
  if (!meta) return { text: `${value} base units of token ${token}`, warn: true };
  const flag = meta.verified === false ? 'UNVERIFIED token ' : 'token ';
  return { text: `${formatAmount(value, meta.decimals)} ${meta.symbol} (${flag}${token})`, warn: meta.verified === false };
}

// ---------- building actions ----------

/** A typed hex entry point ("0x27f576ca" or "27f576ca") -> number. */
export function parseEntryPoint(text) {
  const t = String(text ?? '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]{1,8}$/i.test(t)) throw new Error('Entry point: 8 hex digits, like 0x27f576ca.');
  return Number.parseInt(t, 16);
}

/** Days typed in the form -> milliseconds, within the contract's limits. */
export function parseLife(text) {
  const days = Number(String(text ?? '').trim() || '7');
  if (!Number.isFinite(days) || days <= 0) throw new Error('Time to approve: a number of days, like 7.');
  const ms = BigInt(Math.round(days * 86_400_000));
  if (ms < BigInt(LIMITS.minLifeMs) || ms > BigInt(LIMITS.maxLifeMs)) throw new Error('Time to approve: from 1 minute (0.0007 days) to 30 days.');
  return ms;
}

/**
 * Builds one action -> { operations, lines, oneWay? } (lines = plain sentences). Pure: nothing is signed or
 * sent. kind: propose_send | propose_swap_owner | propose_custom | propose_revoke_allowances | approve | revoke | cancel.
 * ctx: { wallet (the multisig), me (the connected owner), info, proposal (for approve/revoke/cancel),
 * token: { symbol, decimals } (for propose_send), balance (the wallet's balance of that token, optional),
 * allowances (checkAllowances rows, for propose_revoke_allowances), tokens (for approve: as describeCall), nowMs }.
 */
export async function buildAction(kind, params, ctx) {
  const { wallet, me, info } = ctx;
  if (!ADDRESS.test(String(wallet)) || !info) throw new Error('Open a multisig wallet first.');
  if (!ADDRESS.test(String(me))) throw new Error('Connect your wallet first.');
  if (!info.owners.includes(me)) throw new Error('The connected wallet is not one of this multisig\'s 3 owners. Connect an owner\'s wallet.');
  const fns = walletContract(wallet).functions;
  const op = async (name, args) => (await fns[name](args, { onlyOperation: true })).operation;
  const now = BigInt(ctx.nowMs ?? Date.now());
  const address = (v, label) => {
    const a = String(v ?? '').trim();
    if (isAddressTypo(a)) throw new Error(`${label}: that address has a typo (its checksum does not match). Copy it again.`);
    if (!isKoinosAddress(a)) throw new Error(`${label}: paste a Koinos address.`);
    return a;
  };
  const title = (v, fallback) => {
    const t = String(v ?? '').trim() || fallback;
    if (t.length < 1 || t.length > 80 || !TEXT.test(t)) throw new Error('Title: 1 to 80 plain letters, numbers, spaces or signs.');
    return t;
  };
  const propose = async (calls, t, lines) => {
    const life = parseLife(params.days);
    const days = Number(life) / 86_400_000;
    return {
      operations: [await op('propose', { proposer: me, title: t, calls, life_ms: String(life) })],
      lines: [...lines, `Your proposal counts as your approval. Once one other owner approves it, anyone can press Run within ${days >= 1 ? `${+days.toFixed(2)} day(s)` : `${Math.round(days * 1440)} minute(s)`}; the multisig pays the Mana.`],
    };
  };
  const waiting = () => {
    const p = ctx.proposal;
    if (!p) throw new Error('Open the proposal first.');
    if (p.status !== 0) throw new Error('This proposal is no longer waiting.');
    if (p.ownersVersion !== BigInt(info.ownersVersion ?? 0n)) throw new Error('The owners changed since this was proposed, so it can not run. Propose it again.');
    return p;
  };

  switch (kind) {
    case 'propose_send': {
      const token = address(params.token, 'Token');
      const to = address(params.to, 'Send to');
      if (to === wallet) throw new Error('Send to: that is this multisig wallet itself.');
      const dec = ctx.token?.decimals;
      if (dec === undefined) throw new Error('Token: could not read it. Check the address.');
      const amount = parseAmount(params.amount, dec);
      if (amount <= 0n) throw new Error('Amount must be more than 0.');
      if (ctx.balance !== undefined && amount > ctx.balance) throw new Error(`Amount: the multisig holds only ${formatAmount(ctx.balance, dec)} ${ctx.token.symbol}.`);
      const transfer = (await tokenContract(token).functions.transfer({ from: wallet, to, value: String(amount) }, { onlyOperation: true })).operation.call_contract;
      const show = `${formatAmount(amount, dec)} ${ctx.token.symbol}`.trim();
      return propose([transfer], title(params.title, `Send ${show}`), [`Propose that the multisig sends ${show} to ${to}.`]);
    }
    case 'propose_swap_owner': {
      const oldOwner = address(params.oldOwner, 'Owner to remove');
      const newOwner = address(params.newOwner, 'New owner');
      if (!info.owners.includes(oldOwner)) throw new Error('Owner to remove: that wallet is not an owner.');
      if (info.owners.includes(newOwner)) throw new Error('New owner: that wallet is already an owner.');
      if (newOwner === wallet) throw new Error('New owner: the multisig can not own itself.');
      const call = (await op('replace_owner', { old_owner: oldOwner, new_owner: newOwner })).call_contract;
      return {
        ...(await propose([call], title(params.title, 'Swap an owner'), [`Propose to remove owner ${oldOwner} and add ${newOwner} in its place.`, 'Use this when an owner lost their key or it may be stolen.'])),
        oneWay: true,
      };
    }
    case 'propose_custom': {
      const contract = address(params.contract, 'Contract');
      if (contract === wallet) throw new Error('Contract: the multisig can only call itself to swap an owner (use that form).');
      const entry = parseEntryPoint(params.entryPoint);
      const raw = String(params.args ?? '').trim();
      let bytes;
      try {
        bytes = raw ? utils.decodeBase64url(raw.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) : new Uint8Array(0);
      } catch {
        throw new Error('Arguments: base64 bytes (from the app or developer that gave you this call).');
      }
      if (bytes.length > LIMITS.maxArgsBytes) throw new Error('Arguments: too long (at most 4096 bytes).');
      const call = { contract_id: contract, entry_point: entry, args: utils.encodeBase64url(bytes) };
      return {
        ...(await propose([call], title(params.title, 'Custom call'), [`Propose a call to contract ${contract} (entry point 0x${entry.toString(16).padStart(8, '0')}, ${bytes.length} bytes).`, 'The other owners will see it as an unknown call. Only use this when you know exactly what it does.'])),
        oneWay: true,
      };
    }
    case 'approve': {
      const p = waiting();
      if (now > p.expiresMs) throw new Error('This proposal ran out of time. Propose it again.');
      if (p.approvals.includes(me)) throw new Error('You already approved this proposal.');
      const ready = countApprovals(p, info.owners) + 1 >= LIMITS.threshold;
      // What the calls really do, read from the calls themselves: the title is only the proposer's words.
      const calls = [];
      for (const c of p.calls) calls.push(await describeCall(c, { wallet, tokens: ctx.tokens ?? {} }));
      // The hash of exactly these calls: if the node showed other calls than the stored ones, the wallet refuses.
      const hash = await callsHash(p.calls);
      return {
        operations: [await op('approve', { id: String(p.id), owner: me, calls_hash: utils.encodeBase64url(utils.toUint8Array(hash)) })],
        lines: [
          ready
            ? `Approve proposal ${p.id}. This is the second approval: it is then ready, and anyone can press Run. Your approval covers exactly the calls below.`
            : `Approve proposal ${p.id}. It can run once one more owner approves. Your approval covers exactly the calls below.`,
          ...calls.map((d, i) => `What it does${p.calls.length > 1 ? ` (${i + 1} of ${p.calls.length})` : ''}: ${d.warn ? 'WARNING: ' : ''}${d.text}`),
          `The proposer's own words (not checked): "${p.title}"`,
        ],
        warn: calls.some((d) => d.warn),
      };
    }
    case 'propose_revoke_allowances': {
      const rows = (ctx.allowances ?? []).slice(0, LIMITS.maxCalls);
      if (!rows.length) throw new Error('This wallet has no allowances to cancel.');
      const calls = [];
      for (const r of rows) {
        calls.push((await tokenContract(r.token.address).functions.approve({ owner: wallet, spender: r.spender, value: '0' }, { onlyOperation: true })).operation.call_contract);
      }
      const more = (ctx.allowances ?? []).length - rows.length;
      return propose(calls, title(params.title, 'Cancel allowances'), [
        ...rows.map((r) => `Propose cancelling the allowance of ${r.spender} on ${r.token.symbol ? safeSymbol(r.token.symbol) : 'token'} (${r.token.address}).`),
        ...(more > 0 ? [`${more} more allowance(s) need another proposal after this one.`] : []),
      ]);
    }
    case 'revoke': {
      const p = waiting();
      if (!p.approvals.includes(me)) throw new Error('You have not approved this proposal.');
      return { operations: [await op('revoke', { id: String(p.id), owner: me })], lines: [`Take back your approval of proposal ${p.id} ("${p.title}").`] };
    }
    case 'cancel': {
      const p = waiting();
      if (p.proposer !== me) throw new Error('Only the owner who proposed it can cancel it.');
      return { operations: [await op('cancel', { id: String(p.id), owner: me })], lines: [`Cancel proposal ${p.id} ("${p.title}"). It can never run after this.`] };
    }
    default:
      throw new Error(`Unknown action ${kind}`);
  }
}

export const ACTIONS = Object.freeze(['propose_send', 'propose_swap_owner', 'propose_custom', 'propose_revoke_allowances', 'approve', 'revoke', 'cancel']);

// ---------- checking what the wallet signs ----------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the new address. */
export function verifySetupTransaction(tx, { wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== wallet) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the multisig');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

/** Throws unless tx is exactly the action that was built: one call to the multisig, paid by the owner. */
export function verifyActionTransaction(tx, { me, wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, me, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1 || operations.length !== 1) refuser('it must have exactly one operation');
  const call = ops[0]?.call_contract;
  if (!call || Object.keys(ops[0]).length !== 1) refuser('the operation is not a contract call');
  if (call.contract_id !== wallet) refuser('it calls another contract');
  if (!same(ops, operations)) refuser('the operations were changed');
}

// ---------- sending ----------

/** The two set-up operations. Pure. owners: 3 addresses. */
export async function buildSetupOperations({ wallet, bytecode, name, owners }) {
  if (!ADDRESS.test(String(wallet))) throw new Error('Pick the new multisig account.');
  const n = String(name ?? '').trim();
  if (!/^[\x20-\x7e]{1,32}$/.test(n)) throw new Error('Name: 1 to 32 plain letters, numbers, spaces or signs.');
  const list = (owners ?? []).map((o) => String(o ?? '').trim());
  if (list.length !== 3) throw new Error('Owners: paste exactly 3 wallet addresses.');
  list.forEach((o, i) => {
    if (isAddressTypo(o)) throw new Error(`Owner ${i + 1}: that address has a typo (its checksum does not match). Copy it again.`);
    if (!isKoinosAddress(o)) throw new Error(`Owner ${i + 1}: paste a Koinos address.`);
    if (o === wallet) throw new Error(`Owner ${i + 1}: the multisig can not own itself. Use 3 normal wallets.`);
  });
  if (new Set(list).size !== 3) throw new Error('Owners: the 3 owners must be 3 different wallets.');
  const upload = {
    upload_contract: {
      contract_id: wallet,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(MULTISIG_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await walletContract(wallet).functions.initialize({ name: n, owners: list }, { onlyOperation: true });
  return [upload, operation];
}

/**
 * Sets up a new multisig. signer is a NEW, empty wallet account (it signs and pays the Mana; after this its
 * key can do nothing for the multisig). Refused when the account has given token allowances (checked: KOIN
 * and VHP on mainnet, tokens its history shows approves for, and extraTokens). Returns { wallet, transactionId, blockNumber, rcUsed, usage, read }.
 */
export async function setupMultisig({ provider, nodeUrl, signer, bytecode, name, owners, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const wallet = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The multisig code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const state = await readContractState(nodeUrl, wallet);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the multisig, and pick it. Nothing was sent.');
  // A used account may have given allowances that survive the set-up (audit AB-036): only a NEW account that has
  // never sent a transaction, like every other sealed template.
  await checkSetupAccount(provider, wallet, { network, tokens: extraTokens });
  // An allowance this account gave before would let its spender take the multisig's tokens with no approval.
  const allowances = await checkAccountAllowances(provider, wallet, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s): the spender could take the multisig's tokens without any owner. Create a NEW account in Kondor for the multisig. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(await buildSetupOperations({ wallet, bytecode, name, owners })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { wallet, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readMultisig({ provider, nodeUrl }, wallet);
  const want = owners.map((o) => String(o).trim());
  if (!read.isMultisig || !read.sealed || !read.proven || read.notSetUp || read.info.name !== String(name).trim() || !same(read.info.owners, want)) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the multisig does not read back as expected yet. Open it below in a minute.`);
  }
  return { wallet, ...sent, read };
}

/** Sends one built action from an owner's wallet. built = buildAction(...)'s answer. */
export async function sendAction({ provider, nodeUrl, signer, wallet, built, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !built) throw new TypeError('provider, nodeUrl, signer and built are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readMultisig({ provider, nodeUrl }, wallet);
  if (!read.isMultisig || read.notSetUp || !read.proven) throw new Error(`${read.reason ?? 'This is not a multisig wallet.'} Nothing was sent.`);
  const me = signer.getAddress();
  if (!read.info.owners.includes(me)) throw new Error('The signing wallet is not an owner of this multisig. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(built.operations));
  const verify = (tx, extra) => verifyActionTransaction(tx, { me, wallet, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: me } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  return sent;
}

/** A one-time key for running a proposal: made in memory, holds nothing, forgotten after the run. */
function throwawaySigner() {
  const key = new Uint8Array(32);
  globalThis.crypto.getRandomValues(key);
  return new Signer({ privateKey: utils.toHexString(key) });
}

/** Throws unless tx is exactly a run of proposal id: one execute call, paid by the multisig, signed by no owner. */
export function verifyRunTransaction(tx, { wallet, id, owners }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  if (tx.header.payee) refuser('a run must not name a payee');
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) refuser('a run has exactly one operation');
  const call = ops[0]?.call_contract;
  if (!call || Object.keys(ops[0]).length !== 1 || call.contract_id !== wallet || call.entry_point !== ENTRY.execute) refuser('the operation is not this multisig\'s execute');
  if (BigInt(tx.header.rc_limit ?? 0) > RUN_RC_LIMIT) refuser('its Mana limit is over what the multisig pays for a run');
  const signers = expect.signers ?? [];
  if (signers.some((s) => owners.includes(s) || s === wallet)) refuser('an owner (or the multisig\'s own key) signed it');
  if (expect.idArgs && call.args !== expect.idArgs) refuser('it runs another proposal');
}

/**
 * Runs a proposal that 2 owners approved (anyone may press Run). The multisig pays the Mana; the only signature
 * is a throwaway key made here, so no owner signs the transaction the calls run in (audit AB-032). Checks the
 * receipt and that expected token sends really happened. Returns { transactionId, blockNumber, rcUsed, receipt }.
 */
export async function runProposal({ provider, nodeUrl, wallet, id, network, tokens = {}, waitMs = 90_000, onStep = () => {}, makeSigner = throwawaySigner }) {
  if (!provider || !nodeUrl) throw new TypeError('provider and nodeUrl are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readMultisig({ provider, nodeUrl }, wallet);
  if (!read.isMultisig || read.notSetUp || !read.proven) throw new Error(`${read.reason ?? 'This is not a multisig wallet.'} Nothing was sent.`);
  const p = await readProposal(provider, wallet, id);
  const st = proposalState(p, read.info, Number(BigInt((await provider.getHeadInfo()).head_block_time)));
  if (st.state !== 'ready') throw new Error(`${st.text} Nothing was sent.`);
  const mana = BigInt((await getMana(provider, wallet)).available ?? 0n);
  const rcLimit = mana < RUN_RC_LIMIT ? mana : RUN_RC_LIMIT;
  if (rcLimit < 10_000_000n) throw new Error('The multisig has almost no Mana to pay for the run: send it a little KOIN (its Mana refills by itself), then press Run again. Nothing was sent.');
  const signer = makeSigner();
  signer.provider = provider;
  const { operation } = await walletContract(wallet).functions.execute({ id: String(id) }, { onlyOperation: true });
  const tx = new Transaction({ signer, provider, options: { chainId, payer: wallet, rcLimit: String(rcLimit) } });
  await tx.pushOperation(operation);
  await tx.prepare();
  const idArgs = operation.call_contract.args;
  verifyRunTransaction(tx.transaction, { wallet, id, owners: read.info.owners }, { chainId, network, idArgs, signers: [signer.getAddress()] });
  const expectTokens = [...new Set(p.calls.filter((c) => c.entry_point === TRANSFER_ENTRY).map((c) => c.contract_id))];
  const before = new Map();
  for (const tk of expectTokens) before.set(tk, await readBalance(provider, tk, wallet).catch(() => null));
  onStep('send');
  const receipt = await tx.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The multisig refused to run it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await tx.wait('byBlock', waitMs);
  await assertNotRevertedInBlock(provider, tx.transaction.id, blockNumber);
  onStep('confirm');
  const stuck = [];
  for (const tk of missingTransfers(expectTokens, receipt)) {
    const after = await readBalance(provider, tk, wallet).catch(() => null);
    if (before.get(tk) !== null && after !== null && after === before.get(tk)) stuck.push(tk);
  }
  if (stuck.length) {
    throw new Error(`The proposal ran and is marked done, but the wallet's balance of ${stuck.join(', ')} did not change: that token answered "no" instead of sending. Nothing of it moved. You can propose the send again.`);
  }
  void tokens;
  return { transactionId: tx.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? 0), receipt };
}

/** Token contracts that were expected to send but emitted no transfer event in the receipt. */
export function missingTransfers(expect = [], receipt) {
  if (!expect?.length || !receipt) return [];
  const events = receipt.events ?? [];
  const left = [...expect];
  for (const e of events) {
    if (!/(^|\.)transfer(_event)?$/.test(String(e?.name ?? ''))) continue;
    const i = left.indexOf(e.source);
    if (i >= 0) left.splice(i, 1);
  }
  return [...new Set(left)];
}

export { ENTRY, MULTISIG_ABI };
