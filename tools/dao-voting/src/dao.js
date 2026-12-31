// Koinos Tools DAO voting: read DAOs and their proposals, put them in plain words, and build, check and send
// make a DAO, propose, vote and withdraw, signed in the person's own wallet (Kondor). This file never sees a
// private key. Works in the browser and in Node.js.
//
// ONE shared contract holds every DAO (Carl, 2026-12-08): it is uploaded once (deployDaoContract), then anyone
// makes a DAO in it with one cheap call (createDao). Each DAO has a number and fixed rules. Voters lock tokens on a proposal:
// the vote counts the tokens locked, so nobody can vote twice by moving tokens. Locked tokens come back with
// withdraw (before the end the vote goes too; after the end it stays counted).
//
// Sending reuses the escrow's checked pipeline: right network, a free dry run, what the wallet signed is
// compared with what was built, then sent.

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, checkSetupAccount } from '../../allowances/src/sealed.js';
import { checkSetupProof } from '../../token-lock/src/lock.js';
import { sendSetup } from '../../token-lock/src/setup-send.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, NETWORKS, TOKEN_APPROVE_ABI, UNVERIFIED_RISK, chainNow, checkNetwork, formatAmount,
  parseAmount, readTokenMeta, sha256Hex, timeLeft, unverifiedTokens,
} from '../../escrow/src/escrow.js';
import { describeError, signAndSend } from '../../kit/src/landed.js';
import { DAO_VOTING_ABI, ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-dao-voting/3';
// SHA-256 of every DAO voting build this repo published -> template name (the newest = contract/wasm.sha256).
// The one-contract-per-DAO build /1 never went to mainnet and was replaced by this shared one.
export const TEMPLATE_CODE = Object.freeze({
  // Audit 2026-12-10 (AB-125): initialize in the upload transaction refuses an address holding data, and records a
  // set-up proof the pages check. Never deployed, so the name stays and the old build (0f575740…) is dropped.
  // /2 (d8555817…) never went to mainnet and is dropped: a vote bought in its last block could change the result and
  // be sold right after. /3: a late change of result adds an hour (at most 72), no withdrawing in the last hour, and
  // votes stay locked 24 hours after the end.
  '4e07820dc4932e05d16e3e8d0bb2cb9c108806f52d82d41085fcaa13f3442ec5': TEMPLATE,
});
export const LATE_MS = 3600 * 1000;
export const HOLD_MS = 24 * 3600 * 1000;
export const MAX_EXTEND_MS = 72 * 3600 * 1000;
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
// The shared DAO contract on each network (Carl uploads it once on mainnet with Kondor).
export const DEPLOYMENTS = Object.freeze({ mainnet: null });

export const CHOICES = Object.freeze({ 1: 'yes', 2: 'no', 3: 'abstain' });
export const RESULTS = Object.freeze({ 0: 'not started', 1: 'voting', 2: 'passed', 3: 'rejected', 4: 'turnout too low' });
const HOUR_MS = 3600 * 1000;
// a " in a name or title could close the quotes around it and pose as another proposer or tally (audit AB-005)
const plain = (s, max = 200) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').replaceAll('"', "'").slice(0, max);
// Free text (a DAO name or a vote title) never shows a whole wallet address: a title like 'Fund", by 1Trusted...'
// could otherwise pose as another proposer (audit AB-005). An address in it is shortened to 1abc…wxyz.
const freeText = (s, max) => plain(s, max).replace(/\b1[1-9A-HJ-NP-Za-km-z]{25,34}\b/g, (a) => `${a.slice(0, 4)}…${a.slice(-4)}`);

const daoContract = (address, provider) => new Contract({ id: address, abi: DAO_VOTING_ABI, provider });

// ---------- reading ----------

export function normalizeSettings(s = {}) {
  return {
    id: BigInt(s.id ?? 0),
    name: s.name ?? '',
    token: s.token ?? '',
    proposalThreshold: BigInt(s.proposal_threshold ?? 0),
    quorum: BigInt(s.quorum ?? 0),
    minDays: Number(s.min_days ?? 0),
    maxDays: Number(s.max_days ?? 0),
    passBps: Number(s.pass_bps ?? 0),
    proposalCount: BigInt(s.proposal_count ?? 0),
    creator: s.creator ?? '',
    createdAt: Number(s.created_at ?? 0),
  };
}

export function normalizeProposal(p = {}) {
  return {
    id: BigInt(p.id ?? 0),
    dao: BigInt(p.dao ?? 0),
    proposer: p.proposer ?? '',
    title: p.title ?? '',
    link: p.link ?? '',
    start: Number(p.start ?? 0),
    end: Number(p.end ?? 0),
    firstEnd: Number(p.first_end ?? p.end ?? 0),
    yes: BigInt(p.yes ?? 0),
    no: BigInt(p.no ?? 0),
    abstain: BigInt(p.abstain ?? 0),
    voters: Number(p.voters ?? 0),
    result: RESULTS[p.result ?? 0] ?? 'unknown',
    createdAt: Number(p.created_at ?? 0),
  };
}

/** Checks the address holds the Koinos Tools shared DAO contract nobody can change. Returns { ok, reason?, template, daoCount }. */
export async function readDaoContract({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a DAO voting build published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This DAO contract was not put on the chain the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await daoContract(address, provider).functions.get_info({});
  // AB-125: its set-up transaction uploaded this code and called initialize, which refuses an address that held
  // data, so a copy can't start with records planted by other code
  const proof = await checkSetupProof(provider, address, { setupTransaction: result?.setup_transaction ?? '', setupHeight: Number(result?.setup_height ?? 0) }, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  if (!proof.ok) return { ok: false, codeSha256: state.codeSha256, template, reason: `This DAO contract can't prove it started empty: ${proof.reason} Don't use it.` };
  return { ok: true, codeSha256: state.codeSha256, template, daoCount: BigInt(result?.dao_count ?? 0) };
}

/** Checks the shared contract, then reads DAO number `dao` and its rules. */
export async function readDao({ nodeUrl, provider, address, dao }) {
  const c = await readDaoContract({ nodeUrl, provider, address });
  if (!c.ok) return c;
  const n = BigInt(dao ?? 0);
  if (n < 1n || n > c.daoCount) return { ...c, ok: false, reason: `There is no DAO number ${n} in this contract.` };
  const { result } = await daoContract(address, provider).functions.get_dao({ dao: String(n) });
  const settings = normalizeSettings(result);
  if (settings.id !== n || !settings.token) return { ...c, ok: false, reason: `There is no DAO number ${n} in this contract.` };
  return { ...c, settings };
}

export async function listDaos({ provider, address, start = 0n, limit = 50, descending = true }) {
  const { result } = await daoContract(address, provider).functions.get_daos({ start: String(start), limit, descending });
  return (result?.daos ?? []).map(normalizeSettings);
}

export async function readProposal({ provider, address, dao, id }) {
  const { result } = await daoContract(address, provider).functions.get_proposal({ dao: String(dao), id: String(id) });
  return normalizeProposal(result);
}

export async function listProposals({ provider, address, dao, start = 0n, limit = 50, descending = true }) {
  const { result } = await daoContract(address, provider).functions.get_proposals({ dao: String(dao), start: String(start), limit, descending });
  return (result?.proposals ?? []).map(normalizeProposal);
}

export async function readBallot({ provider, address, dao, id, voter }) {
  const { result } = await daoContract(address, provider).functions.get_ballot({ dao: String(dao), proposal: String(id), voter });
  return { choice: CHOICES[result?.choice ?? 0] ?? 'none', locked: BigInt(result?.locked ?? 0), weight: BigInt(result?.weight ?? 0) };
}

// ---------- plain words ----------

const pct = (part, whole) => (whole === 0n ? '0%' : `${(Number((part * 10000n) / whole) / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const utc = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

export function describeSettings(s, meta) {
  const amount = (v) => (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`);
  return [
    `DAO ${s.id} "${freeText(s.name, 40)}": votes count ${meta ? plain(meta.symbol, 12) : s.token} tokens, locked while voting.`,
    s.proposalThreshold > 0n ? `To start a vote you need to hold at least ${amount(s.proposalThreshold)}.` : 'Any holder can start a vote.',
    `A vote lasts ${s.minDays === s.maxDays ? `${s.minDays}` : `${s.minDays} to ${s.maxDays}`} days. It counts only if at least ${amount(s.quorum)} vote (yes, no and abstain together).`,
    s.passBps >= 10000 ? 'It passes only if some vote yes and nobody votes no.' : `It passes when yes is more than ${s.passBps / 100}% of yes + no.`,
    'A vote in the last hour that changes the result makes voting an hour longer (at most 72 hours), so the other side can answer. In the last hour before that 72-hour limit, a vote can still stop it from passing, but not make it pass: ask again if that happens. Locked tokens stay locked in the last hour and for 24 hours after the end.',
    // audit AB-002: the contract can't stop a token whose own code lets its owner move or freeze balances
    'Nobody can change these rules, and nobody can move the locked tokens except back to their owners, unless the token\'s own code lets its owner move or freeze balances.',
  ];
}

/** A proposal in plain words. now: chain time in ms. Returns { status, lines }. */
export function describeProposal(p, settings, meta, now = Date.now()) {
  const amount = (v) => (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`);
  const total = p.yes + p.no + p.abstain;
  const decided = p.yes + p.no;
  const lines = [
    `Proposal ${p.id}: "${freeText(p.title, 100)}", by ${p.proposer}.`,
    `Yes ${amount(p.yes)} (${pct(p.yes, decided)} of yes + no), no ${amount(p.no)}, abstain ${amount(p.abstain)}; ${p.voters} voter${p.voters === 1 ? '' : 's'}.`,
    `Turnout ${amount(total)} of the ${amount(settings.quorum)} needed.`,
  ];
  if (p.link) lines.push(`More: ${plain(p.link)}`);
  let status;
  if (now < p.start) status = `Voting starts in ${timeLeft(p.start - now)} (${utc(p.start)}).`;
  else if (now < p.end) {
    status = `Voting is open for ${timeLeft(p.end - now)} more (until ${utc(p.end)}).`;
    if (p.firstEnd && p.end > p.firstEnd) status += ' Voting got longer: a late vote changed the result, so the other side gets an hour to answer.';
  }
  else {
    status = { passed: 'Passed.', rejected: 'Rejected.', 'turnout too low': 'Did not count: not enough tokens voted.' }[p.result] ?? 'Ended.';
    if (now < p.end + HOLD_MS) status += ` Locked tokens come back from ${utc(p.end + HOLD_MS)}.`;
  }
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
  return { args: { dao: String(settings.id ?? 0), proposer: String(form.proposer ?? ''), title, link, start_delay_hours: Number.isInteger(delay) ? delay : 0, days: Number.isInteger(days) ? days : 0 }, problems };
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * The one-time upload of the shared contract, with every "authorizes" switch on (the contract refuses its own key),
 * then initialize in the same transaction (AB-125: it refuses an address holding data and records the set-up proof).
 */
export function buildDeployOperations(contract, bytecode) {
  return clone([{
    upload_contract: {
      contract_id: contract,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(DAO_VOTING_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }, { call_contract: { contract_id: contract, entry_point: ENTRY.initialize, args: '' } }]);
}

/** [create_dao]. args: readSetupForm's args plus creator. */
export async function buildCreateOperations(contract, args) {
  return clone([(await daoContract(contract).functions.create_dao(args, { onlyOperation: true })).operation]);
}

export async function buildProposeOperations(contract, args) {
  return clone([(await daoContract(contract).functions.propose(args, { onlyOperation: true })).operation]);
}

/** [approve?, vote]. add: base units to lock now (0 = only change the choice). */
export async function buildVoteOperations(contract, { dao, id, voter, choice, add, token, approve }) {
  const ops = [];
  if (approve && BigInt(add) > 0n) {
    ops.push((await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: voter, spender: contract, value: String(add) }, { onlyOperation: true })).operation);
  }
  ops.push((await daoContract(contract).functions.vote({ dao: String(dao), proposal: String(id), voter, choice, add: String(add) }, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildWithdrawOperations(contract, { dao, id, voter }) {
  return clone([(await daoContract(contract).functions.withdraw({ dao: String(dao), proposal: String(id), voter }, { onlyOperation: true })).operation]);
}

// ---------- sending ----------

export const ACTIONS = Object.freeze({ propose: 'Start a vote', vote: 'Vote', withdraw: 'Take tokens back' });

/**
 * The checks before the wallet opens, with nothing read from the network (so they are easy to test).
 * settings: the DAO's rules as read now; proposal / ballot: as read now (vote and withdraw); now: chain time (ms);
 * add: base units to lock. Throws in plain words, or returns the choice number for a vote.
 */
export function checkDaoAction({ action, network, verified = [], allowUnverified = false, settings, proposal, ballot, now, choice, add = 0n, expect = null }) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  // for callers that pass the DAO they showed separately from the one they send to (the page sends to the same one)
  if (expect?.dao !== undefined && BigInt(expect.dao) !== settings.id) throw new Error('This DAO is not the one you were shown. Open it again. Nothing was sent.');
  if (expect?.token && expect.token !== settings.token) throw new Error('This DAO is not the one you were shown. Open it again. Nothing was sent.');
  const risky = unverifiedTokens([settings.token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  if (action === 'propose') return 0;
  if (!proposal || proposal.id === 0n) throw new Error('No proposal with that number. Nothing was sent.');
  if (expect?.title !== undefined && expect.title !== proposal.title) throw new Error('This proposal is not the one you were shown. Read it again. Nothing was sent.');
  if (action === 'withdraw') {
    if (!ballot || ballot.locked === 0n) throw new Error('You have no tokens locked on this proposal. Nothing was sent.');
    if (now < proposal.end && now + LATE_MS >= proposal.end) throw new Error('In the last hour of a vote, locked tokens stay until it ends. Nothing was sent.');
    if (now >= proposal.end && now < proposal.end + HOLD_MS) throw new Error(`Votes stay locked for 24 hours after voting ends: you can take your tokens back from ${utc(proposal.end + HOLD_MS)}. Nothing was sent.`);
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
 * Checks and sends one action on DAO number `dao` in the shared contract `contract`. action: 'propose' { form } |
 * 'vote' { id, choice: 'yes'|'no'|'abstain', amount } | 'withdraw' { id }. verified / allowUnverified: as in the
 * escrow (the DAO token runs its own code in your transaction; on mainnet a token off the verified list needs the
 * person's ticked risk box). expect: the DAO number, token and proposal title the person was shown; refused if they differ.
 */
export async function sendDaoAction({ provider, nodeUrl, signer, contract, dao, network, action, form = {}, id, choice, amount = '0', expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const d = await readDao({ nodeUrl, provider, address: contract, dao });
  if (!d.ok) throw new Error(`${d.reason} Nothing was sent.`);
  const settings = d.settings;
  const n = settings.id;
  const me = signer.getAddress();
  const now = await chainNow(provider);
  const base = { action, network, verified, allowUnverified, settings, now, expect };
  let operations;
  if (action === 'propose') {
    checkDaoAction(base);
    const { args, problems } = readProposeForm({ ...form, proposer: me }, settings);
    if (problems.length) throw new Error(problems.join(' '));
    // the threshold is checked by the contract; the free dry run shows its message before the wallet opens
    operations = await buildProposeOperations(contract, args);
  } else {
    const proposal = await readProposal({ provider, address: contract, dao: n, id });
    const ballot = await readBallot({ provider, address: contract, dao: n, id, voter: me });
    if (action === 'withdraw') {
      checkDaoAction({ ...base, proposal, ballot });
      operations = await buildWithdrawOperations(contract, { dao: n, id, voter: me });
    } else {
      const meta = await readTokenMeta(nodeUrl, provider, settings.token);
      const text = String(amount ?? '').trim();
      const add = text === '' || text === '0' ? 0n : parseAmount(text, meta.decimals);
      const c = checkDaoAction({ ...base, proposal, ballot, choice, add });
      operations = await buildVoteOperations(contract, { dao: n, id, voter: me, choice: c, add, token: settings.token, approve: meta.approve });
      // tokens going in must not be movable by an allowance the contract's address gave before it was sealed
      if (add > 0n) await assertNoAllowances(provider, contract, [settings.token], { network });
    }
  }
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  let proposal = null;
  if (action === 'propose') {
    const newest = await listProposals({ provider, address: contract, dao: n, limit: 5 });
    proposal = newest.find((p) => p.proposer === me && p.title === String(form.title ?? '').trim()) ?? null;
  } else {
    proposal = await readProposal({ provider, address: contract, dao: n, id });
  }
  return { ...sent, proposal };
}

/**
 * Makes a new DAO inside the shared contract, with its rules, signed and paid by the person (the creator). Costs a
 * little Mana, no upload. Returns { dao (its number), transactionId, blockNumber, rcUsed, settings }.
 */
export async function createDao({ provider, nodeUrl, signer, contract, network, form, verified = [], allowUnverified = false, expect = null, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const c = await readDaoContract({ nodeUrl, provider, address: contract });
  if (!c.ok) throw new Error(`${c.reason} Nothing was sent.`);
  const me = signer.getAddress();
  const token = String(form?.token ?? '').trim();
  const meta = ADDRESS.test(token) ? await readTokenMeta(nodeUrl, provider, token).catch(() => undefined) : undefined;
  const { args, problems } = readSetupForm(form ?? {}, meta);
  if (token === contract) problems.push('The token must be another contract, not the DAO contract.');
  if (problems.length) throw new Error(problems.join(' '));
  // exactly the rules the person read (a token's decimals answer can change between the review and now: AB-003)
  if (expect && ['name', 'token', 'quorum', 'proposal_threshold', 'min_days', 'max_days', 'pass_bps'].some((k) => String(expect[k]) !== String(args[k]))) {
    throw new Error('These are not the rules you read (the token\'s answers changed?). Review them again. Nothing was sent.');
  }
  const risky = unverifiedTokens([token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  const operations = await buildCreateOperations(contract, { creator: me, ...args });
  const before = c.daoCount;
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  // this transaction made exactly one DAO, numbered after the count read before it: the first such one with this
  // wallet and these rules (an older look-alike has a lower number; others may make DAOs in the same block)
  const after = await listDaos({ provider, address: contract, start: before + 1n, limit: 50, descending: false });
  const mine = after.find((d) => d.id > before && d.creator === me && d.name === args.name && d.token === token
    && d.quorum === BigInt(args.quorum) && d.proposalThreshold === BigInt(args.proposal_threshold));
  if (!mine) throw new Error(`Sent (transaction ${sent.transactionId}), but the new DAO does not read back yet. Look for it in the list in a minute.`);
  return { dao: mine.id, ...sent, settings: mine };
}

/**
 * Puts the shared DAO contract on a chain, once, from a NEW, empty account (its address becomes the contract's).
 * payerSigner (optional): another wallet that pays the Mana, so no KOIN has to go to the new account, where it would
 * stay for good. The code must be a build this repo published. Returns { contract, transactionId, blockNumber, rcUsed }.
 */
export async function deployDaoContract({ provider, nodeUrl, signer, payerSigner, bytecode, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The DAO code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const contract = signer.getAddress();
  const state = await readContractState(nodeUrl, contract);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the DAO contract. Nothing was sent.');
  await checkSetupAccount(provider, contract, { network });
  const operations = buildDeployOperations(contract, bytecode);
  const sent = await sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs, onStep });
  onStep('confirm');
  const c = await readDaoContract({ nodeUrl, provider, address: contract });
  if (!c.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the DAO contract does not read back as expected yet: ${c.reason}`);
  return { contract, ...sent };
}

export { ADDRESS, DAO_VOTING_ABI, ENTRY, MAINNET_CHAIN_ID, NETWORKS, UNVERIFIED_RISK, describeError, formatAmount, parseAmount, readTokenMeta, sha256Hex, unverifiedTokens };
