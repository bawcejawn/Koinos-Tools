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
 * KOIN and VHP on mainnet). A token that keeps allowances but can't list them is refused too. Throws in plain
 * words (nothing sent).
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
    if (!a.complete || unreadable) {
      throw new Error(`Could not read the allowances of this contract on ${token}, so it may have given one. Try another node; `
        + 'if it keeps failing, don\'t use this token here. Nothing was sent.');
    }
  }
}
