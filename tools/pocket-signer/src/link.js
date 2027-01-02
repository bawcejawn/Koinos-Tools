// Pocket Signer's link with Koinos Tools pages (the "Connect wallet" menu, Carl 2026-12-08: "use it with every
// tool"). A Koinos Tools page opens Pocket Signer in its own tab or window; the two talk only with postMessage.
// The key never leaves Pocket Signer's site: a page gets the public address the person chose to share, and a
// signed transaction after the person checked it in Pocket Signer's own "Check before you sign" box and pressed Sign.
//
// This file holds the rules both sides follow, so they can be tested without a browser.

import { Transaction, utils } from 'koilib';
import { checkIntegrity } from '../../tx-explainer/src/explain.js';
import { ADDRESS, SaidHere } from './pocket.js';
import { sameChainId } from '../../kit/src/chain-id.js';

/** Every message carries this, so other messages a window gets are ignored. */
export const PROTOCOL = 'pocket-signer/1';

/**
 * The only sites that may use Pocket Signer from another tab: Koinos Tools (koinos-tools.pages.dev), and Carl's own
 * A Few Pools and Knode Games (Carl, 2026-12-09). Exact origins: https only, no other subdomain (so not a Cloudflare
 * preview copy such as <hash>.koinos-tools.pages.dev). The old https://bawcejawn.github.io is gone on purpose
 * (2026-12-10, GitHub suspended that account): if the name were ever freed, a stranger's pages there must not count.
 */
export const APP_ORIGINS = Object.freeze([
  'https://koinos-tools.pages.dev',
  'https://afewpools.com',
  'https://www.afewpools.com',
  'https://knodegames.com',
  'https://www.knodegames.com',
  'https://knodegames-new.bawcejawn.workers.dev', // the new Knode Games while it is tested: take it out after the switch
]);

/** The name Pocket Signer shows for a site that may use it. */
export function siteName(origin) {
  if (origin === 'https://koinos-tools.pages.dev') return 'Koinos Tools';
  if (/^https:\/\/(www\.)?afewpools\.com$/.test(origin)) return 'A Few Pools';
  if (/^https:\/\/(www\.)?knodegames\.com$/.test(origin)) return 'Knode Games';
  if (origin === 'https://knodegames-new.bawcejawn.workers.dev') return 'Knode Games (test address)';
  return 'A test page on this computer';
}

/** Pocket Signer's own site, where Koinos Tools pages open it. */
export const POCKET_ORIGIN = 'https://pocket-signer.pages.dev';

/** The most a page may ask to sign at once: a whole transaction, as JSON. */
export const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_OPERATIONS = 20;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * The kinds of action a page may ask Pocket Signer to sign: contract calls only. Uploading code to an account hands
 * that account to the code, so a linked page can never ask for it (A Few Pools review, 2026-12-09): set up contracts
 * with Kondor.
 */
export const ACTION_KINDS = Object.freeze(['call_contract']);

/** A page on this computer (the tests): http on localhost or 127.0.0.1, any port. */
export function isLocalOrigin(origin) {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(String(origin ?? ''));
}

/**
 * May a page at `origin` use Pocket Signer? Koinos Tools only. A page on this computer only when Pocket Signer
 * itself runs on this computer (testAllowed), so the real site never answers a local page.
 */
export function appAllowed(origin, { testAllowed = false } = {}) {
  if (APP_ORIGINS.includes(origin)) return true;
  return testAllowed && isLocalOrigin(origin);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A message of ours, of one of `types`, as a plain copy; null for anything else. */
export function readMessage(data, types) {
  if (!isObject(data) || data.protocol !== PROTOCOL || !types.includes(data.type)) return null;
  if (data.id !== undefined && !REQUEST_ID.test(String(data.id))) return null;
  return data;
}

const MAX_UINT64 = (1n << 64n) - 1n;
const only = (obj, keys) => Object.keys(obj).every((k) => keys.includes(k));
// Bytes as base64url, written the one way koilib writes them back (an optional '=' padding is allowed).
function canonicalBytes(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(text)) return false;
  try {
    return utils.encodeBase64url(utils.decodeBase64url(text)).replace(/=+$/, '') === text.replace(/=+$/, '');
  } catch {
    return false;
  }
}
// An address written the one way it encodes back.
function canonicalAddress(text) {
  if (!ADDRESS.test(String(text ?? ''))) return false;
  try {
    return utils.encodeBase58(utils.decodeBase58(text)) === text;
  } catch {
    return false;
  }
}

/**
 * Every field of a page's transaction must be written exactly as it is signed (security review, 2026-12-22): the
 * signature covers the encoded bytes, and the check box must read the very same values. So: no unknown fields,
 * numbers whole and in range, bytes and addresses in their one true spelling.
 */
