// Faster back-to-back transactions on Koinos, with what the nodes already ship.
//
// Research item 18. The findings and the design are in docs/research/fast-back-to-back-transactions.md.
// In short (measured on the local test chain, koinos chain v1.5.2 and mempool v1.5.0):
//  - Since chain v1.4 and mempool v1.5 (Feb 2025) a node accepts the next transaction from an
//    account while the last one is still pending, as long as its nonce is the PENDING nonce + 1 (mempool.get_pending_nonce).
//    koilib 10 asks for the nonce in chain state (chain.get_account_nonce), so its second
//    transaction before a block gets the same nonce and is refused (code -201, invalid nonce).
//  - At most 10 transactions per account may wait in the mempool (code -206).
//  - A dry run (broadcast: false) is checked against the CHAIN nonce, not the pending one.
//  - The mempool holds each pending transaction's whole Mana limit, and keeps holding it until the
//    block is final (60 blocks), so the limit must be small: sized from a dry run.
//  - A transaction is checked against the last block, not against the transactions waiting before
//    it. One that needs an earlier pending transaction (spend tokens that are still arriving) is
//    refused, and one that an earlier pending transaction breaks (spend the same tokens twice) is
//    accepted and fails in the block, still paying Mana. Only pipeline independent transactions.
//
// BackToBackSender puts that together: one queue per account, the nonce counted from the pending
// nonce, the Mana limit from a dry run (koilib fixes, estimateMana), and clear errors.
// It never sees a private key: signing happens in the koilib signer or wallet the caller passes in.
// With a browser wallet, each send asks for two signatures (the dry run and the real one), unless
// the caller gives rcLimit.

import { Transaction, utils } from 'koilib';
import { estimateMana, explainError, getMana, ManaError, SubmitUnknownError } from '../../koilib-fixes/src/index.js';

// The node's default pending-transaction-limit (koinos-chain src/koinos_chain.cpp).
export const PENDING_LIMIT = 10;
// Error codes in the node's answers (koinos-proto koinos/chain/error.proto).
export const CODES = Object.freeze({ invalid_nonce: -201, pending_limit: -206 });

const MAX_NONCE = (1n << 64n) - 1n;

// A nonce is a koinos.chain.value_type with uint64_value set: field 5, varint. koilib sends it
// base64url encoded. Done by hand, so no koilib internals are needed.
export function encodeNonce(n) {
  let value = BigInt(n);
  if (value < 0n || value > MAX_NONCE) throw new RangeError(`nonce out of range: ${n}`);
  const bytes = [0x28];
  do {
    let byte = Number(value & 0x7fn);
    value >>= 7n;
    if (value > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (value > 0n);
  return utils.encodeBase64url(new Uint8Array(bytes));
}

// The inverse. '' or undefined (the node's answer when nothing is pending) gives null.
export function decodeNonce(encoded) {
  if (encoded === undefined || encoded === null || encoded === '') return null;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(encoded)) throw new TypeError(`not a base64url nonce: ${JSON.stringify(encoded)}`);
  const bytes = utils.decodeBase64url(encoded.replace(/=+$/, ''));
  if (bytes.length < 2 || bytes[0] !== 0x28) throw new TypeError(`not a uint64 nonce: ${encoded}`);
  // Only the shortest form (as protobuf writes it): no trailing zero byte after a continuation.
  if (bytes.length > 2 && bytes[bytes.length - 1] === 0) throw new TypeError(`broken nonce: ${encoded}`);
  let value = 0n;
  let shift = 0n;
  for (let i = 1; i < bytes.length; i++) {
    value |= BigInt(bytes[i] & 0x7f) << shift;
    shift += 7n;
    const last = (bytes[i] & 0x80) === 0;
    if (last !== (i === bytes.length - 1) || shift > 70n) throw new TypeError(`broken nonce: ${encoded}`);
  }
  if (value > MAX_NONCE) throw new TypeError(`nonce out of range: ${encoded}`);
  return value;
}

/**
 * The account's nonce in chain state, the highest nonce waiting in the mempool (null if none),
 * and the nonce the next transaction must use. BigInt values.
 */
export async function getNonces(provider, account) {
  const [chainAnswer, pendingAnswer] = await Promise.all([
    provider.call('chain.get_account_nonce', { account }),
    provider.call('mempool.get_pending_nonce', { payee: account }),
  ]);
  const chain = decodeNonce(chainAnswer?.nonce) ?? 0n;
  const pending = decodeNonce(pendingAnswer?.nonce);
  const last = pending !== null && pending > chain ? pending : chain;
  return { chain, pending, next: last + 1n };
}

// The node's error code, from a koilib error ({"error": "...", "code": -201}), or null.
export function errorCode(error) {
  try {
    const data = JSON.parse(String(error?.message ?? ''));
    return Number.isInteger(data?.code) ? data.code : null;
  } catch {
    return null;
  }
}

export class BackToBackError extends Error {
  constructor(kind, message, details = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined);
    this.name = 'BackToBackError';
    this.kind = kind;
    Object.assign(this, details);
  }
}

