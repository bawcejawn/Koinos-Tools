// Koinos Tools community polls: read a poll and its questions, put them in plain words, and build, check and send
// set up, questions, votes, recounts and owner actions, signed in the person's own wallet (Kondor). This file never
// sees a private key. Works in the browser and in Node.js.
//
// One contract per community. The owner opens questions; each wallet gives one thumbs up or down per question,
// free except Mana, with no tokens locked. A question's rule (one wallet one vote, or a token balance) is fixed
// at its first vote. Token-weighted totals are advisory: anyone can recount a voter.
//
// Sending reuses the escrow's checked pipeline: right network, a free dry run, what the wallet signed is
// compared with what was built, then sent.

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, NETWORKS, UNVERIFIED_RISK, chainNow, checkNetwork, formatAmount,
  readTokenMeta, sha256Hex, unverifiedTokens,
} from '../../escrow/src/escrow.js';
import { describeError, signAndSend } from '../../kit/src/landed.js';
import { ENTRY, POLLS_ABI } from './abi.js';
import { checkSetupProof } from '../../token-lock/src/lock.js';
import { sendSetup } from '../../token-lock/src/setup-send.js';

export const TEMPLATE = 'koinos-tools-polls/2';
// SHA-256 of every community polls build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  'bc3ed99e6ed6f556aa962814537f2911816e0e8d80af73985c3c9181b06fcbd0': 'koinos-tools-polls/1',
  'dc52be2a3fa7cec9d7ef6afa755bef6600a47bd03018325d6a7f4b4d62ce6a1d': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
// Builds that can't prove how they were set up, or whose code can change later. While the newest build is one of them,
// new polls on mainnet are paused.
const UNPROVEN = new Set(['bc3ed99e6ed6f556aa962814537f2911816e0e8d80af73985c3c9181b06fcbd0']);
export const provesSetup = (sha) => Boolean(TEMPLATE_CODE[sha]) && !UNPROVEN.has(sha);
// The builds a proven poll may have been set up with.
const SETUP_CODE = Object.freeze(Object.fromEntries(Object.entries(TEMPLATE_CODE).filter(([sha]) => provesSetup(sha))));
export const NEW_POLLS_ON_MAINNET = provesSetup(TEMPLATE_SHA256);
export const PAUSED_NOTE = 'New polls on Koinos mainnet are paused until the next version of the poll code. You can still make one on a test chain.';
export const RESULTS_NOTE = 'This version of the poll code can\'t prove how the poll was set up, and its owner and key together could change it, so its results are only as honest as whoever made it. Don\'t use it for decisions that matter.';

export const CHOICES = Object.freeze({ 0: 'none', 1: 'up', 2: 'down' });
export const MODES = Object.freeze({ 0: 'one wallet, one vote', 1: 'token balance' });
const plain = (s, max = 200) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

const pollContract = (address, provider) => new Contract({ id: address, abi: POLLS_ABI, provider });

// ---------- reading ----------

export function normalizeSettings(s = {}) {
  return {
    name: s.name ?? '',
    owner: s.owner ?? '',
    pendingOwner: s.pending_owner ?? '',
    template: s.template ?? '',
    itemCount: BigInt(s.item_count ?? 0),
    setupTransaction: s.setup_transaction ?? '',
    setupHeight: BigInt(s.setup_height ?? 0),
  };
}

export function normalizeItem(i = {}) {
  return {
    id: BigInt(i.id ?? 0),
    question: i.question ?? '',
    link: i.link ?? '',
    mode: Number(i.mode ?? 0),
    token: i.token ?? '',
    up: BigInt(i.up ?? 0),
    down: BigInt(i.down ?? 0),
    voters: Number(i.voters ?? 0),
    locked: Boolean(i.locked),
    openedAt: Number(i.opened_at ?? 0),
  };
}

/**
 * Checks the address is a Koinos Tools poll put on the chain the safe way and set up, and reads it. proven: its clean
 * set-up was checked too: one transaction on the chain put a sealed build here, with every safety switch on, and set
 * it up on an empty address. A sealed build that fails that check is refused. The first build can't show it, so its
 * results are only as honest as whoever made it.
 */
export async function readPoll({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) {
    return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a community polls build published by Koinos Tools (a poll of the first version can be changed by its owner and key together).' };
  }
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This poll was not put on the chain the safe way: its key could still change it alone. Don\'t use it.' };
  }
  const c = pollContract(address, provider);
  const settings = normalizeSettings((await c.functions.get_settings({})).result);
  if (!settings.owner) return { ok: false, codeSha256: state.codeSha256, template, reason: 'This poll was never set up.' };
  if (provesSetup(state.codeSha256)) {
    let proof;
    try {
      proof = await checkSetupProof(provider, address, settings, { initializeEntry: ENTRY.initialize, codes: SETUP_CODE });
    } catch (e) {
      proof = { ok: false, unread: true, reason: `Its set-up could not be checked on this node, so try again (${e.message}).` };
    }
    if (!proof.ok) return { ok: false, codeSha256: state.codeSha256, template, reason: proof.unread ? proof.reason : `${proof.reason} Don't use it: it may hold votes nobody cast.` };
    return { ok: true, codeSha256: state.codeSha256, template, settings, proven: true };
  }
  return { ok: true, codeSha256: state.codeSha256, template, settings, proven: false };
}

