// Setting up a claim airdrop: the transactions from planClaimTransactions(), one at a time, each signed
// by the creator's own wallet and followed to its block before the next one goes.
//
// Safety, the same way the airdrop tool sends (tools/airdrop/src/send.js):
//  - This code never sees a private key: the signer is the person's own Kondor wallet (or a test key).
//  - Each transaction is checked before and after the wallet signs it: same chain, payer, number (nonce)
//    and exactly the planned operations, or nothing is sent.
//  - Only the FIRST transaction moves tokens (to the claims contract). Its number is saved before it is
//    sent; if the node does not confirm it, nothing is sent again until resolveUnknown() has asked the
//    chain what happened. A try again always keeps the same number, and the chain never accepts two
//    transactions with the same number, so the tokens can never be locked twice.
//  - The later transactions only add addresses and open the airdrop; the contract refuses an address
//    twice and refuses to open twice, so even those cannot do harm when repeated.
//  - Before the first transaction the token must still run the code that passed the audit.

import { Transaction } from 'koilib';
import { getMana } from '../../koilib-fixes/src/index.js';
import { encodeNonce, getNonces } from '../../fast-tx-research/src/back-to-back.js';
import { MAINNET_CHAIN_ID, assertExact64, assertNetwork } from '../../allowances/src/allowances.js';
import { assertSameCode } from '../../airdrop/src/audit.js';
import { findInBlocks, resolveUnknown } from '../../airdrop/src/send.js';
import { ENTRY } from './abi.js';
import { LIMITS, SETUP_MS_PER_TRANSACTION, readCampaign } from './claims.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

// Mana per transaction: measured on the local chain (tools/airdrop-claims/e2e): about 72,300 per address
// added; the first transaction (approve, create pulling the total, approve back to 0, the first add) about 10
// million (2026-12-19: 3 million was too low for a short list). Limits get a margin; unused Mana is not charged.
export const RC_PER_ADDRESS = 72_400n;
export const RC_CREATE = 10_000_000n;
export const RC_OPEN = 400_000n;
export const MARGIN_PERCENT = 50n;
// What sending the same tokens directly costs per address (tools/airdrop measured ~1.32 million).
export const RC_PER_TRANSFER = 1_315_563n;

export class SetupError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'SetupError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

/** How many addresses each planned transaction adds, and whether it creates or opens. */
export function describeTransactions(plan, rowsCount) {
  let left = rowsCount;
  return plan.transactions.map((ops, i) => {
    const adds = ops.filter((o) => o.call_contract && isEntry(o, 'add_recipients')).length;
    const addresses = Math.min(left, adds * 100);
    left -= addresses;
    return { index: i, create: i === 0, addresses, open: ops.some((o) => isEntry(o, 'open')) };
  });
}

function isEntry(op, name) {
  return op.call_contract?.entry_point === ENTRY[name];
}

/** The Mana limit for one planned transaction (BigInt rc). */
export function rcLimitFor(info) {
  const base = (info.create ? RC_CREATE : 0n) + RC_PER_ADDRESS * BigInt(info.addresses) + (info.open ? RC_OPEN : 0n);
  return base + (base * MARGIN_PERCENT) / 100n + 500_000n;
}

