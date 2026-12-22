// Better Mana limits for koilib transactions.
//
// The problem (measured on the local test chain, koinos chain v1.5.2 and mempool v1.5.0):
//  - By default koilib sets a transaction's Mana limit (rc_limit) to ALL the Mana the payer has.
//  - The mempool holds back a transaction's whole limit until its block is final, 60 blocks later
//    (about 3 minutes on mainnet), even after the transaction is in a block.
//  - So the next transaction from the same account fails with code 104,
//    "insufficient pending account resources", for about 3 minutes.
//
// The fix: ask the node what the transaction really uses, then set the limit just above that.
//  - getMana() reads the account's Mana, how much the mempool holds back, and what is left.
//  - estimateMana() runs the transaction on the node WITHOUT broadcasting it (broadcast: false),
//    reads the Mana it used, and sets the limit to that plus a margin (10% + 0.0005 Mana).
//    A dry run is not held in the mempool and is never put in a block.
//  - sendWithManaEstimate() does that, then signs and sends for real.
//
// The dry run needs a signature, so the signer signs twice (once for the dry run, once for real).
// With a browser wallet that means two approval windows. This code never sees a private key:
// signing happens in the koilib signer or wallet the caller passes in.
//
// Units: Mana ("rc") is counted like KOIN, in units of 0.00000001 (8 decimals). 100000000 rc = 1 Mana.

import { utils } from 'koilib';
import { explainError, MESSAGES } from './explain.js';

export const MANA_DECIMALS = 8;
export const DEFAULT_MARGIN_PERCENT = 10;
// A fixed extra on top of the margin, so very small transactions also get some room.
// Measured: a token transfer used 352,385 rc, then 354,354 rc a few blocks later (+0.6%).
export const DEFAULT_EXTRA_RC = 50_000n;

export class ManaError extends Error {
  constructor(kind, details = {}) {
    super(MESSAGES[kind] ?? kind);
    this.name = 'ManaError';
    this.kind = kind;
    Object.assign(this, details);
  }
}

function toBigInt(name, value) {
  let n;
  try {
    n = BigInt(value);
  } catch {
    throw new TypeError(`${name} must be a whole number, got ${JSON.stringify(value)}`);
  }
  if (n < 0n) throw new TypeError(`${name} must not be negative, got ${n}`);
  return n;
}

// 123456789n -> "1.23456789" (Mana, like KOIN, has 8 decimals).
export function formatMana(rc) {
  return utils.formatUnits(toBigInt('rc', rc).toString(), MANA_DECIMALS);
}

// The limit to use for a transaction that used `rcUsed` in a dry run.
export function suggestRcLimit(rcUsed, { marginPercent = DEFAULT_MARGIN_PERCENT, extraRc = DEFAULT_EXTRA_RC } = {}) {
  const used = toBigInt('rcUsed', rcUsed);
  if (!Number.isInteger(marginPercent) || marginPercent < 0 || marginPercent > 1000) {
    throw new TypeError(`marginPercent must be a whole number from 0 to 1000, got ${marginPercent}`);
  }
  const extra = toBigInt('extraRc', extraRc);
  const margin = (used * BigInt(marginPercent) + 99n) / 100n; // rounded up
  return used + margin + extra;
}

// How much Mana an account has, how much the mempool holds for its pending transactions,
// and how much is left for a new transaction. All values are BigInt rc.
export async function getMana(provider, address) {
  const mana = toBigInt('account rc', await provider.getAccountRc(address));
  const answer = await provider.call('mempool.get_reserved_account_rc', { account: address });
  // The node leaves the field out when nothing is held.
  const reserved = toBigInt('reserved rc', answer?.rc ?? '0');
  const available = mana > reserved ? mana - reserved : 0n;
  return { mana, reserved, available };
}

function assertTransaction(transaction) {
  if (!transaction || typeof transaction !== 'object' || !transaction.transaction || typeof transaction.adjustRcLimit !== 'function') {
    throw new TypeError('pass a koilib Transaction (new Transaction({ signer, provider }))');
  }
  if (!transaction.signer) throw new TypeError('the transaction needs a signer: the dry run must be signed');
  if (transaction.transaction.signatures?.length) {
    throw new TypeError('the transaction is already signed: estimate the Mana before anyone signs it');
  }
}

// Removes signatures so the dry-run copy (signed with the full Mana limit) can never be sent by mistake.
function forgetSignatures(transaction, signed) {
  transaction.transaction.signatures = [];
  if (signed && typeof signed === 'object') signed.signatures = [];
}

/**
 * Runs the transaction on the node without broadcasting it and sets its Mana limit to what it
 * really uses plus a margin. Afterwards the transaction is unsigned, with the new limit, ready
 * for transaction.sign() and transaction.send().
 *
 * Only for transactions signed by one signer (transaction.signer).
 * Returns { rcUsed, rcLimit, mana, reserved, available, tight } (BigInt rc). tight is true when
 * the limit had to be cut down to the Mana that is available now.
 * Throws a ManaError (kind out_of_mana or mana_reserved) when the Mana is not there (the free Mana
 * must be at least rcUsed + extraRc), and the node's own error (with .explained) when the
 * transaction would fail, for example a revert. Refuses a transaction that is already signed.
 */
// Said when the person backs out after the free test run (audit AB-006): the dry run hands the node a signed copy
// with the same turn number (nonce), which the node could still send.
export const TEST_COPY_NOTE = 'This page sent nothing. The free test run did give the node a signed test copy, which it could still send. To cancel that copy for sure, send any small transaction from the same account.';

