// The picture book's reward tokens (BUN, FLOUR): set one up, read it, and build a claim. Signed in the
// person's own wallet (Kondor) or, in the book, the reader's guest wallet: this file never sees a private key
// unless a signer object is passed in by the caller. Works in the browser and Node.js.
//
// Set up = ONE transaction from a NEW, empty wallet account, with two operations:
//   1. upload_contract: the template code (its SHA-256 must be a build this repo published), with all three
//      "authorizes" switches on, so the contract decides everything done in that address's name;
//   2. initialize: name, symbol, decimals and the airdrops, fixed forever. After this the token refuses
//      everything in its own name, so that account's key is useless (and any KOIN left on it stays there:
//      send that account only what the set-up's Mana needs).
// A claim is one call from the reader's wallet: claim { account, drop }. Each wallet claims each airdrop once.

import { Contract, Transaction, utils } from 'koilib';
import { readContractState } from '../../wallet-scanner/src/scanner.js';
import { checkAccountAllowances } from '../../allowances/src/sealed.js';
import {
  checkHeader, checkNetwork, checkSetupProof, checkedSigner, refuser, sha256Hex, signAndSend,
} from '../../token-lock/src/lock.js';
import { ENTRY, REWARD_TOKEN_ABI } from './abi.js';

export const TEMPLATE = 'koinos-tools-reward-token/1';
// SHA-256 of every reward token build this repo published -> template. Keep old ones once used on mainnet.
export const TEMPLATE_CODE = Object.freeze({
  '3083ff7b5bd4948d29e6c17755e00d091def3985fb4e75cd80073938080d451b': TEMPLATE,
});
export const TEMPLATE_SHA256 = Object.keys(TEMPLATE_CODE).at(-1);
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const DROP_ID = /^[a-z0-9-]{1,24}$/;
export const MAX_DROPS = 10;
const E8 = 10n ** 8n;

// The book's two tokens and their airdrops (amounts in whole coins, 8 decimals). Carl, 2026-12-06: no
// fixed supply; coins are made only when readers claim; much less FLOUR than BUN; each wallet claims once.
export const BOOK_TOKENS = Object.freeze({
  BUN: {
    name: 'Bun Coin', symbol: 'BUN', decimals: 8,
    drops: [
      { id: 'welcome', amount: 100n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'holders', amount: 50n * E8, needs_balance: 1n * E8, max_claims: 0n },
      // Chapter bonuses (site/book/ledger.js CHAPTER_BONUS): the book offers each one when a reader finishes
      // that chapter. Airdrops are fixed forever at set up, so they are listed here before BUN goes to mainnet.
      { id: 'bonus-first-coins', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'bonus-safe', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'bonus-friends', amount: 10n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'bonus-your-coin', amount: 20n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'bonus-night', amount: 30n * E8, needs_balance: 0n, max_claims: 0n },
    ],
  },
  FLOUR: {
    name: 'Flour', symbol: 'FLOUR', decimals: 8,
    drops: [
      { id: 'market', amount: 20n * E8, needs_balance: 0n, max_claims: 0n },
      { id: 'bonus-market', amount: 2n * E8, needs_balance: 0n, max_claims: 0n },
    ],
  },
});

const tokenContract = (address, provider, signer) => new Contract({ id: address, abi: REWARD_TOKEN_ABI, provider, signer });
const big = (v) => BigInt(v ?? 0);
// A whole number of the smallest unit: a bigint, or a string of digits. Anything else is refused in plain words.
const units = (v, what) => {
  if (typeof v === 'bigint') {
    if (v < 0n) throw new Error(`${what}: must not be below 0.`);
    return v;
  }
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return BigInt(v);
  throw new Error(`${what}: a whole number of the smallest unit (like 100n or "100").`);
};
const U64 = 2n ** 64n;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Checks a token's settings before set up. Throws in plain words. Returns the cleaned settings. */
export function checkSettings({ name, symbol, decimals = 8, drops } = {}) {
  const n = String(name ?? '').trim();
  if (!/^[\x20-\x7e]{1,32}$/.test(n)) throw new Error('Name: 1 to 32 plain letters, numbers, spaces or signs.');
  const s = String(symbol ?? '').trim();
  if (!/^[A-Z0-9]{1,10}$/.test(s)) throw new Error('Symbol: 1 to 10 capital letters A-Z or numbers.');
  const d = decimals;
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 18) throw new Error('Decimals: a whole number from 0 to 18.');
  if (!Array.isArray(drops) || drops.length < 1 || drops.length > MAX_DROPS) throw new Error('A reward token has 1 to 10 airdrops.');
  const ids = new Set();
  const clean = drops.map((x, i) => {
    const id = String(x?.id ?? '');
    if (!DROP_ID.test(id)) throw new Error(`Airdrop ${i + 1}: id is 1 to 24 of a-z, 0-9 and -.`);
    if (ids.has(id)) throw new Error(`Airdrop ${i + 1}: the id "${id}" is used twice.`);
    ids.add(id);
    const amount = units(x.amount, `Airdrop ${id} amount`);
    if (amount <= 0n || amount >= U64) throw new Error(`Airdrop ${id}: the amount must be more than 0.`);
    const needs = units(x.needs_balance ?? 0n, `Airdrop ${id} needs_balance`);
    const max = units(x.max_claims ?? 0n, `Airdrop ${id} max_claims`);
    if (needs >= U64 || max >= U64) throw new Error(`Airdrop ${id}: a limit is too big.`);
    return { id, amount, needs_balance: needs, max_claims: max };
  });
  return { name: n, symbol: s, decimals: d, drops: clean };
}

