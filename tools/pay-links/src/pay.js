// Paying a Pay me link: ONE token transfer from the payer to the payee, with the request's memo, signed in
// the payer's own wallet (Kondor). This file never sees a private key: the wallet signs, the page sends.
//
// Safety steps (the same pattern as names and the allowance checker):
//  1. The link is checked (request.js), the node is on the network picked, the payer is the connected wallet.
//  2. The operation is built here with koilib's BUILT-IN token ABI (never one from the chain):
//     transfer { from: payer, to: payee, value: the amount in raw units, memo: "pay:<id>" }.
//  3. A dry run (koilib fixes, broadcast: false) sizes the Mana limit. Every transaction the wallet hands
//     back, the dry run's too, is checked field by field against what was built.
//  4. Sent; after the block, the payee's history shows the payment (findPayment). A node's history can
//     lag behind its blocks, so until it catches up the transfer event in the block's receipt counts,
//     added to what history already showed before paying (confirmedBy: 'history' or 'block').

import { Contract, Serializer, Transaction, utils } from 'koilib';
import { TEST_COPY_NOTE, WALLET_SAID_NO, saidNoIn, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { MAINNET_CHAIN_ID, TRANSFER_ENTRY, findPayment, memoFor } from './request.js';
import { decodeTokenEvent } from '../../wallet-history/src/history.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { sendAndWait } from '../../kit/src/send-and-wait.js';

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});

const REFUSE = 'The transaction is not the payment that was built';
const U64 = 2n ** 64n - 1n;
const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);
if (utils.tokenAbi.methods.transfer.entry_point !== TRANSFER_ENTRY) throw new Error('koilib token ABI changed: transfer entry point');

/** The transfer operation for a payment. Pure: nothing is signed or sent. */
export async function buildPayOperation({ token, from, to, raw, id, memo }) {
  const value = BigInt(raw);
  if (value <= 0n || value > U64) throw new Error('The amount must be more than 0.');
  if (from === to) throw new Error(memo === undefined ? 'This link asks you to pay yourself. Nothing was sent.' : 'That is your own wallet. Nothing was sent.');
  const contract = new Contract({ id: token, abi: utils.tokenAbi });
  const { operation } = await contract.functions.transfer({ from, to, value: value.toString(), memo: memo ?? memoFor(id) }, { onlyOperation: true });
  return operation;
}

/**
 * Throws unless tx is exactly one transfer of `raw` units of `token` from `from` to `to` with memo
 * "pay:<id>" (or `memo` when given: gift links send "gift:<note>"), paid by `from`, on the expected chain.
 * expect: { chainId, network, operation (compared exactly), header (fields that must not change) }.
 */
export async function verifyPayTransaction(tx, { token, from, to, raw, id, memo }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== from) refuse('another account pays for it');
  if (h.payee && h.payee !== from) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && isMainnetChainId(h.chain_id)) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && !isMainnetChainId(h.chain_id)) refuse('it is not for mainnet');
  if (expect.header) {
    for (const field of ['chain_id', 'rc_limit', 'nonce', 'payer', 'payee', 'operation_merkle_root']) {
      if (String(h[field] ?? '') !== String(expect.header[field] ?? '')) refuse(`the wallet changed its ${field}`);
    }
  }
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) refuse('it must have exactly one operation');
  const op = ops[0];
  const call = op?.call_contract;
  if (!call || Object.keys(op).length !== 1) refuse('the operation is not a contract call');
  if (Object.keys(call).some((k) => !['contract_id', 'entry_point', 'args'].includes(k))) refuse('the operation has extra parts');
  if (call.contract_id !== token) refuse('it calls another contract');
  if (Number(call.entry_point) !== TRANSFER_ENTRY) refuse('it is not a transfer');
  let args;
  try {
    args = await tokenSerializer.deserialize(call.args, 'token.transfer_args');
  } catch {
    refuse('its details cannot be read');
  }
  if (args.from !== from) refuse('it is not from your wallet');
  if (args.to !== to) refuse('it goes to another address');
  if (String(args.value ?? '0') !== BigInt(raw).toString()) refuse('it has another amount');
  if ((args.memo ?? '') !== (memo ?? memoFor(id))) refuse('it has another memo');
  if (expect.operation && call.args !== expect.operation.call_contract.args) refuse('the operation was changed');
}

