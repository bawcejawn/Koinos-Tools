// Koinos Tools DAO wallet: read a DAO wallet (one community's shared wallet with no key) and its votes, put them in
// plain words, and build, check and send set-up, propose, vote, withdraw and pay, signed in the person's own wallet
// (Kondor or Pocket Signer). This file never sees a private key. Works in the browser and in Node.js.
//
// One DAO per contract (Carl, 2026-12-22): its rules are fixed at set-up (in the upload transaction) and can never
// change. Holders lock the DAO's token to vote on a proposal that names ONE payment; after a passed vote and a waiting
// time anyone presses Pay and the contract sends exactly that payment, once, within the caps.
//
// Sending reuses the escrow's checked pipeline: right network, a free dry run, what the wallet signed is compared
// with what was built, then sent.

import { Contract, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { assertNoAllowances, assertNoBlockKey, checkAccountAllowances, checkSetupAccount, hasBlockKey } from '../../allowances/src/sealed.js';
import { checkSetupProof } from '../../token-lock/src/lock.js';
import {
  ADDRESS, MAINNET_CHAIN_ID, NETWORKS, TOKEN_APPROVE_ABI, UNVERIFIED_RISK, chainNow, checkNetwork, formatAmount,
  parseAmount, readTokenMeta, sha256Hex, timeLeft, unverifiedTokens,
} from '../../escrow/src/escrow.js';
// sends wait for their block and then check the block did not revert them, so a failed payment never reads as done
import { describeError, signAndSend } from '../../kit/src/landed.js';
import { sendSetup } from '../../token-lock/src/setup-send.js';
import { DAO_WALLET_ABI, ENTRY } from './abi.js';

export const TEMPLATE = 'koinos-tools-dao-wallet/2';
// SHA-256 of every DAO wallet build this repo published -> template name (the newest = contract/wasm.sha256).
export const TEMPLATE_CODE = Object.freeze({
  'e32b3728c23581164b3f582fda5f0ec1b386ca996be549f0ee7a48168f0b4c52': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
// Mainnet stays off until the contract passed its audits and Carl says so (Carl, 2026-12-22). Until then the page
// and this file refuse every mainnet set-up and action; reading works everywhere.
export const MAINNET_READY = false;
export const MAINNET_OFF = 'The DAO wallet is not open on Koinos mainnet yet: its contract is waiting for its audits. Try it on the local test chain. Nothing was sent.';

export const CHOICES = Object.freeze({ 1: 'yes', 2: 'no', 3: 'abstain' });
export const RESULTS = Object.freeze({ 0: 'not started', 1: 'voting', 2: 'passed', 3: 'rejected', 4: 'turnout too low' });
export const HOUR_MS = 3600 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const MONTH_MS = 30 * DAY_MS;
// a " in a name or title could close the quotes around it and pose as other text (audit AB-005)
const plain = (s, max = 200) => String(s ?? '').replace(/[^\x20-\x7e]/g, '?').replaceAll('"', "'").slice(0, max);
// free text never shows a whole wallet address, so a title can't pose as a receiver (audit AB-005)
const freeText = (s, max) => plain(s, max).replace(/\b1[1-9A-HJ-NP-Za-km-z]{25,34}\b/g, (a) => `${a.slice(0, 4)}…${a.slice(-4)}`);

const walletContract = (address, provider) => new Contract({ id: address, abi: DAO_WALLET_ABI, provider });
const big = (v) => BigInt(v ?? 0);

// ---------- reading ----------

export function normalizeInfo(i = {}) {
  return {
    template: String(i.template ?? ''),
    name: String(i.name ?? ''),
    token: String(i.token ?? ''),
    proposalThreshold: big(i.proposal_threshold),
    quorum: big(i.quorum),
    minDays: Number(i.min_days ?? 0),
    maxDays: Number(i.max_days ?? 0),
    passBps: Number(i.pass_bps ?? 0),
    delayHours: Number(i.delay_hours ?? 0),
    payWindowDays: Number(i.pay_window_days ?? 0),
    capBps: Number(i.cap_bps ?? 0),
    monthCapBps: Number(i.month_cap_bps ?? 0),
    proposalCount: big(i.proposal_count),
    setupTransaction: String(i.setup_transaction ?? ''),
  };
}

export function normalizeProposal(p = {}) {
  return {
    id: big(p.id),
    proposer: String(p.proposer ?? ''),
    title: String(p.title ?? ''),
    link: String(p.link ?? ''),
    start: Number(p.start ?? 0),
    end: Number(p.end ?? 0),
    firstEnd: Number(p.first_end ?? 0),
    yes: big(p.yes),
    no: big(p.no),
    abstain: big(p.abstain),
    voters: Number(p.voters ?? 0),
    result: RESULTS[p.result ?? 0] ?? 'unknown',
    createdAt: Number(p.created_at ?? 0),
    payToken: String(p.pay_token ?? ''),
    payTo: String(p.pay_to ?? ''),
    payAmount: big(p.pay_amount),
    paid: p.paid === true,
    paidAt: Number(p.paid_at ?? 0),
    bond: big(p.bond),
  };
}

/**
 * Checks the address holds a Koinos Tools DAO wallet nobody can change, set up the safe way, and reads its rules.
 * Returns { ok, reason?, codeSha256, template, info }.
 */
export async function readDaoWallet({ nodeUrl, provider, address }) {
  if (!ADDRESS.test(String(address))) return { ok: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { ok: false, reason: 'No contract at this address on this network.' };
  const template = TEMPLATE_CODE[state.codeSha256];
  if (!template) return { ok: false, codeSha256: state.codeSha256, reason: 'This contract is not a DAO wallet published by Koinos Tools.' };
  if (!state.flags?.upload || !state.flags?.call || !state.flags?.transaction) {
    return { ok: false, codeSha256: state.codeSha256, template, reason: 'This DAO wallet was not put on the chain the safe way: its key could still act for it. Don\'t use it.' };
  }
  const { result } = await walletContract(address, provider).functions.get_info({});
  // AB-125: its set-up transaction uploaded this code and called initialize, which refuses an address that held data
  const proof = await checkSetupProof(provider, address, { setupTransaction: result?.setup_transaction ?? '', setupHeight: Number(result?.setup_height ?? 0) }, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  if (!proof.ok) return { ok: false, codeSha256: state.codeSha256, template, reason: `This DAO wallet can't prove it started empty: ${proof.reason} Don't use it.` };
  const info = normalizeInfo(result);
  if (!info.token) return { ok: false, codeSha256: state.codeSha256, template, reason: 'This DAO wallet was never set up. Don\'t use it.' };
  return { ok: true, codeSha256: state.codeSha256, template, info };
}

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromB64 = (text) => utils.decodeBase64url(String(text ?? '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

/**
 * Token permissions (allowances) the DAO wallet's address gave before it was set up. Someone could upload this exact
 * code with initialize from an account that first approved a helper contract: the contract is real, but the helper
 * can take that token from it. Checks KOIN and VHP on mainnet, the vote token, `extraTokens` (tokens named in
 * payments) and every token its history before the set-up shows an approve for.
 * Returns { rows, complete }; treat anything but { rows: [], complete: true } as unsafe.
 */
export async function checkWalletAllowances({ provider, address, info, network = 'test', extraTokens = [], deps = {} }) {
  const untilTransaction = info?.setupTransaction ? `0x${toHex(fromB64(info.setupTransaction))}` : undefined;
  const tokens = [...new Set([info?.token, ...extraTokens].filter((t) => ADDRESS.test(String(t))))];
  return (deps.checkAccountAllowances ?? checkAccountAllowances)(provider, address, { network, extraTokens: tokens, untilTransaction });
}

/** A payment's token: '' when the DAO wallet's address gave no permission on it, else the problem in plain words. */
export async function paymentTokenProblem({ provider, address, token, network = 'test', deps = {} }) {
  try {
    await (deps.assertNoAllowances ?? assertNoAllowances)(provider, address, [token], { network });
    return '';
  } catch (e) {
    return String(e?.message ?? e).replace(/ Nothing was sent\.$/, '');
  }
}

/** All the tokens there are of `token` (its totalSupply), or null when it does not say. */
export async function readSupply({ provider, token }) {
  try {
    const { result } = await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.totalSupply();
    return big(result?.value);
  } catch {
    return null;
  }
}

/** What the bond and the turnout mean next to the whole supply, in plain words (for the set-up review). */
export function shareWords({ bond, quorum, supply, symbol = 'tokens' }) {
  if (!supply || supply <= 0n) return [`The token does not say how many ${symbol} there are, so check yourself that the turnout is more than any one holder has.`];
  const share = (v) => `${(Number((BigInt(v) * 10000n) / supply) / 100).toString()}%`;
  return [
    `The bond is ${share(bond)} and the turnout needed is ${share(quorum)} of all ${symbol} there are.`,
    `Anyone who holds more than the turnout can pass a vote alone and pay themselves, up to the caps. Pick a turnout bigger than any one holder has.`,
  ];
}

export async function readProposal({ provider, address, id }) {
  const { result } = await walletContract(address, provider).functions.get_proposal({ id: String(id) });
  return normalizeProposal(result);
}

export async function listProposals({ provider, address, start = 0n, limit = 50, descending = true }) {
  const { result } = await walletContract(address, provider).functions.get_proposals({ start: String(start), limit, descending });
  return (result?.proposals ?? []).map(normalizeProposal);
}

export async function readBallot({ provider, address, id, voter }) {
  const { result } = await walletContract(address, provider).functions.get_ballot({ proposal: String(id), voter });
  return { choice: CHOICES[result?.choice ?? 0] ?? 'none', locked: big(result?.locked), weight: big(result?.weight), lockedUntil: Number(result?.locked_until ?? 0) };
}

export async function readLocked({ provider, address, token }) {
  const { result } = await walletContract(address, provider).functions.get_locked({ address: token });
  return big(result?.value);
}

/** Payments of `token` in the last 30 days: [{ at, amount }], one per day, `at` = the end of that day. */
export async function readSpending({ provider, address, token }) {
  const { result } = await walletContract(address, provider).functions.get_spending({ address: token });
  return (result?.payments ?? []).map((x) => ({ at: Number(x.at ?? 0), amount: big(x.amount) }));
}

/** What the DAO wallet holds of `token`, what of it is locked for votes, and the treasury (held - locked). */
export async function readTreasury({ provider, address, token }) {
  const { result } = await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: address });
  const held = big(result?.value);
  const locked = await readLocked({ provider, address, token });
  return { held, locked, treasury: held > locked ? held - locked : 0n };
}

// ---------- the rules, the same math as the contract ----------

/** a * b > c * d, as in the contract */
const moreThan = (a, b, c, d) => a * BigInt(b) > c * BigInt(d);

export function passes(p, info) {
  const total = p.yes + p.no + p.abstain;
  if (total < info.quorum || total === 0n) return false;
  if (info.passBps >= 10000) return p.yes > 0n && p.no === 0n;
  return moreThan(p.yes, 10000, p.yes + p.no, info.passBps);
}

export const waitEnds = (p, info) => p.end + info.delayHours * HOUR_MS;
/** When tokens locked on an ended vote can come back: a passed vote after its waiting time; one that can no longer pass at once, except NO votes (after the waiting time); a vote cast in the waiting time at its own time. */
export const unlocksAt = (p, info, ballot) => Math.max(passes(p, info) || ballot?.choice === 'no' ? waitEnds(p, info) : p.end, Number(ballot?.lockedUntil ?? 0));
export const payEnds = (p, info) => waitEnds(p, info) + info.payWindowDays * DAY_MS;

/**
 * Where a proposal stands now (now: chain time in ms):
 * 'not started' | 'voting' | 'waiting' (passed, waiting time running: NO votes still count) | 'payable' | 'paid' |
 * 'expired' (passed, but nobody paid in time) | 'rejected' | 'turnout too low'.
 */
export function stage(p, info, now) {
  if (p.paid) return 'paid';
  if (now < p.start) return 'not started';
  if (now < p.end) return 'voting';
  if (!passes(p, info)) return p.yes + p.no + p.abstain < info.quorum || p.yes + p.no + p.abstain === 0n ? 'turnout too low' : 'rejected';
  if (now < waitEnds(p, info)) return 'waiting';
  if (now < payEnds(p, info)) return 'payable';
  return 'expired';
}

/**
 * Whether `amount` fits the caps now, as the contract checks it at Pay. treasury: held - locked of that token;
 * payments: readSpending's list. Returns null when it fits, else a plain-words reason.
 */
export function capProblem({ amount, treasury, payments = [], info, now }) {
  if (amount > treasury) return 'The DAO wallet does not hold that much of this token (tokens locked for votes never count).';
  if (moreThan(amount, 10000, treasury, info.capBps)) return `One payment can be at most ${info.capBps / 100}% of the treasury of its token.`;
  const spent = payments.filter((x) => x.at + MONTH_MS > now).reduce((s, x) => s + x.amount, 0n);
  if (moreThan(spent + amount, 10000, treasury + spent, info.monthCapBps)) return `Payments of this token in 30 days can be at most ${info.monthCapBps / 100}% of its treasury: wait until older payments are 30 days old.`;
  return null;
}

/** The biggest payment of a token that fits the caps now (for the page's "at most" hint). */
export function largestPayment({ treasury, payments = [], info, now }) {
  const spent = payments.filter((x) => x.at + MONTH_MS > now).reduce((s, x) => s + x.amount, 0n);
  const one = (treasury * BigInt(info.capBps)) / 10000n;
  const month = ((treasury + spent) * BigInt(info.monthCapBps)) / 10000n - spent;
  const most = [treasury, one, month < 0n ? 0n : month].reduce((a, b) => (b < a ? b : a));
  return most < 0n ? 0n : most;
}

// ---------- plain words ----------

const pct = (part, whole) => (whole === 0n ? '0%' : `${(Number((part * 10000n) / whole) / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const utc = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
const bpsWords = (bps) => `${bps / 100}%`;
const amountOf = (meta) => (v) => (meta ? `${formatAmount(v, meta.decimals)} ${plain(meta.symbol, 12)}` : `${v} base units`);

export function describeRules(info, meta) {
  const amount = amountOf(meta);
  return [
    `"${freeText(info.name, 40)}": votes count ${meta ? plain(meta.symbol, 12) : info.token} tokens locked on a proposal.`,
    `To ask for a payment you lock ${amount(info.proposalThreshold)} as a bond; it comes back when the vote is over.`,
    `A vote lasts ${info.minDays === info.maxDays ? `${info.minDays}` : `${info.minDays} to ${info.maxDays}`} days and counts only if at least ${amount(info.quorum)} vote (yes, no and abstain together).`,
    info.passBps >= 10000 ? 'It passes only if some vote yes and nobody votes no.' : `It passes when yes is more than ${bpsWords(info.passBps)} of yes + no.`,
    `A passed vote waits ${info.delayHours} hours before it can be paid (holders can still vote no then; such a vote stays locked ${info.delayHours} hours), and must be paid within ${info.payWindowDays} days after that. Votes on a passed vote stay locked until then; in the last hour of any vote they can't be taken back.`,
    `One payment is at most ${bpsWords(info.capBps)} of the treasury of its token, and payments of one token in any 30 days at most ${bpsWords(info.monthCapBps)}.`,
    info.capBps < 10000 || info.monthCapBps < 10000 ? 'So the last tokens can only leave in smaller and smaller payments: on purpose, so one bad vote can never empty the wallet.' : 'One vote can pay out everything the wallet holds of a token.',
    `A late vote that flips the result can make voting longer, by at most 72 hours in all. In the last hour before that limit a vote can still stop a payment from passing, but not make it pass: ask again if that happens.`,
    'Nobody can change these rules. The contract itself moves tokens only by a passed vote; the page also checks that the wallet\'s address gave no token permission before it was set up (such a permission would let someone else take that token), and a token\'s own code may let its owner move, freeze or mint it.',
  ];
}

/** A proposal in plain words. now: chain time (ms); payMeta: the payment token's info. Returns { stage, status, lines }. */
export function describeProposal(p, info, meta, payMeta, now = Date.now()) {
  const amount = amountOf(meta);
  const pay = amountOf(payMeta);
  const total = p.yes + p.no + p.abstain;
  const decided = p.yes + p.no;
  const lines = [
    `Proposal ${p.id}: "${freeText(p.title, 100)}", by ${p.proposer}.`,
    `Pays ${pay(p.payAmount)} (token ${p.payToken}) to ${p.payTo}.`,
    `Yes ${amount(p.yes)} (${pct(p.yes, decided)} of yes + no), no ${amount(p.no)}, abstain ${amount(p.abstain)}; ${p.voters} voter${p.voters === 1 ? '' : 's'}.`,
    `Turnout ${amount(total)} of the ${amount(info.quorum)} needed.`,
  ];
  if (p.end > p.firstEnd && p.firstEnd > 0) lines.push(`Voting was made longer by ${timeLeft(p.end - p.firstEnd)}: a late vote flipped the result.`);
  if (p.link) lines.push(`More: ${plain(p.link)}`);
  const s = stage(p, info, now);
  const status = {
    'not started': `Voting starts in ${timeLeft(p.start - now)} (${utc(p.start)}).`,
    voting: `Voting is open for ${timeLeft(p.end - now)} more (until ${utc(p.end)}). ${passes(p, info) ? 'It would pass now.' : 'It would not pass now.'}`,
    waiting: `Passed. Waiting time: it can be paid in ${timeLeft(waitEnds(p, info) - now)} (${utc(waitEnds(p, info))}). Holders can still vote no until then.`,
    payable: `Passed and ready: anyone can press Pay until ${utc(payEnds(p, info))}.`,
    paid: `Paid (${utc(p.paidAt)}).`,
    expired: 'Passed, but nobody paid it in time: the tokens stay in the DAO wallet.',
    rejected: 'Rejected.',
    'turnout too low': 'Did not count: not enough tokens voted.',
  }[s];
  return { stage: s, status, lines };
}

// ---------- forms ----------

/** "50" -> 5000. A percent, at most 2 decimals, between min and max (in basis points). */
export function percentToBps(text, min = 5000, max = 10000) {
  const s = String(text ?? '').trim().replace(/%$/, '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) throw new Error('type a percent like 50 or 66.67');
  const [w, f = ''] = s.split('.');
  const bps = Number(w) * 100 + Number(f.padEnd(2, '0'));
  if (bps < min || bps > max) throw new Error(`${min / 100} to ${max / 100}`);
  return bps;
}

const whole = (v, min, max) => {
  const n = Number(String(v ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** The set-up form -> { args (initialize_args), problems }. meta: the vote token's info. */
export function readSetupForm(form, meta) {
  const problems = [];
  const name = String(form.name ?? '').trim();
  const token = String(form.token ?? '').trim();
  if (!/^[\x20-\x7e]{1,40}$/.test(name)) problems.push('Name: 1 to 40 plain letters, numbers, spaces or signs.');
  if (!ADDRESS.test(token)) problems.push('Token that votes: paste its contract address.');
  else if (!meta) problems.push('Token that votes: that address could not be read as a token on this network.');
  let threshold = 0n;
  let quorum = 0n;
  if (meta) {
    try { threshold = parseAmount(form.threshold, meta.decimals); } catch (e) { problems.push(`Bond to ask for a payment: ${e.message}.`); }
    if (threshold === 0n && !problems.some((x) => x.startsWith('Bond'))) problems.push('Bond to ask for a payment: more than 0, so nobody can flood the DAO wallet with asks.');
    try { quorum = parseAmount(form.quorum, meta.decimals); } catch (e) { problems.push(`Minimum turnout: ${e.message}.`); }
    if (quorum === 0n && !problems.some((x) => x.startsWith('Minimum turnout'))) problems.push('Minimum turnout: more than 0.');
  }
  const minDays = whole(form.minDays, 1, 90);
  const maxDays = whole(form.maxDays, 1, 90);
  if (minDays === null || maxDays === null || minDays > maxDays) problems.push('Voting days: whole numbers, shortest at least 1, longest at most 90.');
  const delay = whole(form.delayHours, 24, 336);
  if (delay === null) problems.push('Waiting time after a vote: 24 to 336 hours (1 to 14 days).');
  const windowDays = whole(form.payWindowDays, 1, 30);
  if (windowDays === null) problems.push('Time to pay a passed vote: 1 to 30 days.');
  let passBps = 5000;
  try { passBps = percentToBps(form.passPercent ?? '50'); } catch (e) { problems.push(`Passes when yes is more than: ${e.message}.`); }
  let capBps = 2500;
  try { capBps = percentToBps(form.capPercent ?? '25', 1, 10000); } catch (e) { problems.push(`One payment at most: ${e.message.replace('0.01 to 100', '0.01 to 100')}.`); }
  let monthCapBps = 5000;
  try { monthCapBps = percentToBps(form.monthCapPercent ?? '50', 1, 10000); } catch (e) { problems.push(`Payments in 30 days at most: ${e.message}.`); }
  if (monthCapBps < capBps) problems.push('Payments in 30 days can\'t be less than one payment.');
  return {
    args: {
      name, token, proposal_threshold: threshold.toString(), quorum: quorum.toString(),
      min_days: minDays ?? 0, max_days: maxDays ?? 0, pass_bps: passBps, delay_hours: delay ?? 0, pay_window_days: windowDays ?? 0,
      cap_bps: capBps, month_cap_bps: monthCapBps,
    },
    problems,
  };
}

/** The propose form -> { args (propose_args), problems }. payMeta: the payment token's info. */
export function readProposeForm(form, info, payMeta, contract = '') {
  const problems = [];
  const title = String(form.title ?? '').trim();
  const link = String(form.link ?? '').trim();
  const payToken = String(form.payToken ?? '').trim();
  const payTo = String(form.payTo ?? '').trim();
  if (!/^[\x20-\x7e]{1,100}$/.test(title)) problems.push('What it is for: 1 to 100 plain characters (no emoji or accents).');
  if (link && !/^https:\/\/[\x21-\x7e]{1,192}$/.test(link)) problems.push('Link: empty, or a web address starting with https:// (at most 200 characters, no spaces).');
  const days = whole(form.days, info.minDays, info.maxDays);
  if (days === null) problems.push(`Voting days: ${info.minDays} to ${info.maxDays} in this DAO wallet.`);
  const delay = whole(String(form.startDelayHours ?? '0').trim() || '0', 0, 168);
  if (delay === null) problems.push('Starts in: 0 to 168 hours.');
  if (!ADDRESS.test(payToken) || payToken === contract) problems.push('Token to pay: paste its contract address.');
  else if (!payMeta) problems.push('Token to pay: that address could not be read as a token on this network.');
  if (!ADDRESS.test(payTo) || payTo === contract) problems.push('Pay to: a Koinos address other than this DAO wallet.');
  else if (!isCheckedAddress(payTo)) problems.push('Pay to: this address has a typo (its check letters do not match).');
  let amount = 0n;
  if (payMeta) {
    try { amount = parseAmount(form.amount, payMeta.decimals); } catch (e) { problems.push(`Amount: ${e.message}.`); }
    if (amount === 0n && !problems.some((x) => x.startsWith('Amount'))) problems.push('Amount: more than 0.');
  }
  return {
    args: {
      proposer: String(form.proposer ?? ''), title, link, start_delay_hours: delay ?? 0, days: days ?? 0,
      pay_token: payToken, pay_to: payTo, pay_amount: amount.toString(),
    },
    problems,
  };
}

/** A Koinos address whose 4 check bytes match (the contract checks it too). */
export function isCheckedAddress(address) {
  if (!ADDRESS.test(String(address))) return false;
  try {
    return utils.isChecksumAddress(address);
  } catch {
    return false;
  }
}

// ---------- building ----------

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * The upload, with every "authorizes" switch on (the contract refuses its own key), then initialize with the rules in
 * the same transaction (AB-125: it refuses an address holding data and records the set-up proof).
 */
export async function buildDeployOperations(contract, bytecode, args) {
  const init = (await walletContract(contract).functions.initialize(args, { onlyOperation: true })).operation;
  return clone([{
    upload_contract: {
      contract_id: contract,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(DAO_WALLET_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  }, init]);
}

const approveOp = async (token, owner, spender, value) => (await new Contract({ id: token, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner, spender, value: String(value) }, { onlyOperation: true })).operation;

/** [approve?, propose]. bond: the threshold the contract locks (a token that needs approve gets one for exactly that). */
export async function buildProposeOperations(contract, args, { token, bond = 0n, approve = false } = {}) {
  const ops = [];
  if (approve && bond > 0n) ops.push(await approveOp(token, args.proposer, contract, bond));
  ops.push((await walletContract(contract).functions.propose(args, { onlyOperation: true })).operation);
  return clone(ops);
}

/** [approve?, vote]. add: base units to lock now (0 = only change the choice). */
export async function buildVoteOperations(contract, { id, voter, choice, add, token, approve }) {
  const ops = [];
  if (approve && BigInt(add) > 0n) ops.push(await approveOp(token, voter, contract, add));
  ops.push((await walletContract(contract).functions.vote({ proposal: String(id), voter, choice, add: String(add) }, { onlyOperation: true })).operation);
  return clone(ops);
}

export async function buildWithdrawOperations(contract, { id, voter }) {
  return clone([(await walletContract(contract).functions.withdraw({ proposal: String(id), voter }, { onlyOperation: true })).operation]);
}

export async function buildPayOperations(contract, { id }) {
  return clone([(await walletContract(contract).functions.pay({ id: String(id) }, { onlyOperation: true })).operation]);
}

// ---------- checks before the wallet opens (nothing read from the network) ----------

export const ACTIONS = Object.freeze({ propose: 'Ask for a payment', vote: 'Vote', withdraw: 'Take tokens back', pay: 'Pay' });

/**
 * info: the rules as read now; proposal / ballot as read now; now: chain time (ms); add: base units to lock;
 * treasury / payments: for pay. expect: what the person was shown. Throws in plain words, or returns the choice
 * number for a vote.
 */
export function checkAction({ action, network, verified = [], allowUnverified = false, info, proposal, ballot, now, choice, add = 0n, me = '', treasury, payments, expect = null }) {
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  if (network === 'mainnet' && !MAINNET_READY) throw new Error(MAINNET_OFF);
  if (expect?.token && expect.token !== info.token) throw new Error('This DAO wallet is not the one you were shown. Open it again. Nothing was sent.');
  const risky = unverifiedTokens([info.token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  if (action === 'propose') return 0;
  if (!proposal || proposal.id === 0n) throw new Error('No proposal with that number. Nothing was sent.');
  if (expect?.title !== undefined && expect.title !== proposal.title) throw new Error('This proposal is not the one you were shown. Read it again. Nothing was sent.');
  if (expect?.payTo !== undefined && (expect.payTo !== proposal.payTo || BigInt(expect.payAmount) !== proposal.payAmount || expect.payToken !== proposal.payToken)) {
    throw new Error('This payment is not the one you were shown. Read it again. Nothing was sent.');
  }
  const s = stage(proposal, info, now);
  if (action === 'pay') {
    if (s === 'paid') throw new Error('This proposal was already paid. Nothing was sent.');
    if (s === 'waiting') throw new Error(`The waiting time is not over: it can be paid in ${timeLeft(waitEnds(proposal, info) - now)}. Nothing was sent.`);
    if (s === 'expired') throw new Error('The time to pay this vote has ended: the tokens stay in the DAO wallet. Nothing was sent.');
    if (s !== 'payable') throw new Error('Only a passed vote can be paid. Nothing was sent.');
    const problem = capProblem({ amount: proposal.payAmount, treasury, payments, info, now });
    if (problem) throw new Error(`${problem} Nothing was sent.`);
    return 0;
  }
  if (action === 'withdraw') {
    const bond = me === proposal.proposer ? proposal.bond : 0n;
    if (now < proposal.end) {
      if (!ballot || ballot.locked === 0n) throw new Error(`You have no vote tokens locked on this proposal${bond ? ' (your bond comes back once the vote is over)' : ''}. Nothing was sent.`);
      if (now + HOUR_MS >= proposal.end) throw new Error(`In the last hour of a vote, locked tokens stay until it ends, in ${timeLeft(proposal.end - now)}. Nothing was sent.`);
      return 0;
    }
    const free = unlocksAt(proposal, info, ballot);
    if (now < free) throw new Error(`Your tokens stay locked for ${timeLeft(free - now)} more. Nothing was sent.`);
    if ((!ballot || ballot.locked === 0n) && bond === 0n) throw new Error('You have no tokens locked on this proposal. Nothing was sent.');
    return 0;
  }
  // vote
  if (s === 'not started') throw new Error('Voting on this proposal has not started yet. Nothing was sent.');
  const c = Number(Object.keys(CHOICES).find((k) => CHOICES[k] === choice));
  if (!c) throw new Error('Pick yes, no or abstain. Nothing was sent.');
  if (s === 'waiting') {
    if (choice !== 'no') throw new Error('Voting has ended: while a passed vote waits, you can only vote no. Nothing was sent.');
  } else if (s !== 'voting') throw new Error('Voting on this proposal has ended. Nothing was sent.');
  if (expect?.add !== undefined && BigInt(expect.add) !== add) throw new Error('The amount to lock is not the one you were shown. Nothing was sent.');
  if (add === 0n && (!ballot || ballot.locked === 0n)) throw new Error('Type how many tokens to lock: your vote counts the tokens you lock. Nothing was sent.');
  return c;
}

// ---------- sending ----------

/**
 * Checks and sends one action on the DAO wallet `contract`. action: 'propose' { form } | 'vote' { id, choice, amount }
 * | 'withdraw' { id } | 'pay' { id }. expect: what the person was shown (token, title, payment, amount to lock).
 * Returns { transactionId, blockNumber, rcUsed, proposal }.
 */
export async function sendAction({ provider, nodeUrl, signer, contract, network, action, form = {}, id, choice, amount = '0', expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (!ACTIONS[action]) throw new Error('Unknown action.');
  if (network === 'mainnet' && !MAINNET_READY) throw new Error(MAINNET_OFF);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const d = await readDaoWallet({ nodeUrl, provider, address: contract });
  if (!d.ok) throw new Error(`${d.reason} Nothing was sent.`);
  const info = d.info;
  const me = signer.getAddress();
  const now = await chainNow(provider);
  const base = { action, network, verified, allowUnverified, info, now, me, expect };
  let operations;
  if (action === 'propose') {
    checkAction(base);
    const payToken = String(form.payToken ?? '').trim();
    const payMeta = ADDRESS.test(payToken) ? await readTokenMeta(nodeUrl, provider, payToken).catch(() => undefined) : undefined;
    const { args, problems } = readProposeForm({ ...form, proposer: me }, info, payMeta, contract);
    if (problems.length) throw new Error(problems.join(' '));
    if (expect?.args && ['title', 'link', 'days', 'start_delay_hours', 'pay_token', 'pay_to', 'pay_amount'].some((k) => String(expect.args[k]) !== String(args[k]))) {
      throw new Error('This is not the payment you read (the token\'s answers changed?). Review it again. Nothing was sent.');
    }
    const meta = await readTokenMeta(nodeUrl, provider, info.token);
    operations = await buildProposeOperations(contract, args, { token: info.token, bond: info.proposalThreshold, approve: meta.approve });
    if (info.proposalThreshold > 0n) await assertNoAllowances(provider, contract, [info.token], { network });
  } else {
    const proposal = await readProposal({ provider, address: contract, id });
    if (action === 'pay') {
      const t = await readTreasury({ provider, address: contract, token: proposal.payToken });
      const payments = await readSpending({ provider, address: contract, token: proposal.payToken });
      checkAction({ ...base, proposal, treasury: t.treasury, payments });
      // a permission the address gave before set-up would let someone take the payment's token instead
      await assertNoAllowances(provider, contract, [...new Set([proposal.payToken, info.token])], { network });
      operations = await buildPayOperations(contract, { id: proposal.id });
    } else {
      const ballot = await readBallot({ provider, address: contract, id, voter: me });
      if (action === 'withdraw') {
        checkAction({ ...base, proposal, ballot });
        operations = await buildWithdrawOperations(contract, { id: proposal.id, voter: me });
      } else {
        const meta = await readTokenMeta(nodeUrl, provider, info.token);
        const text = String(amount ?? '').trim();
        const add = text === '' || text === '0' ? 0n : parseAmount(text, meta.decimals);
        const c = checkAction({ ...base, proposal, ballot, choice, add });
        operations = await buildVoteOperations(contract, { id: proposal.id, voter: me, choice: c, add, token: info.token, approve: meta.approve });
        // tokens going in must not be movable by an allowance the contract's address gave before it was sealed
        if (add > 0n) await assertNoAllowances(provider, contract, [info.token], { network });
        // a yes for a payment in a token the wallet's address may have given away is refused; a no always works
        if (c === 1 && proposal.payToken !== info.token) await assertNoAllowances(provider, contract, [proposal.payToken], { network });
      }
    }
  }
  const sent = await signAndSend({ provider, signer, chainId, network, payer: me, operations, waitMs, onStep });
  onStep('confirm');
  let proposal = null;
  if (action === 'propose') {
    const newest = await listProposals({ provider, address: contract, limit: 5 });
    proposal = newest.find((p) => p.proposer === me && p.title === String(form.title ?? '').trim()) ?? null;
  } else {
    proposal = await readProposal({ provider, address: contract, id });
  }
  return { ...sent, proposal };
}

/**
 * Whether an open DAO wallet's address has a block-producing key (mainnet only): 'found', 'none', 'unknown' (the node
 * gave no clear answer) or '' (not mainnet). A key registered before set-up can never be removed; VHP kept there is not safe.
 */
export async function blockKeyState({ provider, address, network, deps = {} }) {
  if (network !== 'mainnet') return '';
  try {
    return (await (deps.hasBlockKey ?? hasBlockKey)(provider, address)) ? 'found' : 'none';
  } catch {
    return 'unknown';
  }
}

/**
 * Puts a new DAO wallet on a chain from a NEW, empty account (its address becomes the DAO wallet's), with its rules.
 * The code must be a build this repo published. expect: the rules the person read. payerSigner (optional): your main
 * wallet, which pays the Mana, so no KOIN has to go to the new account first.
 * Returns { contract, transactionId, blockNumber, rcUsed, info }.
 */
export async function deployDaoWallet({ provider, nodeUrl, signer, payerSigner, bytecode, network, form, expect = null, verified = [], allowUnverified = false, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  if (network === 'mainnet' && !MAINNET_READY) throw new Error(MAINNET_OFF);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The DAO wallet code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const contract = signer.getAddress();
  const token = String(form?.token ?? '').trim();
  if (token === contract) throw new Error('The token that votes must be another contract, not the new DAO wallet. Nothing was sent.');
  const meta = ADDRESS.test(token) ? await readTokenMeta(nodeUrl, provider, token).catch(() => undefined) : undefined;
  const { args, problems } = readSetupForm(form ?? {}, meta);
  if (problems.length) throw new Error(problems.join(' '));
  if (expect && Object.keys(args).some((k) => String(expect[k]) !== String(args[k]))) {
    throw new Error('These are not the rules you read (the token\'s answers changed?). Review them again. Nothing was sent.');
  }
  const risky = unverifiedTokens([token], network, verified);
  if (risky.length && !allowUnverified) throw new Error(`${UNVERIFIED_RISK} Not verified: ${risky.join(', ')}. Nothing was sent.`);
  const state = await readContractState(nodeUrl, contract);
  if (state.exists) throw new Error('This address already has a contract. Make a NEW, empty account for the DAO wallet. Nothing was sent.');
  // A block-producing key registered on the address before set-up stays for good, and VHP kept there could be used with it.
  await assertNoBlockKey(provider, contract, { network, unclearIsFine: true });
  await checkSetupAccount(provider, contract, { network });
  const operations = await buildDeployOperations(contract, bytecode, args);
  const sent = await sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs, onStep });
  onStep('confirm');
  const c = await readDaoWallet({ nodeUrl, provider, address: contract });
  if (!c.ok) throw new Error(`Sent (transaction ${sent.transactionId}), but the DAO wallet does not read back as expected yet: ${c.reason}`);
  return { contract, ...sent, info: c.info };
}

export { ADDRESS, DAO_WALLET_ABI, ENTRY, MAINNET_CHAIN_ID, NETWORKS, UNVERIFIED_RISK, describeError, formatAmount, parseAmount, readTokenMeta, sha256Hex, unverifiedTokens };
