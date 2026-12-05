// Sending an airdrop: token transfers from the sender to many recipients, a batch of transfers per
// transaction, each transaction signed by the sender's own wallet.
//
// Safety:
//  - This code never sees a private key. Each transaction is signed by the signer the caller passes
//    in: on the website that is the person's own Kondor wallet; in tests, a throwaway local key.
//  - Only token.transfer(from = sender, to, value) on the audited token, exactly as planned, is ever
//    built. The transaction is checked before it is signed and again after the wallet signs it: same
//    id, header (chain, nonce, Mana limit, payer) and operations, or nothing is sent.
//  - Before each batch, the token must still run the code that passed the audit (audit.js).
//  - The node's chain id must match the network the person picked (mainnet or a test chain).
//  - When the node does not confirm a transaction, sending stops. resolveUnknown() then asks the
//    chain whether that transaction's number (nonce) was used before anything is sent again, so
//    nobody is paid twice.
//
// Speed: research item 18 (tools/fast-tx-research) showed a node accepts up to 10 waiting
// transactions per account when each uses the PENDING nonce + 1. So batches go out back to back,
// without waiting a block between them, and the nonce is counted the same way BackToBackSender does.
// The Mana limit of each batch comes from one dry run of the first batch (measureBatch), so the
// wallet opens once per batch, not twice.

import { Contract, Serializer, Transaction, utils } from 'koilib';
import { ManaError, SubmitUnknownError, estimateMana, explainError, getMana } from '../../koilib-fixes/src/index.js';
import { CODES, PENDING_LIMIT, encodeNonce, errorCode, getNonces } from '../../fast-tx-research/src/back-to-back.js';
import { MAINNET_CHAIN_ID, assertExact64, assertNetwork } from '../../allowances/src/allowances.js';
import { base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { assertSameCode } from './audit.js';
import { LIMITS } from './plan.js';

// Only the token ABI built into koilib is used to build and read transfers (never one from the chain:
// see tests/browser-abi-safety.test.js).
const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);
const transferEntry = utils.tokenAbi.methods.transfer.entry_point;

// Margin on top of the dry run's Mana per transfer, for each later batch. Unused Mana is not
// charged; the mempool only holds the limit until the block is final (about 3 minutes).
export const MANA_MARGIN_PERCENT = 30;
export const MANA_EXTRA_RC = 500_000n;

export class AirdropError extends Error {
  constructor(kind, message, details = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined);
    this.name = 'AirdropError';
    this.kind = kind;
    Object.assign(this, details);
  }
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function checkBatch(batch) {
  if (!Array.isArray(batch) || batch.length === 0) throw new TypeError('a batch needs at least one recipient');
  for (const r of batch) {
    if (typeof r?.address !== 'string') throw new TypeError('every recipient needs an address');
    const a = BigInt(r.amount);
    if (a <= 0n || a >= 2n ** 64n) throw new TypeError('every amount must be more than 0');
  }
}

/** The transfer operations for one batch. Pure: nothing is signed or sent. */
export async function buildTransferOperations(token, sender, batch) {
  checkBatch(batch);
  const contract = new Contract({ id: token, abi: utils.tokenAbi });
  const operations = [];
  for (const r of batch) {
    const { operation } = await contract.functions.transfer({ from: sender, to: r.address, value: BigInt(r.amount).toString() }, { onlyOperation: true });
    operations.push(operation);
  }
  return operations;
}

/**
 * Throws unless tx is exactly this batch: paid by the sender, no payee, on the expected chain, and
 * every operation is token.transfer(sender, recipient, amount) on the audited token, in order.
 * expect: { chainId, network, header (fields that must be unchanged after signing) }.
 */