/** About how much Mana the whole setup uses, and what sending directly would use instead. */
export function manaEstimate(rowsCount) {
  const n = BigInt(rowsCount);
  const claims = RC_CREATE + RC_OPEN + RC_PER_ADDRESS * n;
  return { claims, send: RC_PER_TRANSFER * n };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Throws unless tx is exactly planned transaction i, paid by the creator, on the expected chain. */
export function verifySetupTransaction(tx, plannedOps, { creator, chainId, network, header }) {
  const refuse = (why) => {
    throw new SetupError('changed', `The transaction is not the one that was built (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== creator) refuse('another account pays for it');
  if (h.payee && h.payee !== creator) refuse('another account is its payee');
  if (chainId !== undefined && h.chain_id !== chainId) refuse('it is for another chain');
  if (network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
  if (header) {
    for (const k of ['chain_id', 'rc_limit', 'nonce', 'payer', 'operation_merkle_root']) {
      if (h[k] !== header[k]) refuse(`its ${k} changed`);
    }
  }
  if (!sameJson(tx.operations ?? [], plannedOps)) refuse('its operations are not the planned ones');
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs the planned transactions that are not confirmed yet, in order.
 * options: provider, signer, network ('mainnet' | 'test'), creator, plan (planClaimTransactions),
 *   rows (the list), claimsId, token, codeSha256 + readUrl (+ readOptions) for the code check,
 *   progress (one entry per transaction, null = not sent; updated in place), onProgress (must save it;
 *   may throw: then nothing is sent), onStep({ step, index }), pollMs, waitMs, sleep, signal.
 * Returns the campaign read back from the chain once every transaction is confirmed.
 */
export async function setupClaims({
  provider, signer, network, creator, plan, rows, claimsId, token, codeSha256, readUrl, readOptions = {},
  progress = plan.transactions.map(() => null), onProgress = () => {}, onStep = () => {},
  pollMs = 3000, waitMs = 120_000, sleep = sleepMs, signal,
}) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  if (signer.getAddress() !== creator) throw new SetupError('wrong_wallet', 'The connected wallet is not the one that made this plan. Nothing was sent.');
  if (!Array.isArray(progress) || progress.length !== plan.transactions.length) throw new TypeError('progress must have one entry per transaction');
  if (!/^[0-9a-f]{64}$/.test(String(codeSha256))) throw new TypeError('the audited code fingerprint is required');
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const infos = describeTransactions(plan, rows.length);
  const save = async () => {
    await onProgress(progress);
  };

  if (progress.some((p) => p?.status === 'sent' || p?.status === 'unknown' || (p?.status === 'confirmed' && !p.final))) {
    onStep({ step: 'settle' });
    const r = await resolveUnknown({ provider, sender: creator, progress });
    await save();
    if (progress.some((p) => p?.status === 'sent' || p?.status === 'unknown')) {
      throw new SetupError('waiting', 'A transaction is still waiting for a block. Wait a minute or two, then continue.');
    }
    if (r.check) {
      throw new SetupError('check', 'A transaction number of this setup was used by another transaction from this wallet. Look up the airdrop on the claim page before doing anything else.');
    }
  }
  if (progress[0]?.status === 'failed') {
    throw new SetupError('replan', 'The first transaction failed in its block, so no tokens moved. Plan it again (another airdrop may have taken its number).');
  }
  const total = rows.reduce((s, r) => s + BigInt(r.amount), 0n);
  if (progress[0]?.status === 'confirmed') {
    // The airdrop exists: it must still be this plan's, and still a draft (or already open).
    const c = await readCampaign(provider, claimsId, plan.id);
    if (c.status === 'cancelled') throw new SetupError('cancelled', `Airdrop ${plan.id} was cancelled (its tokens went back to you). Nothing more was sent. Plan it again to start over.`);
    if (c.creator !== creator || c.token !== token || c.total !== total) {
      throw new SetupError('mismatch', `Airdrop ${plan.id} on chain is not this plan. Nothing more was sent. Look it up on the claim page.`);
    }
  }
  // The contract opens an airdrop only while its end date is at least 1 day away.
  const expires = Number(plan.expires ?? 0);
  if (expires !== 0 && !progress.every((p) => p?.status === 'confirmed')) {
    const left = progress.filter((p) => p?.status !== 'confirmed').length;
    const now = Number((await provider.getHeadInfo())?.head_block_time ?? 0);
    if (expires < now + LIMITS.minExpiryMs + left * SETUP_MS_PER_TRANSACTION) {
      throw new SetupError('too_late', progress[0]?.status === 'confirmed'
        ? 'Its end date is now too close to open it (people need at least 1 day). Cancel it on the claim page to get the tokens back, then plan it again with a later end date.'
        : 'The end date is too close: people need at least 1 day after it opens. Pick a later end date. Nothing was sent.');
    }
  }

  for (let i = 0; i < plan.transactions.length; i += 1) {
    const before = progress[i];
    if (before?.status === 'confirmed') continue;
    if (i > 0 && progress[i - 1]?.status !== 'confirmed') break;
    if (signal?.aborted) throw new SetupError('stopped', 'Stopped. Continue any time.');
    if (before && before.status !== 'retry' && before.status !== 'failed') break;

    if (i === 0) {
      onStep({ step: 'check', index: i });
      await assertSameCode({ url: readUrl, token, codeSha256, ...readOptions });
    }
    const rcLimit = rcLimitFor(infos[i]);
    const m = await getMana(provider, creator);
    if (m.available < rcLimit) {
      throw new SetupError('mana', `Not enough free Mana for transaction ${i + 1}: it may use up to ${rcLimit} and ${m.available} is free now. Wait a few minutes (Mana refills), then continue.`);
    }
    const nonces = await getNonces(provider, creator);
    if (nonces.pending !== null && nonces.pending > nonces.chain) {
      throw new SetupError('busy', 'This wallet has another transaction waiting. Wait a minute, then continue.');
    }
    let nonce = nonces.next;
    if (before?.status === 'retry') {
      nonce = BigInt(before.nonce);
      if (nonce !== nonces.next) {
        progress[i] = { ...before, status: 'unknown' };
        await save();
        throw new SetupError('unknown', `Transaction ${i + 1} must go again with its own number, but the wallet's next number changed. Check again in a minute.`);
      }
    }

    const transaction = new Transaction({ signer, provider, options: { chainId, payer: creator } });
    for (const op of plan.transactions[i]) await transaction.pushOperation(op);
    await transaction.prepare({ rcLimit: rcLimit.toString(), nonce: encodeNonce(nonce) });
    transaction.transaction.signatures = [];
    const header = { ...transaction.transaction.header };
    const id = transaction.transaction.id;
    verifySetupTransaction(transaction.transaction, plan.transactions[i], { creator, chainId, network, header });

    onStep({ step: 'sign', index: i });
    const signed = await transaction.sign();
    if (signed && signed !== transaction.transaction) transaction.transaction = signed;
    if (!transaction.transaction.signatures?.length) throw new SetupError('not_signed', 'The wallet did not sign. Nothing was sent.');
    verifySetupTransaction(transaction.transaction, plan.transactions[i], { creator, chainId, network, header });
    if (transaction.transaction.id !== id || Transaction.computeTransactionId(transaction.transaction.header) !== id) {
      throw new SetupError('changed', 'The wallet changed the transaction. Nothing was sent.');
    }

    // Keep the number before anything goes out.
    const head = await provider.getHeadInfo();
    const height = Number(head?.head_topology?.height ?? 0);
    const ids = [...new Set([...(before?.status === 'retry' ? before.transactionIds ?? [] : []), id])];
    const fromHeight = before?.status === 'retry' ? Math.min(before.fromHeight ?? height, height) : height;
    progress[i] = { status: 'unknown', nonce: nonce.toString(), transactionIds: ids, transactionId: id, fromHeight };
    try {
      await save();
    } catch (error) {
      progress[i] = before ?? null;
      throw new SetupError('not_saved', `Could not save the progress, so transaction ${i + 1} was not sent: ${String(error?.message ?? error)}`);
    }

    onStep({ step: 'send', index: i });
    let receipt;
    try {
      receipt = await transaction.send({ broadcast: true });
    } catch (error) {
      progress[i] = { ...progress[i], error: String(error?.message ?? error).slice(0, 300) };
      await save();
      throw new SetupError('unknown', `The node did not confirm transaction ${i + 1}. Wait two minutes, then continue: the page asks the chain what happened first.`);
    }
    progress[i] = { ...progress[i], status: 'sent' };
    if (receipt?.reverted) progress[i].error = `the node expects it to fail: ${(receipt.logs ?? []).join('; ') || 'reverted'}`.slice(0, 300);
    await save();
    if (receipt?.reverted) {
      throw new SetupError('refused', `The node expects transaction ${i + 1} to fail (${progress[i].error}). Nothing more was sent.`);
    }

    onStep({ step: 'wait', index: i });
    for (let waited = 0; ; waited += pollMs) {
      let found = null;
      try {
        found = await findInBlocks(provider, progress[i].transactionIds, progress[i].fromHeight);
      } catch { found = null; }
      if (found && found.reverted === false) {
        progress[i] = { ...progress[i], status: 'confirmed', blockNumber: found.blockNumber, final: false };
        break;
      }
      if (found && found.reverted === true) {
        progress[i] = { ...progress[i], blockNumber: found.blockNumber, error: 'it failed in its block' };
        await save();
        throw new SetupError('refused', `Transaction ${i + 1} failed in its block. Wait about 3 minutes, then continue.`);
      }
      if (waited >= waitMs) {
        await save();
        throw new SetupError('unknown', `Transaction ${i + 1} is not in a block yet. Wait two minutes, then continue.`);
      }
      await sleep(pollMs);
    }
    await save();
  }

  if (!progress.every((p) => p?.status === 'confirmed')) throw new SetupError('unknown', 'Not every transaction is confirmed yet. Continue in a minute.');
  // The airdrop as the chain has it must be exactly the plan.
  const c = await readCampaign(provider, claimsId, plan.id);
  if (c.creator !== creator || c.token !== token || c.total !== total || c.recipients !== rows.length || c.status !== 'open') {
    throw new SetupError('mismatch', `Airdrop ${plan.id} on chain does not match the plan. Look it up on the claim page before doing anything else.`);
  }
  onStep({ step: 'done' });
  return c;
}

