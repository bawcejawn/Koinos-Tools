// The picture book's Mana sponsor: set it up, read it, and build a sponsored claim. Works in the browser and
// Node.js. This file never sees a private key unless a signer object is passed in by the caller.
//
// Set up = ONE transaction from a NEW, empty wallet account (the sponsor's address), with two operations:
//   1. upload_contract: the template code (its SHA-256 must be a build this repo published), all three
//      "authorizes" switches on;
//   2. initialize: the KOIN contract, the owner (the only wallet that can take KOIN back out), the reward
//      tokens whose claims it pays for, and the Mana limits (min_rc, max_rc). Fixed forever.
// Then the owner sends it KOIN: its Mana comes from that KOIN and refills over about 5 days.
//
// A sponsored claim: one transaction, payer = the sponsor, payee = the reader, one operation = claim on a
// reward token for the reader's own wallet, Mana limit between min_rc and max_rc. The reader signs it; they
// need no KOIN. The sponsor's contract refuses to pay for anything else, and for claims that would fail.

import { Contract, Serializer, Transaction, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances } from '../../allowances/src/sealed.js';
import {
  checkHeader, checkNetwork, checkSetupProof, checkedSigner, refuser, sha256Hex, signAndSend, MAINNET_CHAIN_ID,
} from '../../token-lock/src/lock.js';
import { ENTRY, BOOK_SPONSOR_ABI } from './abi.js';
import { REWARD_TOKEN_ABI } from '../../book-rewards/src/abi.js';
import { readRewardToken } from '../../book-rewards/src/rewards.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const TEMPLATE = 'koinos-tools-book-sponsor/1';
// SHA-256 of every sponsor build this repo published -> template. Keep old ones once used on mainnet.
export const TEMPLATE_CODE = Object.freeze({
  'fdc1ebd4d9eee6c9d393656f0996cf88fb18b03f7aea86cb8d481a8a37201611': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const DROP_ID = /^[a-z0-9-]{1,24}$/;
export const MAX_TOKENS = 10;
export const MAINNET_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const CLAIM_ENTRY = 0xdd1b3c31;
// A BUN claim used about 2.4 million Mana on a local chain, and the costliest claim there can be (a holders-only
// airdrop of a token with 10 airdrops, longest ids and names) about 3.3 million (stress test in the e2e). min_rc
// must leave room for the biggest claim the sponsor accepts, so a claim never runs out of Mana and fails at its
// cost; Mana prices also move with the chain's resource use. So the floor is twice the costliest claim.
export const MIN_RC_FLOOR = 7_000_000n;
// On mainnet a book claim costs about 1.4-1.6 KOIN of Mana (2026-12-08: ~2.8-3.1M compute units at 48 rc each, the
// sponsor's own checks included; measured in tools/book-sponsor/e2e and priced at mainnet's resource costs). A
// mainnet sponsor must allow at least this, or every claim runs out of Mana and fails at the sponsor's cost.
// The book (site/book/real.js MAINNET.minRc) asks for the same.
export const MAINNET_MIN_RC = 250_000_000n;

const sponsorContract = (address, provider, signer) => new Contract({ id: address, abi: BOOK_SPONSOR_ABI, provider, signer });
const big = (v) => BigInt(v ?? 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const units = (v, what) => {
  if (typeof v === 'bigint' && v >= 0n) return v;
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return BigInt(v);
  throw new Error(`${what}: a whole number (like 5000000n or "5000000").`);
};

/** Checks a sponsor's settings before set up. Throws in plain words. Returns the cleaned settings. */
export function checkSettings({ koin, owner, tokens, min_rc, max_rc } = {}, { sponsor, network } = {}) {
  if (!ADDRESS.test(String(koin ?? ''))) throw new Error('KOIN: the KOIN contract\'s address.');
  if (!ADDRESS.test(String(owner ?? ''))) throw new Error('Owner: a Koinos wallet address.');
  if (sponsor && owner === sponsor) throw new Error('Owner: use your own wallet, not the sponsor\'s new account.');
  if (owner === koin) throw new Error('Owner: a wallet, not the KOIN contract.');
  if (!Array.isArray(tokens) || tokens.length < 1 || tokens.length > MAX_TOKENS) throw new Error('Tokens: 1 to 10 reward token addresses.');
  const seen = new Set();
  for (const t of tokens) {
    if (!ADDRESS.test(String(t))) throw new Error(`Tokens: "${t}" is not a Koinos address.`);
    if (t === koin || t === owner || (sponsor && t === sponsor)) throw new Error('Tokens: list the reward tokens only.');
    if (seen.has(t)) throw new Error(`Tokens: ${t} is listed twice.`);
    seen.add(t);
  }
  const min = units(min_rc, 'min_rc');
  const max = units(max_rc, 'max_rc');
  if (min <= 0n || min > max || max >= 2n ** 64n) throw new Error('Mana limits: 0 < min_rc <= max_rc.');
  if (min < MIN_RC_FLOOR) throw new Error(`Mana limits: min_rc must be at least ${MIN_RC_FLOOR}, or a claim could run out of Mana and fail at the sponsor's cost.`);
  if (network === 'mainnet' && min < MAINNET_MIN_RC) throw new Error('Mana limits: on mainnet a claim costs about 1.6 KOIN of Mana, so "at least" must be 2.5 KOIN or more. Nothing was sent.');
  return { koin, owner, tokens: [...tokens], min_rc: min, max_rc: max };
}

/** The two set-up operations. */
export async function buildSetupOperations({ wallet, bytecode, settings }) {
  if (!ADDRESS.test(String(wallet))) throw new Error('Pick the new sponsor account.');
  const s = checkSettings(settings, { sponsor: wallet });
  const upload = {
    upload_contract: {
      contract_id: wallet,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(BOOK_SPONSOR_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await sponsorContract(wallet).functions.initialize(
    { koin: s.koin, owner: s.owner, tokens: s.tokens, min_rc: String(s.min_rc), max_rc: String(s.max_rc) }, { onlyOperation: true },
  );
  return [upload, operation];
}

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the sponsor address. */
export function verifySetupTransaction(tx, { wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== wallet) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the sponsor');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

/** Plain info from the chain's answer. */
export function normalizeInfo(r = {}) {
  return {
    template: r.template ?? '', koin: r.koin ?? '', owner: r.owner ?? '', tokens: [...(r.tokens ?? [])],
    minRc: big(r.min_rc), maxRc: big(r.max_rc), setupTransaction: r.setup_transaction ?? '', setupHeight: big(r.setup_height),
  };
}

/** True when a sponsor read from the chain has exactly these (checked) settings. */
export function matchesSettings(info, want) {
  return Boolean(info) && info.koin === want.koin && info.owner === want.owner && same(info.tokens, want.tokens) &&
    info.minRc === want.min_rc && info.maxRc === want.max_rc;
}

/** The first address in tokens that is not a proven, sealed Koinos Tools reward token (or null). */
export async function firstUnprovenToken({ provider, nodeUrl }, tokens) {
  for (const t of tokens) {
    const r = await readRewardToken({ provider, nodeUrl }, t);
    if (!r.knownTemplate || !r.sealed || !r.proven) return t;
  }
  return null;
}

/**
 * Reads a sponsor: { exists, isSponsor, knownTemplate, codeSha256, sealed, proven, info, reason }.
 * Use it only when knownTemplate, sealed and proven are all true.
 */
export async function readSponsor({ provider, nodeUrl }, address) {
  if (!ADDRESS.test(String(address))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isSponsor: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a book sponsor published by Koinos Tools.' };
  const { result } = await sponsorContract(address, provider).functions.get_sponsor_info({});
  const info = normalizeInfo(result);
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This sponsor is not set up yet.' };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, address, info, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it.` };
  const bad = await firstUnprovenToken({ provider, nodeUrl }, info.tokens);
  if (bad) return { ...base, info, reason: `It pays for ${bad}, which is not a checked Koinos Tools reward token. Do not use it.` };
  return { ...base, proven: true, info };
}

/**
 * Sets up a new sponsor. signer is a NEW, empty wallet account (it signs and pays the set-up's Mana; after
 * this its key can do nothing for the sponsor). On mainnet, settings.koin must be the real KOIN contract.
 */
export async function setupSponsor({ provider, nodeUrl, signer, bytecode, settings, network, extraTokens = [], waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const wallet = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const want = checkSettings(settings, { sponsor: wallet, network: isMainnetChainId(chainId) ? 'mainnet' : network });
  if (isMainnetChainId(chainId) && want.koin !== MAINNET_KOIN) throw new Error(`On mainnet, KOIN is ${MAINNET_KOIN}. Nothing was sent.`);
  const bad = await firstUnprovenToken({ provider, nodeUrl }, want.tokens);
  if (bad) throw new Error(`${bad} is not a checked Koinos Tools reward token. Set up BUN and FLOUR first, and list only them. Nothing was sent.`);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The sponsor code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const state = await readContractState(nodeUrl, wallet);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the sponsor, and pick it. Nothing was sent.');
  const allowances = await checkAccountAllowances(provider, wallet, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s). Create a NEW account in Kondor for the sponsor. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(await buildSetupOperations({ wallet, bytecode, settings: want })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { wallet, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: wallet } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readSponsor({ provider, nodeUrl }, wallet);
  if (!read.isSponsor || !read.sealed || !read.proven || read.notSetUp || !matchesSettings(read.info, want)) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the sponsor does not read back as expected yet. Check it again in a minute.`);
  }
  return { wallet, ...sent, read };
}

/** Would the sponsor pay for this claim right now? (Asks the sponsor contract, which asks the token.) */
export async function wouldSponsor(provider, sponsor, { token, account, drop }) {
  for (const [v, what] of [[sponsor, 'Sponsor'], [token, 'Token'], [account, 'Wallet']]) {
    if (!ADDRESS.test(String(v))) throw new Error(`${what}: not a Koinos address.`);
  }
  if (!DROP_ID.test(String(drop))) throw new Error('Airdrop: unknown id.');
  const { result } = await sponsorContract(sponsor, provider).functions.would_sponsor({ token, account, drop });
  return Boolean(result?.value);
}

/**
 * A claim the sponsor pays for. Returns a koilib Transaction (not signed): the reader's wallet signs it
 * (signer.signTransaction), then send it. rcLimit must be within the sponsor's min_rc..max_rc.
 */
export async function buildSponsoredClaim({ provider, sponsor, token, account, drop, rcLimit, chainId, signer }) {
  for (const [v, what] of [[sponsor, 'Sponsor'], [token, 'Token'], [account, 'Wallet']]) {
    if (!ADDRESS.test(String(v))) throw new Error(`${what}: not a Koinos address.`);
  }
  if (!DROP_ID.test(String(drop))) throw new Error('Airdrop: unknown id.');
  if (sponsor === account) throw new Error('The sponsor can not claim.');
  const rc = units(rcLimit, 'rcLimit');
  if (provider) {
    const { result } = await sponsorContract(sponsor, provider).functions.get_sponsor_info({});
    const info = normalizeInfo(result);
    if (!info.template) throw new Error('That sponsor is not set up.');
    if (rc < info.minRc || rc > info.maxRc) throw new Error(`rcLimit: the sponsor pays between ${info.minRc} and ${info.maxRc}.`);
  }
  const { operation } = await new Contract({ id: token, abi: REWARD_TOKEN_ABI }).functions.claim({ account, drop }, { onlyOperation: true });
  const tx = new Transaction({ provider, signer, options: { payer: sponsor, payee: account, rcLimit: String(rc), ...(chainId && { chainId }) } });
  await tx.pushOperation(operation);
  return tx;
}

/**
 * Throws unless tx is a sponsored claim exactly as built (check before and after the wallet signs).
 * expect: { sponsor, token, account, drop, rcLimit?, chainId?, signed? (true after signing: exactly one signature) }.
 */
export async function verifySponsoredClaim(tx, { sponsor, token, account, drop, rcLimit, chainId, signed = false }) {
  const h = tx?.header ?? {};
  if (h.payer !== sponsor) refuser('another account pays for it');
  if (h.payee !== account) refuser('it uses another wallet');
  if (rcLimit !== undefined && String(h.rc_limit) !== String(rcLimit)) refuser('its Mana limit was changed');
  if (chainId !== undefined && h.chain_id !== chainId) refuser('it is for another chain');
  const ops = tx?.operations ?? [];
  if (ops.length !== 1 || Object.keys(ops[0]).length !== 1) refuser('it must be exactly one claim');
  const c = ops[0].call_contract;
  if (!c || c.contract_id !== token || Number(c.entry_point) !== CLAIM_ENTRY) refuser('it is not a claim on this token');
  let args;
  try {
    args = await new Serializer(REWARD_TOKEN_ABI.koilib_types).deserialize(c.args, 'token.claim_args');
  } catch {
    refuser('its claim can not be read');
  }
  if (args?.account !== account || args?.drop !== drop) refuser('it claims something else');
  if (signed && (tx.signatures ?? []).length !== 1) refuser('it must carry exactly one signature, the reader\'s');
}

/**
 * The owner takes KOIN back out of a sponsor (to move it to a new sponsor, for example). Signed and paid by the
 * owner's own wallet (signer = owner). value in satoshi (1 KOIN = 100000000). Reads the sponsor first: it must be a
 * proven book sponsor whose owner is the signer, holding at least value KOIN. Returns what signAndSend returns.
 */
export async function withdrawFromSponsor({ provider, nodeUrl, signer, sponsor, to, value, network, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  const owner = signer.getAddress();
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const read = await readSponsor({ provider, nodeUrl }, sponsor);
  if (!read.isSponsor || !read.proven || read.notSetUp) throw new Error(`${read.reason ?? 'That is not a book sponsor.'} Nothing was sent.`);
  if (isMainnetChainId(chainId) && read.info.koin !== MAINNET_KOIN) throw new Error('This sponsor does not use the real KOIN contract. Nothing was sent.');
  if (read.info.owner !== owner) throw new Error(`Only the sponsor's owner (${read.info.owner}) can take KOIN out. Pick that wallet. Nothing was sent.`);
  if (!ADDRESS.test(String(to)) || to === sponsor) throw new Error('To: a wallet address (not the sponsor itself). Nothing was sent.');
  const v = units(value, 'value');
  if (v <= 0n) throw new Error('Take out more than 0 KOIN. Nothing was sent.');
  const { result } = await new Contract({ id: read.info.koin, abi: REWARD_TOKEN_ABI, provider }).functions.balance_of({ owner: sponsor });
  const has = big(result?.value);
  if (v > has) throw new Error(`The sponsor holds only ${has} (in 1/100000000 KOIN). Nothing was sent.`);
  const operations = JSON.parse(JSON.stringify([await buildWithdraw({ sponsor, to, value: v })]));
  const verify = (tx, extra) => verifyWithdrawTransaction(tx, { owner, sponsor, operations }, { chainId, network, ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: owner } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  return signAndSend(transaction, verify, onStep, waitMs);
}

/** Throws unless tx is the owner's one withdraw call on this sponsor, exactly as built. */
export function verifyWithdrawTransaction(tx, { owner, sponsor, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, owner, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1 || Object.keys(ops[0] ?? {}).length !== 1) refuser('it must be exactly one withdraw');
  const c = ops[0].call_contract;
  if (!c || c.contract_id !== sponsor || Number(c.entry_point) !== ENTRY.withdraw) refuser('it is not a withdraw on this sponsor');
  if (!same(ops, operations)) refuser('the operations were changed');
}

/** The owner's withdraw operation (signed in the owner's own wallet). */
export async function buildWithdraw({ sponsor, to, value }) {
  if (!ADDRESS.test(String(sponsor))) throw new Error('Sponsor: not a Koinos address.');
  if (!ADDRESS.test(String(to))) throw new Error('To: not a Koinos address.');
  const v = units(value, 'value');
  if (v <= 0n) throw new Error('Withdraw more than 0.');
  const { operation } = await sponsorContract(sponsor).functions.withdraw({ to, value: String(v) }, { onlyOperation: true });
  return operation;
}

export { ENTRY, BOOK_SPONSOR_ABI };