function canonicalProblem(tx) {
  if (!only(tx, ['id', 'header', 'operations', 'signatures'])) return 'The page sent a transaction with extra fields. Nothing was signed.';
  const h = tx.header;
  if (!only(h, ['chain_id', 'rc_limit', 'nonce', 'operation_merkle_root', 'payer', 'payee'])) return 'The transaction header has extra fields. Nothing was signed.';
  if (!canonicalBytes(h.chain_id) || !canonicalBytes(h.nonce) || (h.operation_merkle_root !== undefined && !canonicalBytes(h.operation_merkle_root))) return 'The transaction header is written in an odd way. Nothing was signed.';
  if (typeof h.rc_limit !== 'string' || !/^[1-9]\d{0,19}$/.test(h.rc_limit) || BigInt(h.rc_limit) > MAX_UINT64) return 'The transaction has an odd Mana limit. Nothing was signed.';
  if (!canonicalAddress(h.payer) || (h.payee !== undefined && h.payee !== '' && !canonicalAddress(h.payee))) return 'The transaction names an odd account. Nothing was signed.';
  for (const op of tx.operations) {
    const c = op.call_contract;
    if (!only(c, ['contract_id', 'entry_point', 'args'])) return 'An action has extra fields. Nothing was signed.';
    if (!canonicalAddress(c.contract_id)) return 'An action names an odd contract address. Nothing was signed.';
    if (typeof c.entry_point !== 'number' || !Number.isInteger(c.entry_point) || c.entry_point < 0 || c.entry_point > 0xffffffff) return 'An action names an odd function number. Nothing was signed.';
    if (c.args !== undefined && !canonicalBytes(c.args)) return 'An action\'s details are written in an odd way. Nothing was signed.';
  }
  return '';
}

/**
 * Checks a transaction a page asks Pocket Signer to sign, and returns a plain copy of it. Throws (our own words)
 * unless all of this holds:
 * - it is small, plain data with 1 to 20 operations;
 * - it is on a network Pocket Signer accepts (`chainIds`: mainnet on the real site);
 * - the account whose nonce it uses (payee, or payer when there is no payee) is the open key's own address;
 * - its id really is the hash of its header, and the header's fingerprint really matches its operations,
 *   because a signature covers the id: anything else and the box could show one thing while the key signs another.
 */
export async function checkRequestedTransaction(transaction, { address, chainIds }) {
  let text;
  try {
    text = JSON.stringify(transaction);
  } catch {
    throw new SaidHere('The page sent a transaction that is not plain data. Nothing was signed.');
  }
  if (typeof text !== 'string' || text.length > MAX_REQUEST_BYTES) throw new SaidHere('The page sent a transaction that is too big. Nothing was signed.');
  const tx = JSON.parse(text);
  if (!isObject(tx) || !isObject(tx.header) || typeof tx.id !== 'string') throw new SaidHere('The page sent something that is not a finished transaction. Nothing was signed.');
  const ops = tx.operations;
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPERATIONS) throw new SaidHere(`A transaction must have 1 to ${MAX_OPERATIONS} actions. Nothing was signed.`);
  if (tx.signatures !== undefined && (!Array.isArray(tx.signatures) || tx.signatures.length > 8 || !tx.signatures.every((s) => typeof s === 'string' && s.length <= 200))) {
    throw new SaidHere('The page sent odd signatures with the transaction. Nothing was signed.');
  }
  // Each action holds exactly one known kind. An action with two kinds is written whole, but the chain keeps only
  // one of them, which may not be the one the box describes. Changing the chain's system settings is never signed.
  for (const op of ops) {
    const keys = isObject(op) ? Object.keys(op) : [];
    if (keys.length === 1 && keys[0] === 'upload_contract') throw new SaidHere('The page asked to upload a contract to your account. Pocket Signer never does that for a page: setting up a contract takes Kondor. Nothing was signed.');
    if (keys.length !== 1 || !ACTION_KINDS.includes(keys[0]) || !isObject(op[keys[0]])) throw new SaidHere('The page sent an action Pocket Signer does not sign. Nothing was signed.');
  }
  const odd = canonicalProblem(tx);
  if (odd) throw new SaidHere(odd);
  const h = tx.header;
  if (!Array.isArray(chainIds) || !chainIds.some((c) => sameChainId(c, h.chain_id))) throw new SaidHere('This transaction is for another network. Pocket Signer signs only on Koinos mainnet. Nothing was signed.');
  if (!ADDRESS.test(String(h.payer ?? ''))) throw new SaidHere('The transaction does not say who pays its Mana. Nothing was signed.');
  if (h.payee !== undefined && h.payee !== '' && !ADDRESS.test(String(h.payee))) throw new SaidHere('The transaction names an odd account. Nothing was signed.');
  const account = h.payee || h.payer;
  if (account !== address) throw new SaidHere('This transaction is for another wallet, not the key open here. Nothing was signed.');
  if (!/^\d{1,20}$/.test(String(h.rc_limit ?? '')) || BigInt(h.rc_limit) <= 0n) throw new SaidHere('The transaction has no Mana limit. Nothing was signed.');
  let id = null;
  try {
    id = Transaction.computeTransactionId(h);
  } catch {
    id = null;
  }
  if (id === null || id !== tx.id) throw new SaidHere('The transaction id does not match its contents. Nothing was signed.');
  if (h.operation_merkle_root === undefined) throw new SaidHere('The transaction has no fingerprint of its actions. Nothing was signed.');
  const problems = await checkIntegrity(tx);
  if (problems.some((p) => p.level === 'danger')) throw new SaidHere('The actions in this transaction do not match its fingerprint. Nothing was signed.');
  return tx;
}
