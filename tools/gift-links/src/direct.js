// Gifts that just arrive (Carl, 2026-12-06: "Gifts and tips shouldn't need to be claimed. They should just
// arrive with an informative note"). A gift is ONE token transfer from the giver to the friend, signed and
// paid (Mana) in the giver's own wallet, with the public memo "gift:<note>". Nothing to claim: the coins are
// in the friend's wallet in the next block, and their history shows "Gift of 50 KOIN from 1abc…: Happy
// birthday". The gift contract (gifts.js) is only for a friend who has no wallet address yet.
//
// This file never sees a private key: the wallet signs, the page sends. Same safety steps as Pay me links
// (tools/pay-links/src/pay.js, whose checks it reuses):
//  1. The friend's address is checked (checksum, not the giver), the node is on the network picked, and the
//     signer is the connected wallet.
//  2. The operation is built with koilib's BUILT-IN token ABI: transfer { from, to, value, memo }.
//  3. A dry run sizes the Mana limit. Every transaction the wallet hands back, the dry run's too, is checked
//     field by field against what was built (one operation, this token, this amount, this memo, the giver pays).
//  4. Sent; after the block, the block's own receipt says what arrived.

import { Transaction } from 'koilib';
import { estimateMana } from '../../koilib-fixes/src/index.js';
import { arrivedInReceipt, blockReceipt, buildPayOperation, verifyPayTransaction } from '../../pay-links/src/pay.js';
import { MAINNET_CHAIN_ID, TRANSFER_ENTRY, cleanNote, paymentsInMany, readTransferArgs } from '../../pay-links/src/request.js';
import { readHistoryPage } from '../../wallet-history/src/history.js';
import { validAddress } from './gifts.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const GIFT_MEMO = 'gift:';
export const NOTE_MAX = 100; // characters of the note (public on the chain)
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const U64 = 2n ** 64n - 1n;

/** The memo a gift carries: "gift:" and the note, cleaned to one plain line. Public on the chain. */
export const giftMemo = (note) => `${GIFT_MEMO}${cleanNote(note, NOTE_MAX)}`;

/** The note of a gift memo ('' for a gift with no note), or null when the memo is not a gift's. */
export function readGiftMemo(memo) {
  if (typeof memo !== 'string' || !memo.startsWith(GIFT_MEMO)) return null;
  return cleanNote(memo.slice(GIFT_MEMO.length), NOTE_MAX);
}

/** Checks a gift before anything is built. Returns { token, from, to, raw, memo }; throws plain words. */
export function checkGift({ token, from, to, raw, note = '' }) {
  if (!ADDRESS.test(String(token ?? ''))) throw new Error('Pick the token to give. Nothing was sent.');
  if (!ADDRESS.test(String(to ?? ''))) throw new Error('Type or pick who gets the gift. Nothing was sent.');
  if (!validAddress(to)) throw new Error('That wallet address has a typo (its checksum does not match). Copy it again. Nothing was sent.');
  if (to === from) throw new Error('That is your own wallet. Nothing was sent.');
  if (to === token) throw new Error('That is the token\'s own address, not a wallet. Nothing was sent.');
  const value = BigInt(raw ?? 0);
  if (value <= 0n || value > U64) throw new Error('The amount must be more than 0. Nothing was sent.');
  if (String(note ?? '').length > NOTE_MAX) throw new Error(`The note can be at most ${NOTE_MAX} characters. Nothing was sent.`);
  return { token, from, to, raw: value, memo: giftMemo(note) };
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
 * Sends a gift: `raw` units of `token` from `from` (the connected wallet; `signer` signs and pays the Mana)
 * to `to`, with the note in the memo. onSent(id) is called once the node took it. Returns { transactionId,
 * blockNumber, arrived (raw, from the block's receipt; null when the node could not give that receipt), rcUsed, memo }.
 */
export async function sendGift({ provider, signer, from, to, token, raw, note = '', network, waitMs = 90_000, onStep = () => {}, onSent = () => {} }) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  if (signer.getAddress() !== from) throw new Error('The connected wallet is not the wallet that gives. Nothing was sent.');
  const target = checkGift({ token, from, to, raw, note });
  onStep('check');
  const chainId = await checkNetwork(provider, network);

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
  const transaction = new Transaction({ signer: checkedSigner, provider, options: { chainId, payer: from } });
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
  if (transaction.transaction.id !== id) throw new Error('The transaction is not the gift that was built (the wallet changed its id). Nothing was sent.');

  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The token refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onSent(transaction.transaction.id);
  onStep('wait');
  const { blockId, blockNumber } = await transaction.wait('byBlock', waitMs);
  onStep('confirm');
  // The receipt the block itself holds (not the one from sending, which the mempool made).
  const inBlock = await blockReceipt(provider, blockId, transaction.transaction.id);
  if (inBlock?.reverted) {
    const error = new Error(`The block reverted the gift, so nothing was given (the Mana it used is still spent): ${(inBlock.logs ?? []).join('; ') || 'no reason given'}`);
    error.revertedInBlock = true;
    throw error;
  }
  return {
    transactionId: transaction.transaction.id,
    blockNumber,
    arrived: inBlock ? arrivedInReceipt(inBlock, target) : null,
    rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed),
    memo: target.memo,
  };
}

/**
 * The gifts in one history item (from readHistoryPage) that reached `address`: transfers to it with a
 * "gift:" memo, in a transaction that did not fail, counted by what the token's events say arrived (the
 * same sharing-out as Pay me links). Returns [{ txId, token, from, sent, arrived, note }].
 */
export function giftsIn(item, address) {
  if (item?.kind !== 'tx' || item.reverted) return [];
  const byToken = new Map(); // token -> memos of gift transfers to address
  for (const op of item.operations ?? []) {
    if (op.kind !== 'call' || op.entryPoint !== TRANSFER_ENTRY) continue;
    const a = readTransferArgs(op.args);
    if (!a || a.to !== address || a.from === address || readGiftMemo(a.memo) === null) continue;
    if (!byToken.has(op.contract)) byToken.set(op.contract, []);
    if (!byToken.get(op.contract).includes(a.memo)) byToken.get(op.contract).push(a.memo);
  }
  const out = [];
  for (const [token, memos] of byToken) {
    const found = paymentsInMany(item, { token, payee: address, memos });
    memos.forEach((memo, i) => {
      for (const p of found[i]) if (p.arrived > 0n) out.push({ txId: p.txId, token, from: p.from, sent: p.sent, arrived: p.arrived, note: readGiftMemo(memo) });
    });
  }
  return out;
}

/**
 * Gifts `address` received, newest first, from its newest `maxEntries` history entries.
 * Returns { gifts, searched, complete }.
 */
export async function giftsReceived(url, address, { maxEntries = 300, pageSize = 100, ...options } = {}) {
  if (!ADDRESS.test(String(address ?? ''))) throw new Error('Paste a Koinos address (it starts with 1).');
  const gifts = [];
  let before = null;
  let searched = 0;
  let complete = false;
  while (searched < maxEntries) {
    const { items, next } = await readHistoryPage(url, address, { before, limit: Math.min(pageSize, maxEntries - searched), ...options });
    for (const item of items) gifts.push(...giftsIn(item, address));
    searched += items.length;
    if (next === null || items.length === 0) {
      complete = true;
      break;
    }
    before = next;
  }
  return { gifts, searched, complete };
}
