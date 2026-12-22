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
import { ManaError, SubmitUnknownError, TEST_COPY_NOTE, WALLET_SAID_NO, saidNoIn, estimateMana, explainError, getMana } from '../../koilib-fixes/src/index.js';
import { CODES, PENDING_LIMIT, encodeNonce, errorCode, getNonces } from '../../fast-tx-research/src/back-to-back.js';
import { MAINNET_CHAIN_ID, assertExact64, assertNetwork } from '../../allowances/src/allowances.js';
import { base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { assertSameCode } from './audit.js';
import { LIMITS } from './plan.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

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
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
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
 * Looks for any of `txIds` in the blocks from `fromHeight` up to the head (on the head's own chain),
 * and says whether it went through there. Returns { id, blockId, blockNumber, reverted } or null.
 * reverted is null when the node gave no receipt. koilib's own wait('byBlock') only looks at blocks
 * made after it starts waiting, so it misses a transaction already in a block, which is common when
 * several were sent back to back. Read only.
 */
// A batch's transaction is in a block soon after it is sent, or never (the mempool drops it after
// about 2 minutes). So only this many blocks after it was sent are searched (about 100 minutes).
export const SEARCH_BLOCKS = 2000;

export async function findInBlocks(provider, txIds, fromHeight, head) {
  const ids = new Set(Array.isArray(txIds) ? txIds : [txIds]);
  const h = head ?? (await provider.call('chain.get_head_info', {}))?.head_topology;
  const top = Math.min(Number(h?.height ?? 0), (Number(fromHeight) || 1) + SEARCH_BLOCKS);
  for (let start = Math.max(1, Number(fromHeight) || 1); start <= top; start += 100) {
    const r = await provider.call('block_store.get_blocks_by_height', {
      head_block_id: h.id, ancestor_start_height: String(start), num_blocks: Math.min(100, top - start + 1), return_block: true, return_receipt: true,
    });
    for (const item of r?.block_items ?? []) {
      const tx = (item?.block?.transactions ?? []).find((t) => ids.has(t?.id));
      if (!tx) continue;
      const receipt = (item?.receipt?.transaction_receipts ?? []).find((x) => x?.id === tx.id);
      return { id: tx.id, blockId: item.block_id, blockNumber: Number(item.block_height), reverted: receipt ? Boolean(receipt.reverted) : null };
    }
  }
  return null;
}

async function headInfo(provider) {
  const info = await provider.call('chain.get_head_info', {});
  return { topology: info?.head_topology, height: Number(info?.head_topology?.height ?? 0), irreversible: Number(info?.last_irreversible_block ?? 0) };
}

// Where a batch's transaction is, on the head's own chain only (a block from an abandoned fork
// never counts), looking from the height where the batch was sent. Returns findInBlocks' answer or null.
async function locate(provider, entry, head) {
  return findInBlocks(provider, entry.transactionIds ?? [], entry.fromHeight ?? 1, head.topology);
}

// ---- the state of each batch ----
//
// progress[i] is null (never tried) or { status, nonce, transactionIds, fromHeight, ... }.
// Once a batch was tried with a transaction number (nonce), it is only ever tried again with THAT
// number, until the chain settles it. Two transactions with the same number can never both go
// through, so a batch can never be paid twice, whatever a node or the page was told.
//   sent       the node took it; not settled yet
//   unknown    the node did not say, or said no: it may or may not be out there
//   retry      its number was not used and nothing is waiting: it is sent again with the same number
//   confirmed  its own transaction is in a block and went through
//   failed     its own transaction failed in a block that can no longer change: it may get a new number
//   check      its number was used by some other transaction: a person must check (nothing is re-sent)
export const STATUSES = Object.freeze(['sent', 'unknown', 'retry', 'confirmed', 'failed', 'check']);

const FAILED_WORDS = 'it failed in its block (the token refused it there), so its recipients got nothing';

/**
 * Settles every batch that is 'sent' or 'unknown', from what the chain says. Read only.
 * Returns { progress, waiting, check }: waiting is true when something is still waiting for a block
 * (or for its block to be final); check counts batches a person must look at.
 */
export async function resolveUnknown({ provider, sender, progress }) {
  const nonces = await getNonces(provider, sender);
  const head = await headInfo(provider);
  let waiting = false;
  for (const [i, p] of progress.entries()) {
    if (!p) continue;
    const unsettled = p.status === 'unknown' || p.status === 'sent';
    const notFinal = p.status === 'confirmed' && p.final !== true;
    if (!unsettled && !notFinal) continue;
    const n = BigInt(p.nonce);
    if (nonces.chain < n) {
      if (nonces.pending !== null && nonces.pending >= n) waiting = true;
      else progress[i] = { ...p, status: 'retry' };
      continue;
    }
    const found = await locate(provider, p, head);
    if (!found) {
      progress[i] = { ...p, status: 'check', error: 'its transaction number was used by another transaction from this wallet, so we cannot tell whether these recipients were paid' };
    } else if (found.reverted === true) {
      if (found.blockNumber <= head.irreversible) progress[i] = { ...p, status: 'failed', blockNumber: found.blockNumber, error: FAILED_WORDS };
      else {
        progress[i] = { ...p, status: 'sent', final: undefined, blockNumber: found.blockNumber, error: `${FAILED_WORDS}. It can be sent again once that block is final (about 3 minutes)` };
        waiting = true;
      }
    } else if (found.reverted === null) {
      // No receipt from this node. A batch already confirmed (with a receipt) whose block is now final is done;
      // anything else is not settled yet.
      if (notFinal && found.blockNumber <= head.irreversible) progress[i] = { ...p, status: 'confirmed', blockNumber: found.blockNumber, final: true };
      else waiting = true;
    } else {
      progress[i] = { ...p, status: 'confirmed', blockNumber: found.blockNumber, final: found.blockNumber <= head.irreversible, error: undefined };
    }
  }
  return { progress, waiting, check: progress.filter((p) => p?.status === 'check').length };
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
 *   onStep({ step, batch }): 'settle', 'check', 'mana', 'slot', 'sign', 'send', 'sent', 'wait', 'done'.
 *   manaWaitMs: how long to wait for held Mana to free up before giving up (default 6 minutes).
 *   signal: an AbortSignal; stops before the next batch.
 * Entry: { status (see STATUSES), nonce, transactionIds, transactionId, fromHeight, rcLimit,
 *          blockNumber?, final?, short?: [{ address, planned, got }], eventsChecked?, error? }.
 * Batches left 'sent' or 'unknown' are settled first (resolveUnknown); 'retry' batches go again with
 * their own number; 'failed' ones (final) get a new number; 'check' stops everything.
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
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const save = () => onProgress(progress);

  // First settle anything left from before: nothing is sent while an earlier try is unsettled.
  // Confirmed but not yet final counts too: if a reorg dropped that block, its recipients must be sent again.
  if (progress.some((p) => p?.status === 'sent' || p?.status === 'unknown' || (p?.status === 'confirmed' && p.final !== true))) {
    onStep({ step: 'settle' });
    const r = await resolveUnknown({ provider, sender, progress });
    save();
    if (r.waiting) throw new AirdropError('waiting', 'Some transactions are still waiting for a block (or for their block to be final). Wait a minute or two, then continue.');
  }
  if (progress.some((p) => p?.status === 'check')) {
    throw new AirdropError('check', 'A transaction number of this airdrop was used by another transaction from this wallet, so we cannot tell whether those recipients were paid. Check their balances; send to them in a new airdrop only if they got nothing.');
  }

  const sentNow = [];
  let lastSent = null;
  let stoppedBy = null;
  // Batches that keep their own number go first, lowest number first; then the rest in order.
  const retries = batches.map((_, i) => i).filter((i) => progress[i]?.status === 'retry')
    .sort((x, y) => (BigInt(progress[x].nonce) < BigInt(progress[y].nonce) ? -1 : 1));
  const others = batches.map((_, i) => i).filter((i) => !progress[i] || progress[i].status === 'failed');
  for (const i of [...retries, ...others]) {
    const batch = batches[i];
    const before = progress[i];
    if (signal?.aborted) {
      stoppedBy = new AirdropError('stopped', 'Stopped. Batches already sent stay sent; continue any time.');
      break;
    }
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
      await sleep(pollMs);
    }

    // A free place in the mempool (at most 10 waiting transactions per account).
    onStep({ step: 'slot', batch: i });
    let nonces;
    for (let waited = 0; ; waited += pollMs) {
      nonces = await getNonces(provider, sender);
      const waitingNow = nonces.pending !== null && nonces.pending > nonces.chain ? nonces.pending - nonces.chain : 0n;
      if (waitingNow < BigInt(PENDING_LIMIT - 1)) break;
      if (waited >= manaWaitMs) throw new AirdropError('busy', 'This account has too many transactions waiting. Wait a minute, then continue.');
      await sleep(pollMs);
    }
    let nonce;
    if (before?.status === 'retry') {
      // Tried before and never used: only ever again with the same number.
      nonce = BigInt(before.nonce);
      const next = lastSent !== null && lastSent + 1n > nonces.next ? lastSent + 1n : nonces.next;
      if (next !== nonce) {
        progress[i] = { ...before, status: 'unknown' };
        save();
        throw new AirdropError('unknown', `Batch ${i + 1} must be sent again with its own transaction number, but the wallet's next number has changed. Click "Check what was sent".`);
      }
    } else {
      nonce = lastSent !== null && lastSent + 1n > nonces.next ? lastSent + 1n : nonces.next;
    }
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

    // From here on the batch belongs to this number: record it before anything goes out.
    const ids = [...new Set([...(before?.status === 'retry' ? before.transactionIds ?? [] : []), id])];
    const head = await headInfo(provider);
    const fromHeight = before?.status === 'retry' ? Math.min(before.fromHeight ?? head.height, head.height) : head.height;
    progress[i] = { status: 'unknown', nonce: nonce.toString(), transactionIds: ids, transactionId: id, rcLimit: rcLimit.toString(), fromHeight };
    // The caller must be able to keep this (onProgress may throw, for example when the browser
    // cannot save): otherwise a reload would forget the number and send the batch again.
    try {
      await onProgress(progress);
    } catch (error) {
      progress[i] = before ?? null;
      throw new AirdropError('not_saved', `Could not save the airdrop's progress, so batch ${i + 1} was not sent: ${String(error?.message ?? error)}`, { cause: error });
    }

    onStep({ step: 'send', batch: i });
    let receipt;
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          receipt = await transaction.send({ broadcast: true });
          break;
        } catch (error) {
          // Refused because 10 are already waiting: not taken, so the same signed one can go again.
          if (errorCode(error) === CODES.pending_limit && attempt < 20) {
            await sleep(pollMs);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      // Whatever the node said, the batch keeps its number and stays "unknown" until the chain
      // settles it: a node that says no may still have passed it on.
      const words = (explainError(error)?.message ?? String(error?.message ?? error)).slice(0, 300);
      progress[i] = { ...progress[i], error: words };
      save();
      stoppedBy = new AirdropError('unknown', `Batch ${i + 1} was not confirmed by the node (${words}). Nothing more was sent. Wait two minutes, then click "Check what was sent" before you continue.`, { cause: error, batch: i });
      break;
    }
    if (receipt?.rpc_error) {
      stoppedBy = new AirdropError('unknown', `The node did not confirm batch ${i + 1}. Nothing more was sent. Wait two minutes, then click "Check what was sent".`, { batch: i });
      break;
    }
    lastSent = nonce;
    const check = compareDelivered(batch, deliveredFromEvents(receipt, { token, sender }));
    progress[i] = { ...progress[i], status: 'sent', eventsChecked: check.checked, short: check.short.map((x) => ({ address: x.address, planned: x.planned.toString(), got: x.got.toString() })) };
    if (receipt?.reverted) progress[i].error = `the node expects it to fail: ${(receipt.logs ?? []).join('; ') || 'reverted'}`.slice(0, 300);
    sentNow.push(i);
    save();
    onStep({ step: 'sent', batch: i });
    if (receipt?.reverted) {
      // It is waiting and will most likely fail in its block: send nothing more, see what happens.
      stoppedBy = new AirdropError('refused', `The token is expected to refuse batch ${i + 1} (${progress[i].error}). Nothing more was sent.`, { batch: i });
      break;
    }
  }

  // Every batch sent in this run is followed to its block.
  for (const i of sentNow) {
    onStep({ step: 'wait', batch: i });
    for (let waited = 0; ; waited += pollMs) {
      let found = null;
      try {
        found = await findInBlocks(provider, progress[i].transactionIds, progress[i].fromHeight);
      } catch { found = null; }
      if (found) {
        if (found.reverted === null) break; // no receipt from this node: stays 'sent', settled later
        progress[i] = found.reverted
          ? { ...progress[i], blockNumber: found.blockNumber, error: `${FAILED_WORDS}. It can be sent again once that block is final (about 3 minutes)` }
          : { ...progress[i], status: 'confirmed', blockNumber: found.blockNumber, final: false };
        break;
      }
      if (waited >= waitMs) break;
      await sleep(pollMs);
    }
    save();
  }
  if (stoppedBy) throw stoppedBy;
  const unsettled = progress.map((p, i) => (p?.status === 'sent' ? i + 1 : null)).filter(Boolean);
  if (unsettled.length) {
    const failedIn = unsettled.filter((n) => progress[n - 1].error);
    throw new AirdropError(failedIn.length ? 'refused' : 'unknown', failedIn.length
      ? `Batch ${failedIn.join(', ')} failed in its block, so its recipients got nothing. In about 3 minutes, click Continue to send it again.`
      : `Batch ${unsettled.join(', ')} was sent but is not in a block yet. Wait two minutes, then click "Check what was sent".`);
  }
  onStep({ step: 'done' });
  return progress;
}

/** Plain words for an error while measuring or sending. */
export function describeSendError(error) {
  if (error instanceof AirdropError) return error.message;
  if (error instanceof ManaError || error?.name === 'ManaError') {
    return error.kind === 'mana_reserved'
      ? 'Your Mana is held by the batches just sent. It frees up a few minutes after they are in a block. Click Continue then.'
      : `Not enough Mana for the next batch. ${error.message}`;
  }
  if (error?.fromWallet && WALLET_SAID_NO.test(String(error?.message ?? ''))) {
    const said = /^Stopped waiting/.test(String(error.message)) ? saidNoIn(error) : 'You said no in the wallet.';
    return error?.afterTestRun
      ? `${said} Batches already sent stay sent. ${TEST_COPY_NOTE}`
      : `${said} Nothing more was sent. Batches already sent stay sent.`;
  }
  return explainError(error)?.message ?? String(error?.message ?? error);
}

export { LIMITS };