// The ways a wallet says "no" (audit AB-006): Kondor's "rejected/denied/cancelled by user", and Pocket Signer's
// "You pressed Cancel in Pocket Signer", "Cancelled. Nothing was signed." (its tab bar) or "Pocket Signer was
// disconnected". "Stopped waiting for Kondor" is this site's own button (site/assets/kondor-wait.js) for a Kondor that
// never answers: backing out too, in its own words. A "no" after the free test run must carry TEST_COPY_NOTE, whichever wallet said it.
export const WALLET_SAID_NO = /\b(reject(ed)?|denied|declined|cancell?ed by (the )?user|user (closed|cancell?ed))\b|You pressed Cancel|^Cancell?ed\.|Pocket Signer was (disconnected|closed)|^Stopped waiting for Kondor/i;

/** "You said no in Kondor." / "You said no in Pocket Signer." for a wallet's no, or that the person stopped waiting. */
export const saidNoIn = (error) => (/^Stopped waiting for Kondor/i.test(String(error?.message ?? error))
  ? 'Stopped waiting for Kondor. If its window is still open, close it.'
  : `You said no in ${/Pocket Signer|^Cancell?ed\./i.test(String(error?.message ?? error)) ? 'Pocket Signer' : 'Kondor'}.`);

// After the dry run, a "no" from the wallet for the real signature carries afterTestRun, so pages can say the
// truth above instead of "nothing was sent".
function markTestCopy(transaction) {
  const signer = transaction.signer;
  if (!signer || signer.testCopyMarked) return;
  const wrapped = Object.create(signer);
  wrapped.testCopyMarked = true;
  wrapped.signTransaction = async (...args) => {
    try {
      return await signer.signTransaction(...args);
    } catch (error) {
      if (error && typeof error === 'object') error.afterTestRun = true;
      throw error;
    }
  };
  transaction.signer = wrapped;
}

export async function estimateMana(transaction, options = {}) {
  assertTransaction(transaction);
  const provider = options.provider ?? transaction.provider;
  if (!provider) throw new TypeError('the transaction needs a provider');
  const payer = transaction.transaction.header?.payer ?? transaction.signer.getAddress();
  const status = await getMana(provider, payer);
  if (status.mana === 0n) throw new ManaError('out_of_mana', { ...status, payer });

  // The dry run may use all the payer's Mana: the node does not hold Mana for a dry run.
  if (!transaction.transaction.id) await transaction.prepare({ rcLimit: status.mana.toString() });
  else transaction.adjustRcLimit(status.mana.toString());

  // Sign a copy for the dry run and hand it straight to the node with broadcast: false. It never goes
  // through a wallet's own send path, so it cannot be broadcast with the full Mana as its limit.
  let signed;
  let receipt;
  try {
    signed = await transaction.signer.signTransaction(transaction.transaction);
    if (!signed?.signatures?.length) throw new Error('the signer did not sign the dry run');
    ({ receipt } = await provider.sendTransaction(signed, false));
  } catch (error) {
    forgetSignatures(transaction, signed);
    if (signed?.signatures?.length) markTestCopy(transaction);
    const explained = explainError(error);
    // With the whole Mana as the limit, "limit too low" means the account does not have enough.
    if (explained?.kind === 'rc_limit_too_low') throw new ManaError('out_of_mana', { ...status, payer, cause: error });
    if (explained) error.explained = explained;
    throw error;
  }
  forgetSignatures(transaction, signed);
  markTestCopy(transaction);

  // koilib turns some node timeouts into a receipt with rpc_error and an empty rc_used.
  if (receipt?.rpc_error) {
    throw new Error(`the dry run did not finish: ${String(receipt.rpc_error.message ?? receipt.rpc_error)}`);
  }
  if (receipt?.reverted) {
    const reason = (receipt.logs ?? []).join('; ') || 'reverted';
    const error = new Error(`transaction reverted: ${reason}`);
    error.explained = explainError(error);
    error.receipt = receipt;
    throw error;
  }
  if (receipt?.rc_used === undefined || receipt.rc_used === null || String(receipt.rc_used).trim() === '') {
    throw new Error('the dry run gave no Mana figure (rc_used), so no safe limit can be set');
  }
  const rcUsed = toBigInt('rc_used', receipt.rc_used);
  if (rcUsed === 0n) throw new Error('the dry run reported 0 Mana used, so no safe limit can be set');
  if (rcUsed > status.mana) throw new ManaError('out_of_mana', { ...status, payer, rcUsed });

  // Never leave less room than extraRc above the dry run: a transaction that runs out of Mana is
  // still charged. If that much is not free now, say why instead of sending.
  const minHeadroom = toBigInt('extraRc', options.extraRc ?? DEFAULT_EXTRA_RC);
  if (rcUsed + minHeadroom > status.available) {
    const kind = rcUsed + minHeadroom > status.mana ? 'out_of_mana' : 'mana_reserved';
    throw new ManaError(kind, { ...status, payer, rcUsed });
  }

  let rcLimit = suggestRcLimit(rcUsed, options);
  let tight = false;
  if (rcLimit > status.available) {
    rcLimit = status.available;
    tight = true;
  }
  transaction.adjustRcLimit(rcLimit.toString());
  return { rcUsed, rcLimit, ...status, tight };
}

/**
 * estimateMana(), then sign and broadcast. Returns { receipt, estimate }.
 * Wait for the block yourself with transaction.wait().
 */
export async function sendWithManaEstimate(transaction, options = {}) {
  const estimate = await estimateMana(transaction, options);
  // Some wallets return a new signed object instead of changing the transaction: keep what they return.
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('the signer did not sign the transaction');
  const receipt = await transaction.send({ broadcast: true });
  return { receipt, estimate };
}
