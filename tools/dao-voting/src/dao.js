// Koinos Tools DAO voting: read a DAO and its proposals, put them in plain words, and build, check and send
// set up, propose, vote and withdraw, signed in the person's own wallet (Kondor). This file never sees a
// private key. Works in the browser and in Node.js.
//
// One contract per DAO, with fixed rules set when it is put on the chain. Voters lock tokens on a proposal:
// the vote counts the tokens locked, so nobody can vote twice by moving tokens. Locked tokens come back with
// withdraw (before the end the vote goes too; after the end it stays counted).
//
// Sending reuses the escrow's checked pipeline: right network, a free dry run, what the wallet signed is
// compared with what was built, then sent.

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, NETWORKS, TOKEN_APPROVE_ABI, UNVERIFIED_RISK, chainNow, checkNetwork, describeError, formatAmount,
  parseAmount, readTokenMeta, sha256Hex, signAndSend, timeLeft, unverifiedTokens,
} from '../../escrow/src/escrow.js';
import { DAO_VOTING_ABI, ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-dao-voting/1';
// SHA-256 of every DAO voting build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  'fbeb0ea390e5845efbdf1e83ecb8661d486010629f532227744ad0f114477762': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);

export const CHOICES = Object.freeze({ 1: 'yes', 2: 'no', 3: 'abstain' });
export const RESULTS = Object.freeze({ 0: 'not started', 1: 'voting', 2: 'passed', 3: 'rejected', 4: 'turnout too low' });
const HOUR_MS = 3600 * 1000;
const plain = (s, max = 200) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

const daoContract = (address, provider) => new Contract({ id: address, abi: DAO_VOTING_ABI, provider });

// ---------- reading ----------

export function normalizeSettings(s = {}) {
  return {
    name: s.name ?? '',
    token: s.token ?? '',
    proposalThreshold: BigInt(s.proposal_threshold ?? 0),
    quorum: BigInt(s.quorum ?? 0),
    minDays: Number(s.min_days ?? 0),
    maxDays: Number(s.max_days ?? 0),
    passBps: Number(s.pass_bps ?? 0),
    template: s.template ?? '',
    proposalCount: BigInt(s.proposal_count ?? 0),
  };
}

export function normalizeProposal(p = {}) {
  return {
    id: BigInt(p.id ?? 0),
    proposer: p.proposer ?? '',
    title: p.title ?? '',
    link: p.link ?? '',
    start: Number(p.start ?? 0),
    end: Number(p.end ?? 0),
    yes: BigInt(p.yes ?? 0),
    no: BigInt(p.no ?? 0),
    abstain: BigInt(p.abstain ?? 0),
    voters: Number(p.voters ?? 0),
    result: RESULTS[p.result ?? 0] ?? 'unknown',
    createdAt: Number(p.created_at ?? 0),
  };
}

/** Checks the address is a Koinos Tools DAO nobody can change, set up, and reads its rules. */
export async function readDao({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a DAO voting build published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This DAO was not put on the chain the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await daoContract(address, provider).functions.get_settings({});
  const settings = normalizeSettings(result);
  if (!settings.token) return { ok: false, codeSha256: state.codeSha256, template, reason: 'This DAO was never set up.' };
  return { ok: true, codeSha256: state.codeSha256, template, settings };
}

export async function readProposal({ provider, address, id }) {
  const { result } = await daoContract(address, provider).functions.get_proposal({ id: String(id) });
  return normalizeProposal(result);
}

export async function listProposals({ provider, address, start = 0n, limit = 50, descending = true }) {
  const { result } = await daoContract(address, provider).functions.get_proposals({ start: String(start), limit, descending });
  return (result?.proposals ?? []).map(normalizeProposal);
}

export async function readBallot({ provider, address, id, voter }) {
  const { result } = await daoContract(address, provider).functions.get_ballot({ proposal: String(id), voter });
  return { choice: CHOICES[result?.choice ?? 0] ?? 'none', locked: BigInt(result?.locked ?? 0), weight: BigInt(result?.weight ?? 0) };
}

// ---------- plain words ----------

const pct = (part, whole) => (whole === 0n ? '0%' : `${(Number((part * 10000n) / whole) / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const utc = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

export function describeSettings(s, meta) {
  const amount = (v) => (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`);
  return [
    `${plain(s.name, 40)}: votes count ${meta ? plain(meta.symbol, 12) : s.token} tokens, locked while voting.`,
    s.proposalThreshold > 0n ? `To start a vote you need to hold at least ${amount(s.proposalThreshold)}.` : 'Any holder can start a vote.',
    `A vote lasts ${s.minDays === s.maxDays ? `${s.minDays}` : `${s.minDays} to ${s.maxDays}`} days. It counts only if at least ${amount(s.quorum)} vote (yes, no and abstain together).`,
    s.passBps >= 10000 ? 'It passes only if some vote yes and nobody votes no.' : `It passes when yes is more than ${s.passBps / 100}% of yes + no.`,
    'Nobody can change these rules, and nobody can move the locked tokens except back to their owners.',
  ];
}

/** A proposal in plain words. now: chain time in ms. Returns { status, lines }. */
export function describeProposal(p, settings, meta, now = Date.now()) {
  const amount = (v) => (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`);
  const total = p.yes + p.no + p.abstain;
  const decided = p.yes + p.no;
  const lines = [
    `Proposal ${p.id}: "${plain(p.title, 100)}", by ${p.proposer}.`,
    `Yes ${amount(p.yes)} (${pct(p.yes, decided)} of yes + no), no ${amount(p.no)}, abstain ${amount(p.abstain)}; ${p.voters} voter${p.voters === 1 ? '' : 's'}.`,
    `Turnout ${amount(total)} of the ${amount(settings.quorum)} needed.`,
  ];
  if (p.link) lines.push(`More: ${plain(p.link)}`);
  let status;
  if (now < p.start) status = `Voting starts in ${timeLeft(p.start - now)} (${utc(p.start)}).`;
  else if (now < p.end) status = `Voting is open for ${timeLeft(p.end - now)} more (until ${utc(p.end)}).`;
  else status = { passed: 'Passed.', rejected: 'Rejected.', 'turnout too low': 'Did not count: not enough tokens voted.' }[p.result] ?? 'Ended.';
  return { status, lines };
}

// ---------- forms ----------

/** "50" -> 5000. Passing share in percent, 50 to 100, at most 2 decimals. */
export function percentToBps(text) {
  const s = String(text ?? '').trim().replace(/%$/, '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) throw new Error('type a percent like 50 or 66.67');
  const [w, f = ''] = s.split('.');
  const bps = Number(w) * 100 + Number(f.padEnd(2, '0'));
  if (bps < 5000 || bps > 10000) throw new Error('50 to 100');
  return bps;
}

/** The set-up form -> { args, problems }. meta: the DAO token's info. */
export function readSetupForm(form, meta) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const token = String(form.token ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(token)) problems.push('Token: paste the token contract address.');
  else if (!meta) problems.push('Token: that address could not be read as a token on this network.');
  let threshold = 0n;
  let quorum = 0n;
  if (meta) {
    const t = String(form.threshold ?? '').trim();
    if (t && t !== '0') {
      try { threshold = parseAmount(t, meta.decimals); } catch (e) { problems.push(`To start a vote: ${e.message}.`); }
    }
    try { quorum = parseAmount(form.quorum, meta.decimals); } catch (e) { problems.push(`Minimum turnout: ${e.message}.`); }
  }
  const minDays = Number(String(form.minDays ?? '').trim());
  const maxDays = Number(String(form.maxDays ?? '').trim());
  if (!(Number.isInteger(minDays) && Number.isInteger(maxDays) && minDays >= 1 && minDays <= maxDays && maxDays <= 90)) {
    problems.push('Voting days: whole numbers, shortest at least 1, longest at most 90.');
  }
  let passBps = 5000;
  try { passBps = percentToBps(form.passPercent ?? '50'); } catch (e) { problems.push(`Passes when yes is more than: ${e.message}.`); }
  return {
    args: {
      name, token, proposal_threshold: threshold.toString(), quorum: quorum.toString(),
      min_days: Number.isInteger(minDays) ? minDays : 0, max_days: Number.isInteger(maxDays) ? maxDays : 0, pass_bps: passBps,
    },
    problems,
  };
}

/** The propose form -> { args, problems }. */
export function readProposeForm(form, settings) {
  const problems = [];
  const title = String(form.title ?? '').trim();
  const link = String(form.link ?? '').trim();
  if (!/^[\x20-\x7e]{1,100}$/.test(title)) problems.push('Title: 1 to 100 plain characters (no emoji or accents).');
  if (link && (!/^https:\/\/[\x21-\x7e]{1,192}$/.test(link))) problems.push('Link: empty, or a web address starting with https:// (at most 200 characters, no spaces).');
  const days = Number(String(form.days ?? '').trim());
  if (!(Number.isInteger(days) && days >= settings.minDays && days <= settings.maxDays)) problems.push(`Voting days: ${settings.minDays} to ${settings.maxDays} in this DAO.`);
  const delay = Number(String(form.startDelayHours ?? '0').trim() || '0');
  if (!(Number.isInteger(delay) && delay >= 0 && delay <= 168)) problems.push('Starts in: 0 to 168 hours.');
  return { args: { proposer: String(form.proposer ?? ''), title, link, start_delay_hours: Number.isInteger(delay) ? delay : 0, days: Number.isInteger(days) ? days : 0 }, problems };
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));

/** The deploy: upload with every "authorizes" switch on, then initialize, in one transaction. */
export async function buildDeployOperations(dao, bytecode, args) {
  const upload = {
    upload_contract: {
      contract_id: dao,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(DAO_VOTING_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await daoContract(dao).functions.initialize(args, { onlyOperation: true });
  return clone([upload, operation]);
}

export async function buildProposeOperations(dao, args) {
  return clone([(await daoContract(dao).functions.propose(args, { onlyOperation: true })).operation]);
}

/** [approve?, vote]. add: base units to lock now (0 = only change the choice). */
export async function buildVoteOperations(dao, { id, voter, choice, add, token, approve }) {
  const ops = [];
  if (approve && BigInt(add) > 0n) {
    ops.push((await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: voter, spender: dao, value: String(add) }, { onlyOperation: true })).operation);
  }
  ops.push((await daoContract(dao).functions.vote({ proposal: String(id), voter, choice, add: String(add) }, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildWithdrawOperations(dao, { id, voter }) {
  return clone([(await daoContract(dao).functions.withdraw({ proposal: String(id), voter }, { onlyOperation: true })).operation]);
}

// ---------- sending ----------

export const ACTIONS = Object.freeze({ propose: 'Start a vote', vote: 'Vote', withdraw: 'Take tokens back' });

/**
 * Checks and sends one action on a DAO. action: 'propose' { form } | 'vote' { id, choice: 'yes'|'no'|'abstain', amount }
 * | 'withdraw' { id }. verified / allowUnverified: as in the escrow (the DAO token runs its own code in your
 * transaction; on mainnet a token off the verified list needs the person's ticked risk box).
 * expect: the DAO token and proposal title the person was shown; refused if they differ.
 */
/**
 * The checks before the wallet opens, with nothing read from the network (so they are easy to test).
 * settings: the DAO's rules as read now; proposal / ballot: as read now (vote and withdraw); now: chain time (ms);
 * add: base units to lock. Throws in plain words, or returns the choice number for a vote.
 */
export function checkDaoAction({ action, network, verified = [], allowUnverified = false, settings, proposal, ballot, now, choice, add = 0n, expect = null }) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  // for callers that pass the DAO they showed separately from the one they send to (the page sends to the same one)
  if (expect?.dao && expect.dao !== settings.address) throw new Error('This DAO is not the one you were shown. Open it again. Nothing was sent.');
  if (expect?.token && expect.token !== settings.token) throw new Error('This DAO is not the one you were shown. Open it again. Nothing was sent.');
  const risky = unverifiedTokens([settings.token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  if (action === 'propose') return 0;
  if (!proposal || proposal.id === 0n) throw new Error('No proposal with that number. Nothing was sent.');
  if (expect?.title !== undefined && expect.title !== proposal.title) throw new Error('This proposal is not the one you were shown. Read it again. Nothing was sent.');
  if (action === 'withdraw') {
    if (!ballot || ballot.locked === 0n) throw new Error('You have no tokens locked on this proposal. Nothing was sent.');
    return 0;
  }
  if (now < proposal.start) throw new Error('Voting on this proposal has not started yet. Nothing was sent.');
  if (now >= proposal.end) throw new Error('Voting on this proposal has ended. Nothing was sent.');
  const c = Number(Object.keys(CHOICES).find((k) => CHOICES[k] === choice));
  if (!c) throw new Error('Pick yes, no or abstain. Nothing was sent.');
  if (expect?.add !== undefined && BigInt(expect.add) !== add) throw new Error('The amount to lock is not the one you were shown. Nothing was sent.');
  if (add === 0n && (!ballot || ballot.locked === 0n)) throw new Error('Type how many tokens to lock: your vote counts the tokens you lock. Nothing was sent.');
  return c;
}

/**
 * Checks and sends one action on a DAO. action: 'propose' { form } | 'vote' { id, choice: 'yes'|'no'|'abstain', amount }
 * | 'withdraw' { id }. verified / allowUnverified: as in the escrow (the DAO token runs its own code in your
 * transaction; on mainnet a token off the verified list needs the person's ticked risk box).
 * expect: the DAO token and proposal title the person was shown; refused if they differ.
 */
export async function sendDaoAction({ provider, nodeUrl, signer, dao, network, action, form = {}, id, choice, amount = '0', expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const d = await readDao({ nodeUrl, provider, address: dao });
  if (!d.ok) throw new Error(`${d.reason} Nothing was sent.`);
  const settings = { ...d.settings, address: dao };
  const me = signer.getAddress();
  const now = await chainNow(provider);
  const base = { action, network, verified, allowUnverified, settings, now, expect };
  let operations;
  if (action === 'propose') {
    checkDaoAction(base);
    const { args, problems } = readProposeForm({ ...form, proposer: me }, settings);
    if (problems.length) throw new Error(problems.join(' '));
    // the threshold is checked by the contract; the free dry run shows its message before the wallet opens
    operations = await buildProposeOperations(dao, args);
  } else {
    const proposal = await readProposal({ provider, address: dao, id });
    const ballot = await readBallot({ provider, address: dao, id, voter: me });
    if (action === 'withdraw') {
      checkDaoAction({ ...base, proposal, ballot });
      operations = await buildWithdrawOperations(dao, { id, voter: me });
    } else {
      const meta = await readTokenMeta(nodeUrl, provider, settings.token);
      const text = String(amount ?? '').trim();
      const add = text === '' || text === '0' ? 0n : parseAmount(text, meta.decimals);
      const c = checkDaoAction({ ...base, proposal, ballot, choice, add });
      operations = await buildVoteOperations(dao, { id, voter: me, choice: c, add, token: settings.token, approve: meta.approve });
      // tokens going in must not be movable by an allowance the DAO's address gave before it was sealed
      if (add > 0n) await assertNoAllowances(provider, dao, [settings.token], { network });
    }
  }
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  let proposal = null;
  if (action === 'propose') {
    const newest = await listProposals({ provider, address: dao, limit: 5 });
    proposal = newest.find((p) => p.proposer === me && p.title === String(form.title ?? '').trim()) ?? null;
  } else {
    proposal = await readProposal({ provider, address: dao, id });
  }
  return { ...sent, proposal };
}

/**
 * Puts a new DAO on the chain from a NEW, empty account (its address becomes the DAO's), with its rules,
 * in one transaction. Returns { dao, transactionId, blockNumber, rcUsed, settings }.
 */
export async function deployDao({ provider, nodeUrl, signer, bytecode, network, form, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The DAO code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const dao = signer.getAddress();
  const state = await readContractState(nodeUrl, dao);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the DAO. Nothing was sent.');
  const token = String(form?.token ?? '').trim();
  const meta = ADDRESS.test(token) ? await readTokenMeta(nodeUrl, provider, token).catch(() => undefined) : undefined;
  const { args, problems } = readSetupForm(form ?? {}, meta);
  if (token === dao) problems.push('The token must be another contract, not the new DAO account.');
  if (problems.length) throw new Error(problems.join(' '));
  const risky = unverifiedTokens([token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  await checkSetupAccount(provider, dao, { network, tokens: [token] });
  const operations = await buildDeployOperations(dao, bytecode, args);
  const sent = await signAndSend({ provider, signer, chainId, network, payer: dao, operations, waitMs, onStep });
  onStep('confirm');
  const d = await readDao({ nodeUrl, provider, address: dao });
  if (!d.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the DAO does not read back as expected yet: ${d.reason}`);
  return { dao, ...sent, settings: d.settings };
}

export { ADDRESS, DAO_VOTING_ABI, ENTRY, MAINNET_CHAIN_ID, NETWORKS, UNVERIFIED_RISK, describeError, formatAmount, parseAmount, readTokenMeta, sha256Hex, unverifiedTokens };