async function checkNetwork(provider, network) {
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  return chainId;
}

/**
 * Pays `request` (checked, from request.js) from `payer`, signed by `signer` (the payer's wallet), sent
 * through `provider` (a koilib Provider; nodeUrl is the same node, for plain reads). raw = the amount in
 * the token's raw units (readRequestToken). Returns { transactionId, blockNumber, sent (raw, what this payment sent), arrived (raw, or null when
 * the node could not say), status, paid, rcUsed, confirmedBy }. Once the block kept the payment it never throws.
 * onSending(id) is called just before the signed payment is handed over; when it throws, nothing is sent.
 */
export async function payRequest({ provider, nodeUrl, signer, payer, request, raw, due: shownDue, allowUnchecked = false, network, waitMs = 90_000, onStep = () => {}, onSending = () => {}, readOptions = {}, confirmTries = 5, confirmPauseMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (signer.getAddress() !== payer) throw new Error('The connected wallet is not the wallet that pays. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const before = await findPayment(nodeUrl, request, raw, readOptions);
  if (before.status === 'paid') throw new Error('This request is already paid. Nothing was sent.');
  // A long history is only searched back so far: an older payment could be missed. The person must say
  // they know it is not paid yet (allowUnchecked) before paying.
  if (!before.complete && !allowUnchecked) throw new Error(`Only the newest ${before.searched} entries of the receiver's history could be checked, so an older payment may be missed. Ask them if it is still unpaid, tick the box, then pay. Nothing was sent.`);
  // Part paid already: send only what is left. The page shows that amount first (due); if the chain now
  // says something else, stop so the person sees the new amount before signing.
  const due = BigInt(raw) - before.paid;
  if (shownDue !== undefined && BigInt(shownDue) !== due) throw new Error('The node now says another amount is left to pay (its list may be a minute behind). Press Check again in a minute, read the box, then pay. Nothing was sent.');
  const target = { token: request.token, from: payer, to: request.to, raw: due, id: request.id };

  const operation = await buildPayOperation(target);
  const expect = { chainId, network, operation: JSON.parse(JSON.stringify(operation)) };
  const checkedSigner = {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const signed = await signer.signTransaction(tx);
      await verifyPayTransaction(signed ?? tx, target, expect);
      return signed;
    },
  };
  const transaction = new Transaction({ signer: checkedSigner, provider, options: { chainId, payer } });
  await transaction.pushOperation(operation);
  await verifyPayTransaction(transaction.transaction, target, expect);

  onStep('estimate');
  const estimate = await estimateMana(transaction);
  await verifyPayTransaction(transaction.transaction, target, expect);
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  await verifyPayTransaction(transaction.transaction, target, { ...expect, header });
  if (transaction.transaction.id !== id) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);

  onSending(id); // from here on it may be out
  const { receipt, blockId, blockNumber } = await sendAndWait({ transaction, provider, waitMs, onStep, retryNote: 'Press Check again in a minute: pay again only if it still says unpaid.' });
  onStep('confirm');
  // The node's account history can lag behind its blocks: look a few times, then fall back on the receipt.
  let after;
  for (let i = 0; i < confirmTries; i += 1) {
    after = await findPayment(nodeUrl, request, raw, readOptions).catch(() => after);
    if (after?.status === 'paid') break;
    if (i + 1 < confirmTries) await sleep(confirmPauseMs);
  }
  const result = { transactionId: transaction.transaction.id, blockNumber, sent: due, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed) };
  const mine = after?.payments.find((p) => p.txId === result.transactionId);
  if (mine) return { ...result, arrived: mine.arrived, status: after.status, paid: after.paid, confirmedBy: 'history' };
  // The receipt the block itself holds (not the one from sending, which the mempool made).
  const inBlock = await blockReceipt(provider, blockId, result.transactionId).catch(() => null);
  const arrived = arrivedInReceipt(inBlock, target) || null; // the block kept it, so "nothing" only means nobody could say
  const paid = (after ?? before).paid + (arrived ?? 0n);
  return { ...result, arrived, status: statusOf(paid, raw), paid, confirmedBy: 'block' };
}