export const MESSAGES = Object.freeze({
  pending_limit:
    `This account already has ${PENDING_LIMIT} transactions waiting for a block. Nothing was sent. Wait for the next block, then try again.`,
  nonce_changed:
    'The node refused this transaction: its number was already used, maybe by another app or tab sending ' +
    'from this account at the same time. Check the account\'s recent transactions before you try again.',
  needs_pending:
    'This transaction depends on one that is not in a block yet, so the node refused it. Nothing was sent. ' +
    'Wait for the next block, then send it.',
});

function assertProvider(provider) {
  if (!provider || typeof provider.call !== 'function' || typeof provider.sendTransaction !== 'function') {
    throw new TypeError('pass a koilib Provider (or TimeoutProvider)');
  }
}

/**
 * Sends transactions from one account one after another without waiting for blocks.
 *
 *   const sender = new BackToBackSender({ provider, signer });
 *   const a = await sender.send(async (tx) => { await tx.pushOperation(koin.transfer, {...}); });
 *   const b = await sender.send(async (tx) => { await tx.pushOperation(koin.transfer, {...}); });
 *   await b.transaction.wait();          // both are usually in the same block
 *
 * send(build, { rcLimit }) builds a koilib Transaction with build(tx), sizes its Mana limit from a
 * dry run (or uses rcLimit), gives it the next pending nonce, signs it and sends it.
 * It returns { transaction, receipt, nonce, rcLimit } once the node has accepted it into the mempool.
 * Calls are queued, so the nonces never clash within one sender. Use one sender per account.
 */
export class BackToBackSender {
  // Use koilib fixes' TimeoutProvider: with a plain Provider, a node that never answers holds the
  // queue forever. The same goes for a wallet that never answers a signing request.
  constructor({ provider, signer, marginPercent, extraRc } = {}) {
    assertProvider(provider);
    if (!signer || typeof signer.getAddress !== 'function' || typeof signer.signTransaction !== 'function') {
      throw new TypeError('pass a koilib Signer or a wallet signer');
    }
    this.provider = provider;
    this.signer = signer;
    this.account = signer.getAddress();
    this.manaOptions = { ...(marginPercent !== undefined && { marginPercent }), ...(extraRc !== undefined && { extraRc }) };
    this.queue = Promise.resolve();
    // The last nonce this sender had accepted. The mempool learns about a transaction a moment
    // after the node accepts it, so its pending nonce can lag behind for a short while.
    this.lastSent = null;
  }

  send(build, options = {}) {
    if (typeof build !== 'function') throw new TypeError('send(build): build(tx) adds the operations');
    const next = this.queue.then(() => this.sendNow(build, options));
    this.queue = next.catch(() => {});
    return next;
  }