export async function verifyBatchTransaction(tx, { token, sender, batch }, expect = {}) {
  const refuse = (why) => {
    throw new AirdropError('changed', `The transaction is not the airdrop that was built (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== sender) refuse('another account pays for it');
  if (h.payee && h.payee !== sender) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && h.chain_id === MAINNET_CHAIN_ID) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && h.chain_id !== MAINNET_CHAIN_ID) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      if (String(h[field] ?? '') !== String(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== batch.length) refuse('wrong number of transfers');
  for (const [i, op] of ops.entries()) {
    const call = op?.call_contract;
    if (!call || Object.keys(op).length !== 1) refuse('an operation is not a contract call');
    const extra = Object.keys(call).filter((k) => !['contract_id', 'entry_point', 'args'].includes(k));
    if (extra.length || call.contract_id !== token || Number(call.entry_point) !== transferEntry) refuse('an operation is not a transfer of this token');
    let args;
    try {
      args = await tokenSerializer.deserialize(call.args, 'token.transfer_args');
    } catch {
      refuse('a transfer cannot be read');
    }
    if (args.from !== sender) refuse('a transfer is not from the sender');
    if (args.to !== batch[i].address) refuse('a transfer goes to the wrong address');
    if (String(args.value ?? '0') !== BigInt(batch[i].amount).toString()) refuse('a transfer has the wrong amount');
  }
}

/**
 * What the token itself reported in the receipt's events: how much each recipient got from the
 * sender. A token with a transfer tax reports less than was sent. Decoded by hand from the event
 * bytes (from = field 1, to = 2, value = 3), with no ABI from the chain.
 * Returns { delivered: Map(address -> BigInt), events: number }.
 */
export function deliveredFromEvents(receipt, { token, sender }) {
  const delivered = new Map();
  let events = 0;
  for (const e of receipt?.events ?? []) {
    if (e?.source !== token || !/transfer/i.test(String(e?.name ?? ''))) continue;
    let f;
    try {
      f = decodeFields(base64ToBytes(String(e.data ?? '')));
    } catch {
      continue;
    }
    const from = f[1]?.[0];
    const to = f[2]?.[0];
    const value = f[3]?.[0];
    if (!(from instanceof Uint8Array) || !(to instanceof Uint8Array) || typeof value !== 'bigint') continue;
    if (base58Encode(from) !== sender) continue;
    events += 1;
    const t = base58Encode(to);
    delivered.set(t, (delivered.get(t) ?? 0n) + value);
  }
  return { delivered, events };
}

// Sums up a batch: who got less than planned according to the token's own events.
export function compareDelivered(batch, { delivered, events }) {
  if (events === 0) return { checked: false, short: [] };
  const short = [];
  for (const r of batch) {
    const got = delivered.get(r.address) ?? 0n;
    if (got < BigInt(r.amount)) short.push({ address: r.address, planned: BigInt(r.amount), got });
  }
  return { checked: true, short };
}

async function newBatchTransaction({ provider, signer, chainId, token, sender, batch, network }) {
  const transaction = new Transaction({ signer, provider, options: { chainId, payer: sender } });
  for (const operation of await buildTransferOperations(token, sender, batch)) await transaction.pushOperation(operation);
  await verifyBatchTransaction(transaction.transaction, { token, sender, batch }, { chainId, network });
  return transaction;
}

const isTooBig = (error) => /compute bandwidth|disk storage limit|network bandwidth/i.test(`${error?.message ?? ''} ${(error?.receipt?.logs ?? []).join(' ')}`);

/**
 * One free dry run of a batch (broadcast: false, never put in a block), to measure the Mana a
 * transfer of this token uses. The wallet is asked once. Before anything is sent.
 * Returns { rcUsed, rcPerTransfer } (BigInt), or throws AirdropError('too_big') when the batch does
 * not fit in one transaction (then try a smaller batch), or the node's error (with .explained).
 */
export async function measureBatch({ provider, signer, network, token, sender, batch }) {
  if (signer.getAddress() !== sender) throw new AirdropError('wrong_wallet', 'The connected wallet is not the sender. Nothing was sent.');
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const transaction = await newBatchTransaction({ provider, signer, chainId, token, sender, batch, network });
  let estimate;
  try {
    estimate = await estimateMana(transaction);
  } catch (error) {
    if (isTooBig(error)) throw new AirdropError('too_big', `${batch.length} transfers do not fit in one transaction.`, { cause: error });
    throw error;
  }
  const n = BigInt(batch.length);
  return { rcUsed: estimate.rcUsed, rcPerTransfer: (estimate.rcUsed + n - 1n) / n };
}

/**
 * The chain's limits per block (BigInt): { compute, disk, network }. Read only.
 */
export async function readBlockLimits(provider) {
  const r = (await provider.call('chain.get_resource_limits', {}))?.resource_limit_data ?? {};
  return { compute: BigInt(r.compute_bandwidth_limit ?? 0), disk: BigInt(r.disk_storage_limit ?? 0), network: BigInt(r.network_bandwidth_limit ?? 0) };
}

// A batch may use at most this share of a block's compute, so other people's transactions (and the
// next batch) still fit in the same block.
export const BLOCK_SHARE_PERCENT = 35;

/**
 * How many transfers to put in one transaction: as many as use at most BLOCK_SHARE_PERCENT of a
 * block's compute, between LIMITS.minBatch and LIMITS.batch. A transfer's Mana (rc) is at least its
 * compute (compute costs 1 rc per unit, disk and network cost more), so rc per transfer is a safe
 * upper bound for its compute.
 */
export function batchSizeFor(rcPerTransfer, { compute }) {
  const per = BigInt(rcPerTransfer);
  if (per <= 0n || !(compute > 0n)) return LIMITS.batch;
  const fit = Number((compute * BigInt(BLOCK_SHARE_PERCENT)) / 100n / per);
  return Math.max(LIMITS.minBatch, Math.min(LIMITS.batch, fit));
}

/**
 * Whether a transaction in a block went through: 'ok', 'reverted', or null when the node cannot
 * say. A transaction can be accepted by the node and still fail in the block (for example when an
 * earlier transaction spent the same tokens), and it still uses its number and Mana. Read only.
 */
export async function receiptInBlock(provider, blockId, txId) {
  try {
    const r = await provider.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true });
    const receipts = r?.block_items?.[0]?.receipt?.transaction_receipts;
    if (!Array.isArray(receipts)) return null;
    const mine = receipts.find((x) => x?.id === txId);
    if (!mine) return null;
    return mine.reverted ? 'reverted' : 'ok';
  } catch {
    return null;
  }
}

/**
 * Looks for a transaction in the blocks from `fromHeight` up to the head (on the head's own chain),
 * and says whether it went through there. Returns { blockId, blockNumber, reverted } or null.
 * koilib's own wait('byBlock') only looks at blocks made after it starts waiting, so it misses a
 * transaction already in a block, which is common when several were sent back to back. Read only.
 */
export async function findInBlocks(provider, txId, fromHeight) {
  const head = (await provider.call('chain.get_head_info', {}))?.head_topology;
  const top = Number(head?.height ?? 0);
  for (let start = Math.max(1, Number(fromHeight)); start <= top; start += 100) {
    const r = await provider.call('block_store.get_blocks_by_height', {
      head_block_id: head.id, ancestor_start_height: String(start), num_blocks: Math.min(100, top - start + 1), return_block: true, return_receipt: true,
    });
    for (const item of r?.block_items ?? []) {
      const txs = item?.block?.transactions ?? [];
      if (!txs.some((t) => t?.id === txId)) continue;
      const receipt = (item?.receipt?.transaction_receipts ?? []).find((x) => x?.id === txId);
      return { blockId: item.block_id, blockNumber: Number(item.block_height), reverted: receipt ? Boolean(receipt.reverted) : null };
    }
  }
  return null;
}

async function headHeight(provider) {
  return Number((await provider.call('chain.get_head_info', {}))?.head_topology?.height ?? 0);
}

// The block a transaction is in (transaction_store, on public nodes), or null.
async function blockOf(provider, txId) {
  try {
    const r = await provider.call('transaction_store.get_transactions_by_id', { transaction_ids: [txId] });
    return r?.transactions?.[0]?.containing_blocks?.[0] ?? null;
  } catch {
    return null;
  }
}

/** The Mana limit for a batch of n transfers, from the measured Mana per transfer. */
export function batchRcLimit(rcPerTransfer, n) {
  const base = BigInt(rcPerTransfer) * BigInt(n);
  return base + (base * BigInt(MANA_MARGIN_PERCENT) + 99n) / 100n + MANA_EXTRA_RC;
}

/** Mana the whole airdrop needs (BigInt rc), for the plan. */
export function manaNeeded(rcPerTransfer, batches) {
  return batches.reduce((s, b) => s + BigInt(rcPerTransfer) * BigInt(b.length), 0n);
}

/**
 * Sends the batches that are not done yet, one transaction each, back to back.
 * options:
 *   provider (koilib TimeoutProvider), signer (the sender's wallet), network ('mainnet' | 'test'),
 *   token, sender, batches (from toBatches), codeSha256 (from the audit), readUrl (a node URL for
 *   the code check, the same node as provider), rcPerTransfer (from measureBatch),
 *   progress: an array, one entry per batch (null = not sent). It is updated in place, and
 *     onProgress(progress) is called after every change, so a page can save it.
 *   onStep({ step, batch }): 'check', 'mana', 'slot', 'sign', 'send', 'sent', 'wait', 'done'.
 *   manaWaitMs: how long to wait for held Mana to free up before giving up (default 6 minutes).
 *   signal: an AbortSignal; stops before the next batch.
 * Entry: { status: 'sent' | 'confirmed' | 'failed' | 'unknown', transactionId, nonce, rcLimit,
 *          blockNumber?, short?: [{ address, planned, got }], eventsChecked, error? }.
 * Returns the progress. Throws on the first problem (after recording it in progress).
 */
export async function sendAirdrop({
  provider, signer, network, token, sender, batches, codeSha256, readUrl, readOptions = {}, rcPerTransfer,
  progress = batches.map(() => null), onProgress = () => {}, onStep = () => {}, manaWaitMs = 6 * 60_000,
  pollMs = 3000, signal, sleep = sleepMs, waitMs = 120_000,
}) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  if (signer.getAddress() !== sender) throw new AirdropError('wrong_wallet', 'The connected wallet is not the sender. Nothing was sent.');
  if (!Array.isArray(batches) || batches.length === 0) throw new TypeError('nothing to send');
  if (!Array.isArray(progress) || progress.length !== batches.length) throw new TypeError('progress must have one entry per batch');
  if (!/^[0-9a-f]{64}$/.test(String(codeSha256))) throw new TypeError('the audited code fingerprint is required');
  if (!(BigInt(rcPerTransfer ?? 0) > 0n)) throw new TypeError('measure the Mana per transfer first (measureBatch)');
  if (progress.some((p) => p?.status === 'unknown')) {
    throw new AirdropError('unknown', 'A batch may or may not have been sent. Check it first (Check what was sent), then continue.');
  }
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const save = () => onProgress(progress);
  const pending = new Map(); // batch index -> koilib Transaction sent in this run
  let lastSent = null;

  for (const [i, batch] of batches.entries()) {
    if (progress[i] && progress[i].status !== 'failed') continue;
    if (signal?.aborted) throw new AirdropError('stopped', 'Stopped. Batches already sent stay sent; continue any time.');
    checkBatch(batch);

    onStep({ step: 'check', batch: i });
    await assertSameCode({ url: readUrl, token, codeSha256, ...readOptions });

    const transaction = await newBatchTransaction({ provider, signer, chainId, token, sender, batch, network });
    const rcLimit = batchRcLimit(rcPerTransfer, batch.length);

    // Enough free Mana for this batch? The mempool holds the limit of each waiting transaction
    // until its block is final, so after a few batches the next one may have to wait.
    onStep({ step: 'mana', batch: i });
    for (let waited = 0; ; waited += pollMs) {
      const m = await getMana(provider, sender);
      if (m.available >= rcLimit) break;
      if (m.mana < rcLimit) throw new ManaError('out_of_mana', { ...m, rcUsed: rcLimit });
      if (waited >= manaWaitMs) throw new ManaError('mana_reserved', { ...m, rcUsed: rcLimit });
      if (signal?.aborted) throw new AirdropError('stopped', 'Stopped. Batches already sent stay sent; continue any time.');
      await sleep(pollMs);
    }

    // A free place in the mempool (at most 10 waiting transactions per account).
    onStep({ step: 'slot', batch: i });
    let nonces;
    for (let waited = 0; ; waited += pollMs) {
      nonces = await getNonces(provider, sender);
      const waiting = nonces.pending !== null && nonces.pending > nonces.chain ? nonces.pending - nonces.chain : 0n;
      if (waiting < BigInt(PENDING_LIMIT - 1)) break;
      if (waited >= manaWaitMs) throw new AirdropError('busy', 'This account has too many transactions waiting. Wait a minute, then continue.');
      await sleep(pollMs);
    }
    const nonce = lastSent !== null && lastSent + 1n > nonces.next ? lastSent + 1n : nonces.next;
    await transaction.prepare({ rcLimit: rcLimit.toString(), nonce: encodeNonce(nonce) });
    transaction.transaction.signatures = [];
    const header = { ...transaction.transaction.header };
    const id = transaction.transaction.id;
    await verifyBatchTransaction(transaction.transaction, { token, sender, batch }, { chainId, network, header });

    onStep({ step: 'sign', batch: i });
    const signed = await transaction.sign();
    if (signed && signed !== transaction.transaction) transaction.transaction = signed;
    if (!transaction.transaction.signatures?.length) throw new AirdropError('not_signed', 'The wallet did not sign. Nothing more was sent.');
    // What the wallet hands back must be exactly what was built.
    await verifyBatchTransaction(transaction.transaction, { token, sender, batch }, { chainId, network, header });
    if (transaction.transaction.id !== id || Transaction.computeTransactionId(transaction.transaction.header) !== id) {
      throw new AirdropError('changed', 'The transaction is not the airdrop that was built (the wallet changed its id). Nothing was sent.');
    }

    onStep({ step: 'send', batch: i });
    let receipt;
    const entry = { status: 'unknown', transactionId: id, nonce: nonce.toString(), rcLimit: rcLimit.toString(), fromHeight: await headHeight(provider) };
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          receipt = await transaction.send({ broadcast: true });
          break;
        } catch (error) {
          // Refused because 10 are already waiting: not accepted, so the same signed one can go again.
          if (errorCode(error) === CODES.pending_limit && attempt < 20) {
            await sleep(pollMs);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      const code = errorCode(error);
      if (error instanceof SubmitUnknownError || error?.name === 'SubmitUnknownError' || code === null) {
        progress[i] = entry;
        save();
        lastSent = null;
        throw new AirdropError('unknown', `The node did not confirm batch ${i + 1} (transaction ${id}). It may or may not be sent. Wait two minutes, then click "Check what was sent" before sending again.`, { cause: error, batch: i });
      }
      progress[i] = { ...entry, status: 'failed', error: (explainError(error)?.message ?? String(error?.message ?? error)).slice(0, 300) };
      save();
      if (code === CODES.invalid_nonce) {
        throw new AirdropError('nonce', 'The node refused the transaction number: another app or tab may be sending from this wallet. Close it, then continue.', { cause: error, batch: i });
      }
      throw new AirdropError('refused', `Batch ${i + 1} was refused, so nothing more was sent: ${progress[i].error}`, { cause: error, batch: i });
    }
    if (receipt?.rpc_error) {
      progress[i] = entry;
      save();
      throw new AirdropError('unknown', `The node did not confirm batch ${i + 1} (transaction ${id}). Wait two minutes, then click "Check what was sent".`, { batch: i });
    }
    if (receipt?.reverted) {
      // The node took it, but it already fails: it will most likely fail in the block too.
      progress[i] = { ...entry, status: 'failed', error: `refused by the token: ${(receipt.logs ?? []).join('; ') || 'reverted'}`.slice(0, 300) };
      save();
      throw new AirdropError('refused', `The token refused batch ${i + 1}: ${progress[i].error}. Nothing more was sent.`, { batch: i });
    }
    const check = compareDelivered(batch, deliveredFromEvents(receipt, { token, sender }));
    lastSent = nonce;
    progress[i] = { ...entry, status: 'sent', eventsChecked: check.checked, short: check.short.map((s) => ({ address: s.address, planned: s.planned.toString(), got: s.got.toString() })) };
    pending.set(i, true);
    save();
    onStep({ step: 'sent', batch: i });
  }

  // Every batch sent in this run must reach a block, and go through there.
  const failedInBlock = [];
  for (const i of pending.keys()) {
    onStep({ step: 'wait', batch: i });
    let found = null;
    for (let waited = 0; ; waited += pollMs) {
      try {
        found = await findInBlocks(provider, progress[i].transactionId, progress[i].fromHeight);
      } catch {
        found = null;
      }
      if (found || waited >= waitMs) break;
      await sleep(pollMs);
    }
    if (!found) {
      progress[i] = { ...progress[i], status: 'unknown', error: 'not seen in a block yet' };
      save();
      throw new AirdropError('unknown', `Batch ${i + 1} was sent but is not in a block yet. Wait two minutes, then click "Check what was sent".`, { batch: i });
    }
    if (found.reverted === true) {
      progress[i] = { ...progress[i], status: 'failed', blockNumber: found.blockNumber, error: 'it failed in the block (the token refused it there), so nothing was sent in it' };
      failedInBlock.push(i + 1);
    } else {
      progress[i] = { ...progress[i], status: 'confirmed', blockNumber: found.blockNumber, blockChecked: found.reverted === false };
    }
    save();
  }
  if (failedInBlock.length) {
    throw new AirdropError('refused', `Batch ${failedInBlock.join(', ')} failed in the block, so its recipients got nothing. Check your balance, then continue to send it again.`);
  }
  onStep({ step: 'done' });
  return progress;
}

/**
 * After a batch was left 'unknown' or 'sent' (the page closed, or the node did not answer): asks
 * the chain whether its nonce was used (and, where the node can say, whether it went through). The sender must not send anything else from this wallet in
 * the meantime (the page says so).
 *   used, and nothing is waiting any more        -> 'confirmed'
 *   still waiting in the mempool                 -> stays as it is (try again in a minute)
 *   not used and nothing waiting                 -> null (not sent: it will be sent again)
 * Returns { progress, waiting } (waiting: true when something is still in the mempool).
 */
export async function resolveUnknown({ provider, sender, progress }) {
  const nonces = await getNonces(provider, sender);
  let waiting = false;
  for (const [i, p] of progress.entries()) {
    if (!p || (p.status !== 'unknown' && p.status !== 'sent')) continue;
    const n = BigInt(p.nonce);
    if (nonces.chain >= n) {
      // Its number was used. Where the node keeps transactions (public nodes do), also check that
      // it went through in its block.
      let outcome = null;
      const block = await blockOf(provider, p.transactionId);
      if (block) outcome = await receiptInBlock(provider, block, p.transactionId);
      else if (Number.isInteger(p.fromHeight)) {
        const found = await findInBlocks(provider, p.transactionId, p.fromHeight).catch(() => null);
        if (found?.reverted !== null && found?.reverted !== undefined) outcome = found.reverted ? 'reverted' : 'ok';
      }
      progress[i] = outcome === 'reverted'
        ? { ...p, status: 'failed', error: 'it failed in the block (the token refused it there), so nothing was sent in it' }
        : { ...p, status: 'confirmed', blockChecked: outcome === 'ok', error: undefined };
    } else if (nonces.pending !== null && nonces.pending >= n) {
      waiting = true;
    } else {
      progress[i] = null;
    }
  }
  return { progress, waiting };
}

/** Plain words for an error while measuring or sending. */
export function describeSendError(error) {
  if (error instanceof AirdropError) return error.message;
  if (error instanceof ManaError || error?.name === 'ManaError') {
    return error.kind === 'mana_reserved'
      ? 'Your Mana is held by the batches just sent. It frees up a few minutes after they are in a block. Click Continue then.'
      : `Not enough Mana for the next batch. ${error.message}`;
  }
  if (error?.fromWallet && /\b(reject(ed)?|denied|declined|cancell?ed by (the )?user|user (closed|cancell?ed))\b/i.test(String(error?.message ?? ''))) {
    return 'You said no in the wallet. Nothing more was sent. Batches already sent stay sent.';
  }
  return explainError(error)?.message ?? String(error?.message ?? error);
}

export { LIMITS };