const statusOf = (paid, raw) => (paid >= BigInt(raw) ? 'paid' : paid > 0n ? 'part' : 'unpaid');

/** How long a payment nobody could confirm keeps Pay off: by then it is in a block, or it never will be. */
export const HOLD_MS = 10 * 60_000;

/**
 * What a look at the history (findPayment's answer) means when this browser sent payments itself: a node's history can be
 * minutes behind its blocks, and the same money must not be asked for twice. sent = [{ txId, at (ms), blockNumber (when
 * its block kept it), arrived (raw, or null) }]. Returns { result (with my payments counted in), sent (without those
 * that clearly never landed), counted (one that counts though it is not listed, or null), waiting (one nobody can say
 * anything about yet, or null: then it is not known what is left to pay) }.
 */
export function withMyPayments(found, raw, sent, now = Date.now()) {
  let extra = 0n;
  let counted = null;
  let waiting = null;
  const keep = [];
  for (const mine of sent) {
    // Listed: still remembered, because the next answer may come from a machine that is behind.
    const entry = found.payments.find((p) => p.txId === mine.txId);
    if (entry) {
      keep.push({ ...mine, arrived: entry.arrived || mine.arrived || null });
    } else if (mine.arrived) {
      extra += mine.arrived;
      counted = mine;
      keep.push(mine);
    } else if (mine.blockNumber || now - mine.at < HOLD_MS) {
      waiting = mine;
      keep.push(mine);
    }
  }
  const paid = found.paid + extra;
  return { result: extra ? { ...found, paid, status: statusOf(paid, raw) } : found, sent: keep, counted, waiting };
}

const SENT_KEY = 'koinos-tools:paid:';
// One request on one network: a link with the same number but another receiver or token is another request.
export const sentKey = (network, { id, to, token }) => `${SENT_KEY}${network}:${id}:${to}:${token}`;

const SENT_KEPT_MS = 90 * 24 * 3600_000; // long after any node's history has caught up

/** What this browser kept about payments sent for a request; [] when there is nothing, or nothing that makes sense. */
export function recallSent(storage, network, request, now = Date.now()) {
  try {
    return parseSent(storage().getItem(sentKey(network, request)), now);
  } catch {
    return [];
  }
}

const parseSent = (text, now) => JSON.parse(text)
  .filter((m) => /^0x1220[0-9a-f]{64}$/.test(m?.txId) && Number.isFinite(m.at))
  .map((m) => ({
    txId: m.txId,
    at: Math.min(m.at, now),
    blockNumber: Number.isSafeInteger(m.blockNumber) && m.blockNumber > 0 ? m.blockNumber : undefined,
    arrived: /^[1-9]\d{0,19}$/.test(m.arrived) ? BigInt(m.arrived) : null,
  }));

/**
 * Brings the payments sent for a request up to date, for every tab of this browser, and returns them all. Only public
 * facts are kept: transaction, time, block, amount. What other tabs kept is read again first and never lost:
 *   mine = the payments this tab sent (added when missing: storage may be off or full);
 *   seen = what a look at the history learned (only updates what is known, so a payment another tab dropped stays gone);
 *   gone = ids that never landed (kept all the same once any tab saw their block);
 *   drop = ids the person asked the receiver about, and that never arrived: dropped whatever was seen.
 */