const dropArg = (d) => ({ id: d.id, amount: String(d.amount), needs_balance: String(d.needs_balance), max_claims: String(d.max_claims), claims: '0' });

/** The two set-up operations. */
export async function buildSetupOperations({ wallet, bytecode, settings }) {
  if (!ADDRESS.test(String(wallet))) throw new Error('Pick the new token account.');
  const s = checkSettings(settings);
  const upload = {
    upload_contract: {
      contract_id: wallet,
      bytecode: utils.encodeBase64url(bytecode),
      abi: JSON.stringify(REWARD_TOKEN_ABI),
      authorizes_call_contract: true,
      authorizes_transaction_application: true,
      authorizes_upload_contract: true,
    },
  };
  const { operation } = await tokenContract(wallet).functions.initialize(
    { name: s.name, symbol: s.symbol, decimals: s.decimals, drops: s.drops.map(dropArg) }, { onlyOperation: true },
  );
  return [upload, operation];
}

/** Throws unless tx is exactly the set-up that was built: upload + initialize, paid by the token address. */
export function verifySetupTransaction(tx, { wallet, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, wallet, expect, refuser);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 2) refuser('it must have exactly two operations: upload and set up');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== wallet) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the token');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

/** Plain info from the chain's answer. */
export function normalizeInfo(r = {}) {
  return {
    template: r.template ?? '', name: r.name ?? '', symbol: r.symbol ?? '', decimals: Number(r.decimals ?? 0),
    drops: (r.drops ?? []).map((d) => ({ id: d.id ?? '', amount: big(d.amount), needsBalance: big(d.needs_balance), maxClaims: big(d.max_claims), claims: big(d.claims) })),
    setupTransaction: r.setup_transaction ?? '', setupHeight: big(r.setup_height),
  };
}

/**
 * Reads a reward token: { exists, isRewardToken, knownTemplate, codeSha256, sealed, proven, info, reason }.
 * Use it only when knownTemplate, sealed and proven are all true.
 */
export async function readRewardToken({ provider, nodeUrl }, address) {
  if (!ADDRESS.test(String(address))) return { exists: false, reason: 'That is not a Koinos address.' };
  const state = await readContractState(nodeUrl, address);
  if (!state.exists) return { exists: false, reason: 'No contract at this address.' };
  const knownTemplate = TEMPLATE_CODE[state.codeSha256] ?? null;
  const sealed = Boolean(state.flags?.call && state.flags?.transaction && state.flags?.upload);
  const base = { exists: true, isRewardToken: Boolean(knownTemplate), knownTemplate, codeSha256: state.codeSha256, sealed, proven: false };
  if (!knownTemplate) return { ...base, reason: 'This contract\'s code is not a reward token published by Koinos Tools.' };
  const { result } = await tokenContract(address, provider).functions.get_reward_info({});
  const info = normalizeInfo(result);
  if (!info.template) return { ...base, notSetUp: true, info, reason: 'This reward token is not set up yet.' };
  if (!sealed) return { ...base, info, reason: 'It was uploaded with a safety switch off: its key could still act for it.' };
  let proof;
  try {
    proof = await checkSetupProof(provider, address, info, { initializeEntry: ENTRY.initialize, codes: TEMPLATE_CODE });
  } catch (e) {
    proof = { ok: false, reason: `Its set-up could not be checked on this node (${e.message}).` };
  }
  if (!proof.ok) return { ...base, info, reason: `${proof.reason} Do not use it: it may hold fake balances.` };
  return { ...base, proven: true, info };
}

