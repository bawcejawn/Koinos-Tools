// Airdrop claims: build the operations the page asks the wallet to sign, read airdrops and claims, and
// say in plain words what an airdrop's end date means. Works in Node and in the browser (koilib).
// Nothing here signs or sends: the page hands the operations to the person's own wallet.
//
// The contract (tools/airdrop-claims/contract) keeps the whole list on chain, so anyone can look up
// every claim waiting for an address with nothing else to download.

import { Contract, utils } from 'koilib';
import { CLAIMS_ABI } from './abi.js';
import { readContractState } from '../../upgrade-transparency/src/upgrades.js';

export const TEMPLATE = 'koinos-tools-airdrop-claims/1';
// SHA-256 of contract/build/airdrop-claims.wasm (= contract/wasm.sha256; a test keeps them equal).
export const CLAIMS_SHA256 = '60e2eea02823fc7d8441adef08108901013652e43ad599c0d57608c82e49494e';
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
export function checkRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) refuse('The list is empty.');
  if (rows.length > LIMITS.recipients) refuse(`At most ${LIMITS.recipients} addresses.`);
  const seen = new Set();
  for (const r of rows) {
    if (!isAddress(r.address)) refuse(`Not a Koinos address: ${r.address}`);
    if (seen.has(r.address)) refuse(`${r.address} is in the list twice.`);
    seen.add(r.address);
    if (big(r.amount) <= 0n) refuse(`${r.address}: the amount must be more than 0.`);
  }
  return rows.reduce((s, r) => s + big(r.amount), 0n);
}

async function op(contract, name, args) {
  const { operation } = await contract.functions[name](args, { onlyOperation: true });
  return operation;
}

/**
 * The transactions for a whole claim airdrop, in order. Each is a list of operations.
 *  1. send the total to the claims contract + create (+ the first addresses when the id is known)
 *  2.. more addresses, LIMITS.perTransaction calls of LIMITS.perCall each
 *  last: open (in the last address transaction).
 * nextId: get_info.next_id read just before. create must get exactly this number (expected_id), or the
 * whole first transaction is refused and nothing moves: the plan can never add to another airdrop.
 */
export async function planClaimTransactions({ contract: claimsId, token, creator, rows, expires = 0, title = '', nextId }) {
  if (!isAddress(token)) refuse('The token is not a Koinos address.');
  if (!isAddress(creator)) refuse('Your wallet address is not a Koinos address.');
  if (token === claimsId || creator === claimsId) refuse('The token and your wallet must not be the claims contract.');
  const total = checkRows(rows);
  if (rows.some((r) => r.address === claimsId)) refuse('The claims contract can not be in the list.');
  checkTitle(title);
  const c = claimsContract(claimsId);
  const tokenContract = new Contract({ id: token, abi: utils.tokenAbi });
  const id = big(nextId);
  if (id <= 0n) refuse('Read the next airdrop number first.');
  const first = [
    await op(tokenContract, 'transfer', { from: creator, to: claimsId, value: total.toString() }),
    await op(c, 'create', { creator, token, total: total.toString(), expires: String(expires), title, expected_id: id.toString() }),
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

export const claimOperation = (claimsId, id, address) => op(claimsContract(claimsId), 'claim', { id: String(id), address });
export const cancelOperation = (claimsId, id) => op(claimsContract(claimsId), 'cancel', { id: String(id) });
export const openOperation = (claimsId, id) => op(claimsContract(claimsId), 'open', { id: String(id) });
export const burnExpiredOperation = (claimsId, id) => op(claimsContract(claimsId), 'burn_expired', { id: String(id) });

/**
 * The one-time upload of the shared contract (Carl does this on mainnet himself). All three "authorizes"
 * switches are on, so the contract's own authorize() decides, and it says no to new code forever.
 */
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
});

export async function readInfo(provider, claimsId) {
  const { result = {} } = await claimsContract(claimsId, provider).functions.get_info({});
  return { template: result.template ?? '', codeLocked: result.code_locked === true, nextId: big(result.next_id) };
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
 * The claims contract must be exactly the build this repo publishes, uploaded with all three
 * "authorizes" switches on (so its code can never change). Read from the chain, not from the contract.
 */
export async function checkClaimsContract(url, claimsId, provider, options = {}) {
  const state = await readContractState(url, claimsId, options);
  if (!state?.exists) refuse('There is no contract at that claims address.');
  if (state.codeSha256 !== CLAIMS_SHA256) refuse('That address does not run the claims contract this site publishes. Nothing was done.');
  if (!(state.flags?.call && state.flags?.transaction && state.flags?.upload)) refuse('That claims contract was not uploaded with its code locked. Nothing was done.');
  const info = await readInfo(provider, claimsId);
  if (info.template !== TEMPLATE || !info.codeLocked) refuse('That claims contract does not say it is locked. Nothing was done.');
  return info;
}

/** Plain words for one claim: what the person can do now. nowMs = chain head time. */
export function describeClaim({ campaign: c, amount, claimed }, nowMs) {
  const ended = c.expires !== 0 && nowMs >= c.expires;
  let state;
  if (claimed) state = 'claimed';
  else if (c.status === 'cancelled') state = 'cancelled';
  else if (c.status !== 'open') state = 'not-open';
  else if (ended) state = 'ended';
  else state = 'ready';
  return { state, ended, amount, expiry: describeExpiry(c, nowMs) };
}

/** What happens to unclaimed tokens, in one sentence for the page. */
export function describeExpiry(c, nowMs) {
  if (c.status === 'draft') return { kind: 'draft', text: 'Being set up: until it opens, the sender can still cancel it and get the tokens back.' };
  if (c.status === 'cancelled') return { kind: 'cancelled', text: 'Cancelled before it opened: the tokens went back to the sender.' };
  if (c.expires === 0) return { kind: 'never', text: 'Never ends: unclaimed tokens stay claimable forever.' };
  const when = new Date(c.expires).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (nowMs >= c.expires) {
    return c.burned > 0n
      ? { kind: 'burned', text: `Ended ${when}. Unclaimed tokens were burned (destroyed for good).` }
      : { kind: 'ended', text: `Ended ${when}. The claims contract can never move the unclaimed tokens again, only burn them (if the token can burn).` };
  }
  return { kind: 'ends', text: `Ends ${when}. After that, the claims contract keeps the unclaimed tokens locked for good or burns them: they never go back to the sender.` };
}