export async function readItem({ provider, address, id }) {
  const { result } = await pollContract(address, provider).functions.get_item({ id: String(id) });
  return normalizeItem(result);
}

export async function listItems({ provider, address, start = 0n, limit = 50, descending = true }) {
  const { result } = await pollContract(address, provider).functions.get_items({ start: String(start), limit, descending });
  return (result?.items ?? []).map(normalizeItem);
}

export async function readVote({ provider, address, id, voter }) {
  const { result } = await pollContract(address, provider).functions.get_vote({ item: String(id), voter });
  return { choice: CHOICES[result?.value ?? 0] ?? 'none', weight: BigInt(result?.weight ?? 0) };
}

// ---------- plain words ----------

const pct = (part, whole) => (whole === 0n ? '0%' : `${(Number((part * 10000n) / whole) / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const utc = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

/** The poll in plain words, as a list of lines. proven: from readPoll. */
export function describePoll(settings, proven = false) {
  const lines = [
    ...(proven ? [] : [RESULTS_NOTE]),
    `Owner (the only one who can ask questions): ${settings.owner}.`,
    `Questions so far: ${settings.itemCount}.`,
  ];
  if (settings.pendingOwner) lines.push(`The owner offered the owner role to ${settings.pendingOwner}; it changes only when that wallet accepts.`);
  if (proven) lines.push('Its code can never change, and its set-up was checked: it started with no questions and no votes.');
  return lines;
}

/** One question in plain words. meta: the token's info for mode 1. Returns { title, lines }. */
export function describeItem(item, meta) {
  const total = item.up + item.down;
  const amount = (v) => (item.mode === 1 ? (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`) : `${v}`);
  const lines = [
    `👍 ${amount(item.up)} (${pct(item.up, total)}), 👎 ${amount(item.down)} (${pct(item.down, total)}); ${item.voters} wallet${item.voters === 1 ? '' : 's'} voted.`,
  ];
  if (item.mode === 1) {
    lines.push(`Votes count each wallet's ${meta ? plain(meta.symbol, 12) : item.token} balance when it voted or was last recounted. Advisory only: anyone can recount a voter.`);
    lines.push('Tokens moved to another wallet after voting can vote again until someone recounts, so this total can count too much. For decisions that matter, use one wallet, one vote or DAO voting.');
  } else lines.push('One wallet, one vote.');
  lines.push(item.locked ? 'Its rule is fixed for good (people have voted).' : 'Nobody has voted yet, so the owner can still change its rule.');
  if (item.link) lines.push(`More: ${plain(item.link)}`);
  // The same count as two bars: what the page draws first.
  const share = (v) => (total ? Number((v * 100n) / total) : 0);
  const bars = [['👍 Up', item.up], ['👎 Down', item.down]].map(([side, v]) => ({ text: `${side} ${amount(v)} (${pct(v, total)})`, percent: share(v) }));
  return { title: `Question ${item.id}: ${plain(item.question, 120)}`, bars, voted: `${item.voters} wallet${item.voters === 1 ? '' : 's'} voted.`, lines };
}

// ---------- forms ----------

/** The make-a-poll form -> { args, problems }. */
export function readSetupForm(form) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const owner = String(form.owner ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(owner)) problems.push('Owner: pick the wallet that will ask the questions.');
  return { args: { name, owner }, problems };
}

/** The ask-a-question form -> { args, problems }. mode: '0' or '1'. */
export function readOpenForm(form) {
  const problems = [];
  const question = String(form.question ?? '').trim();
  const link = String(form.link ?? '').trim();
  const mode = Number(String(form.mode ?? '0'));
  const token = mode === 1 ? String(form.token ?? '').trim() : '';
  if (!/^[\x20-\x7e]{1,120}$/.test(question)) problems.push('Question: 1 to 120 plain characters (no emoji or accents).');
  if (link && !/^https:\/\/[\x21-\x7e]{1,192}$/.test(link)) problems.push('Link: empty, or a web address starting with https:// (at most 200 characters, no spaces).');
  if (mode !== 0 && mode !== 1) problems.push('Pick how votes count.');
  if (mode === 1 && !ADDRESS.test(token)) problems.push('Token: paste the token contract address whose balance counts.');
  return { args: { question, link, mode: mode === 1 ? 1 : 0, token }, problems };
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));
const one = async (poll, fn, args) => clone([(await pollContract(poll).functions[fn](args, { onlyOperation: true })).operation]);