/**
 * Sets up a new reward token. signer is a NEW, empty wallet account (it signs and pays the Mana; after this its
 * key can do nothing for the token). Refused when the account has given token allowances.
 */
export async function setupRewardToken({ provider, nodeUrl, signer, bytecode, settings, network, extraTokens = [], waitMs = 90_000, onStep = () => {}, payer }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const wallet = signer.getAddress();
  // payer (optional): another account (the owner's main wallet) pays the set-up's Mana, so no KOIN has to sit on the
  // token's address, where it would stay forever. The signer must then sign for both (the token account, then payer).
  if (payer !== undefined && (!ADDRESS.test(String(payer)) || payer === wallet)) throw new Error('The paying wallet must be another account than the token. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (!TEMPLATE_CODE[sha]) throw new Error(`The reward token code is not a build published by Koinos Tools (fingerprint ${sha.slice(0, 12)}…). Nothing was sent.`);
  const state = await readContractState(nodeUrl, wallet);
  if (state.exists) throw new Error('This address already has a contract. Create a NEW, empty account in Kondor for the token, and pick it. Nothing was sent.');
  const allowances = await checkAccountAllowances(provider, wallet, { network, extraTokens });
  if (allowances.rows.length) throw new Error(`This account has given ${allowances.rows.length} token allowance(s). Create a NEW account in Kondor for the token. Nothing was sent.`);
  if (!allowances.complete) throw new Error('Could not check this account for token allowances on this node. Try again, or use a node with account history. Nothing was sent.');
  const operations = JSON.parse(JSON.stringify(await buildSetupOperations({ wallet, bytecode, settings })));
  const verify = (tx, extra) => verifySetupTransaction(tx, { wallet, operations }, { chainId, network, ...(payer ? { payer } : {}), ...extra });
  const transaction = new Transaction({ signer: checkedSigner(signer, (tx) => verify(tx, {})), provider, options: { chainId, payer: payer ?? wallet, ...(payer ? { payee: wallet } : {}) } });
  for (const o of operations) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  const sent = await signAndSend(transaction, verify, onStep, waitMs);
  onStep('confirm');
  const read = await readRewardToken({ provider, nodeUrl }, wallet);
  const want = checkSettings(settings);
  if (!read.isRewardToken || !read.sealed || !read.proven || read.notSetUp || !matchesSettings(read.info, want)) {
    throw new Error(`Sent (transaction ${sent.transactionId}), but the token does not read back as expected yet. Check it again in a minute.`);
  }
  return { wallet, ...sent, read };
}

/** True when a token read from the chain has exactly these (checked) settings and no claims yet counted wrong. */
export function matchesSettings(info, want) {
  if (!info || info.name !== want.name || info.symbol !== want.symbol || info.decimals !== want.decimals) return false;
  if (info.drops.length !== want.drops.length) return false;
  return want.drops.every((d, i) => {
    const got = info.drops[i];
    return got.id === d.id && got.amount === d.amount && got.needsBalance === d.needs_balance && got.maxClaims === d.max_claims;
  });
}

/** The claim operation for a reader's wallet. */
export async function buildClaim({ token, account, drop }) {
  if (!ADDRESS.test(String(token))) throw new Error('Token: not a Koinos address.');
  if (!ADDRESS.test(String(account))) throw new Error('Wallet: not a Koinos address.');
  if (!DROP_ID.test(String(drop))) throw new Error('Airdrop: unknown id.');
  const { operation } = await tokenContract(token).functions.claim({ account, drop }, { onlyOperation: true });
  return operation;
}

/** Has this wallet claimed this airdrop? */
export async function hasClaimed(provider, token, account, drop) {
  if (!ADDRESS.test(String(token))) throw new Error('Token: not a Koinos address.');
  if (!ADDRESS.test(String(account))) throw new Error('Wallet: not a Koinos address.');
  if (!DROP_ID.test(String(drop))) throw new Error('Airdrop: unknown id.');
  const { result } = await tokenContract(token, provider).functions.has_claimed({ account, drop });
  return Boolean(result?.value);
}

export { ENTRY, REWARD_TOKEN_ABI };