  async sendNow(build, { rcLimit } = {}) {
    const transaction = new Transaction({ signer: this.signer, provider: this.provider });
    await build(transaction);
    if (!transaction.transaction.operations?.length) throw new TypeError('build(tx) added no operations');
    const header = transaction.transaction.header ?? {};
    if ((header.payer && header.payer !== this.account) || header.payee) {
      throw new TypeError('BackToBackSender only sends transactions its own signer pays for');
    }

    let limit;
    if (rcLimit !== undefined) {
      limit = BigInt(rcLimit);
      if (limit <= 0n) throw new TypeError('rcLimit must be more than 0');
      const { available, ...status } = await getMana(this.provider, this.account);
      if (limit > available) throw new ManaError(limit > status.mana ? 'rc_limit_over_mana' : 'mana_reserved', { ...status, available });
    } else {
      // The dry run is checked against the CHAIN nonce, so estimateMana lets koilib fill that one in.
      try {
        limit = (await estimateMana(transaction, this.manaOptions)).rcLimit;
      } catch (error) {
        // A transaction that needs an earlier pending one fails its dry run the same way.
        if (error.explained?.kind === 'reverted') error.pendingHint = MESSAGES.needs_pending;
        throw error;
      }
    }

    const fromNode = (await getNonces(this.provider, this.account)).next;
    const nonce = this.lastSent !== null && this.lastSent + 1n > fromNode ? this.lastSent + 1n : fromNode;
    // prepare() puts these into the header (replacing the dry run's nonce and limit) and sets a new id.
    await transaction.prepare({ rcLimit: limit.toString(), nonce: encodeNonce(nonce) });
    transaction.transaction.signatures = [];

    // What was built, to compare with what the signer gives back.
    const built = JSON.stringify({ id: transaction.transaction.id, header: transaction.transaction.header, operations: transaction.transaction.operations });
    const signed = await transaction.sign();
    if (signed && signed !== transaction.transaction) transaction.transaction = signed;
    if (!transaction.transaction.signatures?.length) throw new Error('the signer did not sign the transaction');
    // The signed transaction must be exactly the one built: same id, header (nonce, limit, payer,
    // chain id, operations hash) and operations.
    const t = transaction.transaction;
    const h = t.header ?? {};
    const same = JSON.stringify({ id: t.id, header: t.header, operations: t.operations }) === built
      && t.id === Transaction.computeTransactionId(h)
      && h.nonce === encodeNonce(nonce) && h.rc_limit === limit.toString() && h.payer === this.account && !h.payee;
    if (!same) throw new Error('the signer changed the transaction; nothing was sent');

    let receipt;
    try {
      receipt = await transaction.send({ broadcast: true });
    } catch (error) {
      if (error instanceof SubmitUnknownError) {
        this.lastSent = null; // it may be in the mempool or not: never resend blindly, ask the node next time
        throw error;
      }
      const code = errorCode(error);
      // No answer from the chain itself (a network failure with a plain koilib Provider): unknown too.
      if (code === null) {
        this.lastSent = null;
        throw new SubmitUnknownError(`the node did not confirm the transaction: ${error?.message ?? error}`, { txId: t.id, cause: error });
      }
      if (code === CODES.pending_limit) throw new BackToBackError('pending_limit', MESSAGES.pending_limit, { cause: error, nonce });
      if (code === CODES.invalid_nonce) {
        this.lastSent = null; // count from the node again next time
        throw new BackToBackError('nonce_changed', MESSAGES.nonce_changed, { cause: error, nonce });
      }
      const explained = explainError(error);
      if (explained) error.explained = explained;
      if (explained?.kind === 'reverted') error.pendingHint = MESSAGES.needs_pending;
      throw error;
    }
    // koilib turns some node timeouts into a receipt with rpc_error instead of an error.
    if (receipt?.rpc_error) {
      this.lastSent = null;
      throw new SubmitUnknownError(`the node did not confirm the transaction: ${String(receipt.rpc_error.message ?? receipt.rpc_error)}`, { txId: t.id });
    }
    this.lastSent = nonce;
    // reverted: the node accepted it, but it already fails against the last block. It is waiting
    // and will most likely fail in the block too, still paying Mana. Tell the user.
    return { transaction, receipt, nonce, rcLimit: limit, reverted: Boolean(receipt?.reverted) };
  }
}