// Mana a claim uses (measured on the local chain), and the limit for a transaction of n claims.
export const RC_PER_CLAIM = 5_000_000n; // build 3: about 4.5 million (each payout is measured: two balance reads)
// A first-come airdrop: approve (or send) + create + open in one transaction (measured in the e2e test), and one claim with
// the holders' check (it also reads the holders' token).
export const RC_FIRST_COME_CREATE = 20_000_000n; // measured 9.7 million with the approve back to 0 (audit 2026-12-19)
export const RC_FIRST_COME_CLAIM = 8_000_000n; // build 3: about 3.3 million with the holders' check
export const claimRcLimit = (n) => RC_PER_CLAIM * BigInt(n) * 2n + 500_000n;

/**
 * One transaction of claims (or one burn_expired) from the person's own wallet: built from the planned
 * operations only, checked before and after the wallet signs, sent, and followed to its block.
 * A claim can never pay twice: the contract refuses an address it already paid.
 * Returns { transactionId, blockNumber }.
 */
// beforeSend (optional): runs after the wallet signed, right before the transaction leaves; throw to stop (review 2026-12-19).
export async function sendOperations({ provider, signer, network, operations, rcLimit, pollMs = 2000, waitMs = 120_000, sleep = sleepMs, beforeSend }) {
  if (!Array.isArray(operations) || operations.length === 0) throw new TypeError('nothing to send');
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const payer = signer.getAddress();
  const m = await getMana(provider, payer);
  if (m.available < BigInt(rcLimit)) throw new SetupError('mana', 'Not enough free Mana in this wallet right now. Mana refills over time: try again in a few minutes.');
  const transaction = new Transaction({ signer, provider, options: { chainId, payer } });
  for (const op of operations) await transaction.pushOperation(op);
  await transaction.prepare({ rcLimit: BigInt(rcLimit).toString() });
  transaction.transaction.signatures = [];
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  verifySetupTransaction(transaction.transaction, operations, { creator: payer, chainId, network, header });
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new SetupError('not_signed', 'The wallet did not sign. Nothing was sent.');
  verifySetupTransaction(transaction.transaction, operations, { creator: payer, chainId, network, header });
  if (transaction.transaction.id !== id || Transaction.computeTransactionId(transaction.transaction.header) !== id) {
    throw new SetupError('changed', 'The wallet changed the transaction. Nothing was sent.');
  }
  if (beforeSend) await beforeSend();
  const head = await provider.getHeadInfo();
  const fromHeight = Number(head?.head_topology?.height ?? 0);
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new SetupError('refused', `The chain refused it: ${(receipt.logs ?? []).join('; ') || 'reverted'}`);
  for (let waited = 0; ; waited += pollMs) {
    const found = await findInBlocks(provider, [id], fromHeight).catch(() => null);
    if (found?.reverted === false) return { transactionId: id, blockNumber: found.blockNumber };
    if (found?.reverted === true) throw new SetupError('refused', 'It failed in its block, so nothing was claimed. Try again.');
    if (waited >= waitMs) throw new SetupError('unknown', 'It is not in a block yet. Look again in a minute: a claim can never be paid twice.');
    await sleep(pollMs);
  }
}
