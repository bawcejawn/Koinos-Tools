// Allowance checks for "sealed" contracts: templates uploaded from a NEW account with every authorizes_* switch on,
// so the account's key can no longer act for the contract. One thing survives sealing: a token allowance the
// account's key gave BEFORE the upload. Tokens check the allowance, not the contract's authorize(), so that spender
// could still take tokens people later put in the contract. These checks refuse such accounts and contracts.
// Browser and Node.js. Every check fails closed: when something can't be read, it refuses.

import { utils } from 'koilib';
import { MAINNET_TOKENS, checkWallet, listAllowances } from './allowances.js';

const known = (network) => (network === 'mainnet' ? MAINNET_TOKENS.map((t) => t.address) : []);
const listed = (rows) => rows.slice(0, 3).map((r) => `${r.spender} on ${r.token?.symbol || r.token?.address || 'a token'}`).join(', ');
const ALLOWANCE_ENTRY = 0x32f09fa1; // KCS-4 allowance(owner, spender)

// True when the token answers allowance(owner, spender): it keeps allowances, even if it can't list them.
async function answersAllowance(provider, token) {
  try {
    const a = utils.decodeBase58(token);
    await provider.readContract({ contract_id: token, entry_point: ALLOWANCE_ENTRY, args: utils.encodeBase64url(new Uint8Array([0x0a, a.length, ...a, 0x12, a.length, ...a])) });
    return true;
  } catch {
    return false;
  }
}

async function readNonce(provider, account) {
  return Number(await provider.getNonce(account));
}

// The proof-of-burn system contract (mainnet), and its get_public_key(producer).
export const POB = '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv';
const GET_PUBLIC_KEY = 0x96634f68;
const VHP = MAINNET_TOKENS.find((t) => t.symbol === 'VHP').address;

/**
 * Whether an address has a block-producing key registered on mainnet. Like an old allowance, one registered before a
 * sealed contract was set up stays, and VHP held there could be used with it. Returns true or false; throws when the
 * node gives no clear answer. The contract refuses the call ("no public key record") for an address without a key.
 */
export async function hasBlockKey(provider, address) {
  let answer;
  try {
    const a = utils.decodeBase58(address);
    answer = await provider.readContract({ contract_id: POB, entry_point: GET_PUBLIC_KEY, args: utils.encodeBase64url(new Uint8Array([0x0a, a.length, ...a])) });
  } catch (e) {
    if (/no public key record/i.test(String(e?.message ?? e))) return false;
    throw e;
  }
  if (!answer || typeof answer !== 'object') throw new Error('the node sent no answer');
  return Boolean(answer.result);
}

/**
 * Refuses an address that has a block-producing key, or whose key can't be read. Mainnet only (test chains have no such
 * contract). unclearIsFine (set-up only, where the person holds the address's key): refuse only when a key is found.
 */
export async function assertNoBlockKey(provider, address, { network = 'test', unclearIsFine = false, deps = {} } = {}) {
  if (network !== 'mainnet') return;
  let found;
  try {
    found = await (deps.hasBlockKey ?? hasBlockKey)(provider, address);
  } catch {
    if (unclearIsFine) return;
    throw new Error('Could not check whether this address has a block-producing key (the node did not give a clear answer). Try again in a minute. Nothing was sent.');
  }
  if (found) throw new Error('This address has a block-producing key, so VHP kept here is not safe. Don\'t use this address for it. Nothing was sent.');
}

const DEFAULTS = { checkWallet, listAllowances, answersAllowance, readNonce };

/**
 * Before set-up: the account that becomes the contract must be NEW: it never sent a transaction (so its key never
 * approved anything as payer), and its history shows no allowance (it could have co-signed one). Checks KOIN and
 * VHP on mainnet, every token its history shows an approve for, and `tokens`. Throws in plain words (nothing sent).
 */
export async function checkSetupAccount(provider, account, { network = 'test', tokens = [], deps = {} } = {}) {
  const d = { ...DEFAULTS, ...deps };
  if (await d.readNonce(provider, account) !== 0) {
    throw new Error('This account has already sent transactions, so it may have given token allowances, and a contract set up '
      + 'from it keeps them. Use a NEW account that has only received coins. Nothing was sent.');
  }
  const r = await d.checkWallet(provider, account, { knownTokens: known(network), extraTokens: tokens });
  if (r.rows.length) {
    throw new Error(`This account has given token allowances (${listed(r.rows)}). A contract set up from it keeps them, so `
      + 'those spenders could take the coins people put in. Use a NEW account that never approved anything. Nothing was sent.');
  }
  // A token whose history shows an approve by this account, but which can't list allowances: one may exist.
  const unreadable = r.unsupported.filter((t) => (r.history?.tokens ?? []).includes(t.address));
  if (r.failed.length || r.incomplete.length || unreadable.length || r.history?.available === false || r.history?.complete === false || r.skipped) {
    throw new Error('Could not check every allowance this account has given (the node did not answer all of it, or has no '
      + 'account history). Use a NEW account and a node with account history. Nothing was sent.');
  }
}

/**
 * Before putting tokens into a sealed contract: the contract's own address must have no allowance on them (plus
 * KOIN and VHP on mainnet). A token that keeps allowances but can't list them is refused too. For VHP on mainnet the
 * address must also have no block-producing key. Throws in plain words (nothing sent).
 */
export async function assertNoAllowances(provider, contract, tokens, { network = 'test', deps = {} } = {}) {
  const d = { ...DEFAULTS, ...deps };
  const mustList = known(network);
  for (const token of [...new Set([...tokens, ...mustList])]) {
    const a = await d.listAllowances(provider, token, contract);
    if (a.allowances.length) {
      throw new Error(`This contract's address gave ${a.allowances[0].spender} permission to move its tokens (${token}) before it was `
        + 'sealed. That spender could take what people put in. Don\'t use this contract. Nothing was sent.');
    }
    const unreadable = !a.supported && (mustList.includes(token) || await d.answersAllowance(provider, token));
    if (!a.complete || unreadable || a.garbled || a.named === false) { // an answer that is unclear is not "none"
      throw new Error(`Could not read the allowances of this contract on ${token}, so it may have given one. Try another node; `
        + 'if it keeps failing, don\'t use this token here. Nothing was sent.');
    }
  }
  if (tokens.includes(VHP)) await assertNoBlockKey(provider, contract, { network, deps });
}

/**
 * Token allowances an address has given (to anyone). Used by the sealed contract templates (multisig,
 * token lock): an allowance given by the address's key BEFORE the contract was set up survives the set-up
 * and lets that spender take the contract's tokens. Checks KOIN and VHP on mainnet, every token the
 * address's history shows an approve for, and `extraTokens`. Returns { rows: [{ token: { address, symbol, decimals }, spender, value, unlimited }],
 * complete } (complete is false when part of it could not be checked).
 */
export async function checkAccountAllowances(provider, address, { network = 'test', extraTokens = [], untilTransaction, limits } = {}) {
  const knownTokens = known(network);
  const r = await checkWallet(provider, address, { knownTokens, extraTokens, untilTransaction, limits });
  // A token whose history shows an approve by this address, but which can not list allowances: one may exist.
  const unreadable = r.unsupported.filter((t) => (r.history.tokens ?? []).includes(t.address));
  const complete = r.failed.length === 0 && r.incomplete.length === 0 && unreadable.length === 0 && r.history.available !== false && r.history.complete !== false && !r.skipped;
  return { rows: r.rows, complete, failed: r.failed, unreadable };
}
