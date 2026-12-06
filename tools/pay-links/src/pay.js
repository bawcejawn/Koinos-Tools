// Paying a Pay me link: ONE token transfer from the payer to the payee, with the request's memo, signed in
// the payer's own wallet (Kondor). This file never sees a private key: the wallet signs, the page sends.
//
// Safety steps (the same pattern as names and the allowance checker):
//  1. The link is checked (request.js), the node is on the network picked, the payer is the connected wallet.
//  2. The operation is built here with koilib's BUILT-IN token ABI (never one from the chain):
//     transfer { from: payer, to: payee, value: the amount in raw units, memo: "pay:<id>" }.
//  3. A dry run (koilib fixes, broadcast: false) sizes the Mana limit. Every transaction the wallet hands
//     back, the dry run's too, is checked field by field against what was built.
//  4. Sent; after the block, the payee's history must show the payment (findPayment).

import { Contract, Serializer, Transaction, utils } from 'koilib';
import { estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { MAINNET_CHAIN_ID, TRANSFER_ENTRY, findPayment, memoFor } from './request.js';

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', network: 'test' }),
});

const REFUSE = 'The transaction is not the payment that was built';
const U64 = 2n ** 64n - 1n;
const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);
if (utils.tokenAbi.methods.transfer.entry_point !== TRANSFER_ENTRY) throw new Error('koilib token ABI changed: transfer entry point');

/** The transfer operation for a payment. Pure: nothing is signed or sent. */
export async function buildPayOperation({ token, from, to, raw, id }) {
  const value = BigInt(raw);
  if (value <= 0n || value > U64) throw new Error('The amount must be more than 0.');
  if (from === to) throw new Error('This link asks you to pay yourself. Nothing was sent.');
  const contract = new Contract({ id: token, abi: utils.tokenAbi });
  const { operation } = await contract.functions.transfer({ from, to, value: value.toString(), memo: memoFor(id) }, { onlyOperation: true });
  return operation;
}

/**
 * Throws unless tx is exactly one transfer of `raw` units of `token` from `from` to `to` with memo
 * "pay:<id>", paid by `from`, on the expected chain.
 * expect: { chainId, network, operation (compared exactly), header (fields that must not change) }.
 */
export async function verifyPayTransaction(tx, { token, from, to, raw, id }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== from) refuse('another account pays for it');
  if (h.payee && h.payee !== from) refuse('another account is its payee');
  if (expect.chainId !== undefined && h.chain_id !== expect.chainId) refuse('it is for another chain');
  if (expect.network === 'test' && h.chain_id === MAINNET_CHAIN_ID) refuse('it is for mainnet');
  if (expect.network === 'mainnet' && h.chain_id !== MAINNET_CHAIN_ID) refuse('it is not for mainnet');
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
  if ((args.memo ?? '') !== memoFor(id)) refuse('it has another memo');
  if (expect.operation && call.args !== expect.operation.call_contract.args) refuse('the operation was changed');
}

async function checkNetwork(provider, network) {
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && chainId !== MAINNET_CHAIN_ID) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && chainId === MAINNET_CHAIN_ID) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  return chainId;
}

/**
 * Pays `request` (checked, from request.js) from `payer`, signed by `signer` (the payer's wallet), sent
 * through `provider` (a koilib Provider; nodeUrl is the same node, for plain reads). raw = the amount in
 * the token's raw units (readRequestToken). Returns { transactionId, blockNumber, status, rcUsed }.
 */
export async function payRequest({ provider, nodeUrl, signer, payer, request, raw, network, waitMs = 90_000, onStep = () => {}, readOptions = {}, confirmTries = 5, confirmPauseMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (signer.getAddress() !== payer) throw new Error('The connected wallet is not the wallet that pays. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const target = { token: request.token, from: payer, to: request.to, raw: BigInt(raw), id: request.id };
  const before = await findPayment(nodeUrl, request, raw, readOptions);
  if (before.status === 'paid') throw new Error('This request is already paid. Nothing was sent.');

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

  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The token refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  onStep('confirm');
  // The node's account history can lag a block behind: look a few times.
  let after;
  for (let i = 0; i < confirmTries; i += 1) {
    after = await findPayment(nodeUrl, request, raw, readOptions);
    if (after.status === 'paid') break;
    await sleep(confirmPauseMs);
  }
  return { transactionId: transaction.transaction.id, blockNumber, status: after.status, paid: after.paid, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed) };
}

// Plain words for an error while paying. step is the last onStep() value.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (error?.name === 'SubmitUnknownError') return message;
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted/i.test(message)) {
    return 'The payment was sent, but the node did not confirm it in time. Press Check again in a minute before paying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && /\b(reject(ed)?|denied|declined|cancell?ed by (the )?user|user (closed|cancell?ed))\b/i.test(message)) {
    return 'You said no in Kondor. Nothing was sent.';
  }
  return explainError(error)?.message ?? message;
}