/** The deploy: upload with every "authorizes" switch on, then initialize, in one transaction. */
export async function buildDeployOperations(poll, bytecode, args) {
  const upload = {
    upload_contract: {
      contract_id: poll,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(POLLS_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await pollContract(poll).functions.initialize(args, { onlyOperation: true });
  return clone([upload, operation]);
}

export const buildOpenOperations = (poll, args) => one(poll, 'open_item', args);
export const buildRuleOperations = (poll, { id, mode, token }) => one(poll, 'set_rule', { item: String(id), mode, token: mode === 1 ? token : '' });
/** choice: 0 take back, 1 up, 2 down. */
export const buildVoteOperations = (poll, { id, voter, choice }) => one(poll, 'vote', { item: String(id), voter, choice });
export const buildRecountOperations = (poll, { id, voter }) => one(poll, 'recount', { item: String(id), voter });
export const buildOwnerOperations = (poll, fn, value = '') => one(poll, fn, fn === 'propose_owner' ? { value } : {});

// ---------- checking ----------

export const ACTIONS = Object.freeze({
  open: 'Ask a question', rule: 'Change a rule', vote: 'Vote', recount: 'Recount',
  propose_owner: 'Offer the owner role', accept_owner: 'Accept the owner role',
});
const OWNER_ONLY = new Set(['open', 'rule', 'propose_owner']);
const VOTE_WORDS = Object.freeze({ up: 1, down: 2, none: 0 });

/**
 * The checks before the wallet opens, with nothing read from the network (so they are easy to test).
 * poll: { address, settings } as read now; item / vote: as read now; me: the signing wallet; token: the token that
 * runs code in this transaction (mode 1), if any. Throws in plain words, or returns the choice number for a vote.
 */
export function checkPollAction({ action, network, verified = [], allowUnverified = false, poll, item, vote, me, choice, token = '', expect = null }) {
  if (!ACTIONS[action]) throw new Error('Unknown action. Nothing was sent.');
  if (expect?.poll && expect.poll !== poll.address) throw new Error('This poll is not the one you were shown. Open it again. Nothing was sent.');
  if (expect?.owner && expect.owner !== poll.settings.owner) throw new Error('The poll\'s owner changed since it was shown. Open it again. Nothing was sent.');
  if (OWNER_ONLY.has(action) && me !== poll.settings.owner) throw new Error('Only the poll\'s owner can do this. Pick the owner wallet. Nothing was sent.');
  if (action === 'accept_owner' && me !== poll.settings.pendingOwner) throw new Error('The owner role was not offered to this wallet. Nothing was sent.');
  if (token) {
    const risky = unverifiedTokens([token], network, verified);
    if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  }
  if (!['vote', 'recount', 'rule'].includes(action)) return 0;
  if (!item || item.id === 0n) throw new Error('No question with that number. Nothing was sent.');
  if (expect?.question !== undefined && expect.question !== item.question) throw new Error('This question is not the one you were shown. Read it again. Nothing was sent.');
  if (expect?.mode !== undefined && expect.mode !== item.mode) throw new Error('This question\'s rule changed since it was shown. Read it again. Nothing was sent.');
  if (expect?.token !== undefined && expect.token !== item.token) throw new Error('This question\'s rule changed since it was shown. Read it again. Nothing was sent.');
  if (action === 'rule') {
    if (item.locked) throw new Error('People already voted on this question, so its rule can\'t change. Ask a new question instead. Nothing was sent.');
    return 0;
  }
  if (action === 'recount') {
    if (item.mode !== 1) throw new Error('Only token-weighted questions are recounted. Nothing was sent.');
    if (!vote || vote.choice === 'none') throw new Error('That wallet has no vote on this question. Nothing was sent.');
    return 0;
  }
  if (!(choice in VOTE_WORDS)) throw new Error('Pick thumbs up, thumbs down or take your vote back. Nothing was sent.');
  if (choice === 'none' && (!vote || vote.choice === 'none')) throw new Error('You have no vote on this question to take back. Nothing was sent.');
  if (vote && vote.choice === choice && item.mode === 0) throw new Error(`You already voted ${choice === 'up' ? 'thumbs up' : 'thumbs down'} on this question. Nothing was sent.`);
  return VOTE_WORDS[choice];
}

// ---------- sending ----------

/**
 * Checks and sends one action on a poll, signed in the person's own wallet. action: 'open' { form } |
 * 'rule' { id, mode, token } | 'vote' { id, choice: 'up' | 'down' | 'none' } | 'recount' { id, voter } |
 * 'propose_owner' { newOwner } | 'accept_owner'.
 * A token-weighted question runs its token's code in your transaction: on mainnet a token off the verified list
 * needs the person's ticked risk box (allowUnverified). expect: what the person was shown; refused if it differs.
 */
export async function sendPollAction({
  provider, nodeUrl, signer, poll, network, action, form = {}, id, choice, mode, token, voter, newOwner = '', expect = null,
  verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {},
}) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const p = await readPoll({ nodeUrl, provider, address: poll });
  if (!p.ok) throw new Error(`${p.reason} Nothing was sent.`);
  const me = signer.getAddress();
  const base = { action, network, verified, allowUnverified, poll: { address: poll, settings: p.settings }, me, expect };
  let operations;
  let item = null;
  if (action === 'open') {
    const { args, problems } = readOpenForm(form);
    if (problems.length) throw new Error(`${problems.join(' ')} Nothing was sent.`);
    checkPollAction({ ...base, token: args.token });
    operations = await buildOpenOperations(poll, args);
  } else if (['vote', 'recount', 'rule'].includes(action)) {
    item = await readItem({ provider, address: poll, id });
    if (action === 'rule') {
      const m = Number(mode) === 1 ? 1 : 0;
      const t = m === 1 ? String(token ?? '').trim() : '';
      if (m === 1 && !ADDRESS.test(t)) throw new Error('Token: paste the token contract address. Nothing was sent.');
      checkPollAction({ ...base, item, token: t });
      operations = await buildRuleOperations(poll, { id, mode: m, token: t });
    } else if (action === 'recount') {
      const who = String(voter ?? '').trim();
      if (!ADDRESS.test(who)) throw new Error('Type the voter\'s address. Nothing was sent.');
      const v = await readVote({ provider, address: poll, id, voter: who });
      checkPollAction({ ...base, item, vote: v, token: item.token });
      operations = await buildRecountOperations(poll, { id, voter: who });
    } else {
      const v = await readVote({ provider, address: poll, id, voter: me });
      const c = checkPollAction({ ...base, item, vote: v, choice, token: item.mode === 1 && choice !== 'none' ? item.token : '' });
      operations = await buildVoteOperations(poll, { id, voter: me, choice: c });
    }
  } else {
    if (action === 'propose_owner') {
      const to = String(newOwner ?? '').trim();
      if (to && !ADDRESS.test(to)) throw new Error('The new owner must be a Koinos address (or empty to cancel the offer). Nothing was sent.');
      if (to === poll) throw new Error('The poll can\'t own itself. Nothing was sent.');
      checkPollAction(base);
      operations = await buildOwnerOperations(poll, action, to);
    } else {
      checkPollAction(base);
      operations = await buildOwnerOperations(poll, action);
    }
  }
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  if (action === 'open') {
    const newest = await listItems({ provider, address: poll, limit: 5 });
    item = newest.find((i) => i.question === String(form.question ?? '').trim()) ?? null;
  } else if (item) item = await readItem({ provider, address: poll, id });
  const after = await readPoll({ nodeUrl, provider, address: poll });
  return { ...sent, item, poll: after.ok ? after : null };
}

/**
 * Puts a new poll on the chain from a NEW, empty account (its address becomes the poll's), with its name and owner,
 * in one transaction. payerSigner (optional): another wallet that pays the Mana, so no KOIN has to go to the new
 * account, where it would stay for good. The poll's code is then sealed for good.
 * Returns { poll, transactionId, blockNumber, rcUsed, settings }.
 */
export async function deployPoll({ provider, nodeUrl, signer, payerSigner, bytecode, network, form, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  if (network === 'mainnet' && !NEW_POLLS_ON_MAINNET) throw new Error(`${PAUSED_NOTE} Nothing was sent.`);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (sha !== TEMPLATE_SHA256) throw new Error(`The poll code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const poll = signer.getAddress();
  const { args, problems } = readSetupForm(form ?? {});
  if (args.owner === poll) problems.push('The owner must be your own wallet, not the new poll account.');
  if (problems.length) throw new Error(`${problems.join(' ')} Nothing was sent.`);
  const state = await readContractState(nodeUrl, poll);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the poll. Nothing was sent.');
  const operations = await buildDeployOperations(poll, bytecode, args);
  const sent = await sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs, onStep });
  onStep('confirm');
  const p = await readPoll({ nodeUrl, provider, address: poll });
  if (!p.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the poll does not read back as expected yet: ${p.reason}`);
  return { poll, ...sent, settings: p.settings };
}

export {
  ADDRESS, ENTRY, MAINNET_CHAIN_ID, NETWORKS, POLLS_ABI, UNVERIFIED_RISK, chainNow, describeError, formatAmount, readTokenMeta, sha256Hex,
  unverifiedTokens,
};