export function updateSent(storage, network, request, { mine = [], seen = [], gone = [], drop = [] } = {}, now = Date.now()) {
  const all = new Map(recallSent(storage, network, request, now).map((m) => [m.txId, m]));
  const learn = (m) => {
    const old = all.get(m.txId);
    all.set(m.txId, { txId: m.txId, at: old?.at ?? m.at, blockNumber: m.blockNumber ?? old?.blockNumber, arrived: m.arrived ?? old?.arrived ?? null });
  };
  mine.forEach(learn);
  seen.filter((m) => all.has(m.txId)).forEach(learn);
  for (const id of gone) if (!all.get(id)?.blockNumber && !all.get(id)?.arrived) all.delete(id);
  for (const id of drop) all.delete(id);
  const sent = [...all.values()];
  try {
    const store = storage();
    const key = sentKey(network, request);
    if (sent.length) store.setItem(key, JSON.stringify(sent.map((m) => ({ ...m, arrived: m.arrived ? String(m.arrived) : null }))));
    else store.removeItem(key);
    dropOldSent(store, key, now);
  } catch { /* storage is off or full: this tab still remembers its own until a reload */ }
  return sent;
}

function dropOldSent(store, current, now) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k) => k?.startsWith(SENT_KEY) && k !== current);
  for (const key of keys) {
    let newest = 0;
    try {
      newest = Math.max(0, ...parseSent(store.getItem(key), now).map((m) => m.at));
    } catch { /* junk: dropped */ }
    if (now - newest > SENT_KEPT_MS) store.removeItem(key);
  }
}

/** The receipt of transaction `id` as stored with block `blockId`, or null. */
export async function blockReceipt(provider, blockId, id) {
  if (!blockId) return null;
  const answer = await provider.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true });
  const receipts = answer?.block_items?.[0]?.receipt?.transaction_receipts;
  return (Array.isArray(receipts) ? receipts : []).find((r) => r?.id === id) ?? null;
}

/**
 * The number of the block on the main chain that holds transaction `id` and did not refuse it, or null when none does.
 * Throws when the node cannot say: that is never the same as "it did not land".
 */
export async function blockHolding(provider, id) {
  const found = await provider.call('transaction_store.get_transactions_by_id', { transaction_ids: [id] });
  if (!found || typeof found !== 'object') throw new Error('The node did not say whether the payment is on the chain.');
  const blocks = (found.transactions ?? []).filter((t) => t?.transaction?.id === id).flatMap((t) => t.containing_blocks ?? []);
  if (!blocks.length) return null;
  const head = await provider.call('chain.get_head_info', {});
  for (const blockId of blocks) {
    const byId = await provider.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true });
    const item = byId?.block_items?.[0];
    if (!item?.block_height || !item.receipt) throw new Error('The node did not show the block of the payment.');
    const at = await provider.call('block_store.get_blocks_by_height', { head_block_id: head.head_topology.id, ancestor_start_height: item.block_height, num_blocks: 1, return_block: false, return_receipt: false });
    const main = at?.block_items?.[0]?.block_id;
    if (!main) throw new Error('The node did not show the block of the payment.');
    const receipt = (item.receipt.transaction_receipts ?? []).find((r) => r?.id === id);
    if (main === blockId && !receipt?.reverted) return Number(item.block_height);
  }
  return null;
}

/** What the token's transfer events in a receipt say arrived from the payer at the payee (raw units). */
export function arrivedInReceipt(receipt, { token, from, to, raw }) {
  if (!receipt || receipt.reverted) return 0n;
  const sum = (Array.isArray(receipt.events) ? receipt.events : [])
    .filter((e) => e?.source === token)
    .map((e) => decodeTokenEvent(e.name, e.data))
    .filter((ev) => ev?.kind === 'transfer' && ev.from === from && ev.to === to)
    .reduce((s, ev) => s + ev.value, 0n);
  return sum < raw ? sum : raw;
}

// Plain words for an error while paying. step is the last onStep() value.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (error?.name === 'SubmitUnknownError') return message;
  if (error?.unconfirmed || error?.revertedInBlock) return message; // sent: these words say what happened and what to do
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted/i.test(message)) {
    return 'The payment was sent, but the node did not confirm it in time. Press Check again in a minute before paying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}
