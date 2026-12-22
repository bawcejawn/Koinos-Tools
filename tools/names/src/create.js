// Creates a Koinos @name: one mint on the Koinos Nicknames contract, signed in the person's own
// wallet (Kondor). This file never sees a private key: the wallet signs, the page sends.
//
// Safety steps (the same pattern as the allowance checker's cancel):
//  1. The name follows the rules, the contract says it is free, the node is on the expected network.
//  2. The operation is built here: mint { to: the connected wallet, token_id: the name }.
//  3. A dry run (koilib fixes, broadcast: false) sizes the Mana limit. The wallet is asked twice.
//  4. What the wallet signed is checked field by field against what was built, then sent.
//  5. After the block, the name is read back: it must point to the wallet.

import { Transaction } from 'koilib';
import { TEST_COPY_NOTE, WALLET_SAID_NO, assertNotRevertedInBlock, saidNoIn, estimateMana, explainError } from '../../koilib-fixes/src/index.js';
import { ENTRY, MAINNET_CHAIN_ID, NICKNAMES_MAINNET, checkAvailable, cleanName, lookupName, mintArgs, nameProblem, readMintArgs } from './names.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ label: 'Koinos mainnet', rpc: 'https://api.koinos.io', contract: NICKNAMES_MAINNET, network: 'mainnet' }),
  local: Object.freeze({ label: 'Local test chain (this computer)', rpc: 'http://127.0.0.1:8280', contract: null, network: 'test' }),
});

const REFUSE = 'The transaction is not the name that was built';

/** The mint operation for `name` to `owner` on `contract`. Pure: nothing is signed or sent. */
export async function buildMintOperation(contract, owner, name) {
  const n = cleanName(name);
  const problem = nameProblem(n);
  if (problem) throw new Error(problem);
  return { call_contract: { contract_id: contract, entry_point: ENTRY.mint, args: await mintArgs(owner, n) } };
}

/**
 * Throws unless tx is exactly one mint of `name` to `owner` on `contract`, paid by the owner.
 * expect: { chainId, network, operation (compared exactly), header (fields that must not change) }.
 */
export function verifyMintTransaction(tx, { owner, contract, name }, expect = {}) {
  const refuse = (why) => {
    throw new Error(`${REFUSE} (${why}). Nothing was sent.`);
  };
  const h = tx?.header ?? {};
  if (h.payer !== owner) refuse('another account pays for it');
  if (h.payee && h.payee !== owner) refuse('another account is its payee');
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
  if (call.contract_id !== contract) refuse('it calls another contract');
  if (Number(call.entry_point) !== ENTRY.mint) refuse('it is not a mint');
  let args;
  try {
    args = readMintArgs(call.args);
  } catch {
    refuse('its details cannot be read');
  }
  if (args.to !== owner) refuse('the name would go to another wallet');
  if (args.name !== name) refuse('it is another name');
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
 * Creates @name for `owner`, signed by `signer` (the owner's wallet), sent through `provider`
 * (a koilib Provider; nodeUrl is the same node, for plain reads).
 * Returns { name, transactionId, blockNumber, rcUsed, rcLimit }.
 */
export async function createName({ provider, nodeUrl, signer, owner, name, contract, network, waitMs = 60_000, onStep = () => {} }) {
  if (!provider || !signer || !nodeUrl) throw new TypeError('provider, nodeUrl and signer are required');
  if (typeof contract !== 'string' || !/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(contract)) throw new Error('Give the Nicknames contract address.');
  if (network === 'mainnet' && contract !== NICKNAMES_MAINNET) throw new Error('On mainnet only the Koinos Nicknames contract is used. Nothing was sent.');
  if (signer.getAddress() !== owner) throw new Error('The connected wallet is not the wallet the name is for. Nothing was sent.');
  const n = cleanName(name);
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const free = await checkAvailable(nodeUrl, n, { contract });
  if (!free.ok) throw new Error(`${free.text} Nothing was sent.`);

  const operation = await buildMintOperation(contract, owner, n);
  const target = { owner, contract, name: n };
  // A frozen copy: what is compared can never change along with the transaction.
  const expect = { chainId, network, operation: JSON.parse(JSON.stringify(operation)) };
  // Every transaction the wallet hands back is checked, the free test run too, before it goes to
  // the node.
  const checkedSigner = {
    getAddress: () => signer.getAddress(),
    async signTransaction(tx) {
      const signed = await signer.signTransaction(tx);
      verifyMintTransaction(signed ?? tx, target, expect);
      return signed;
    },
  };
  const transaction = new Transaction({ signer: checkedSigner, provider, options: { chainId, payer: owner } });
  await transaction.pushOperation(operation);
  verifyMintTransaction(transaction.transaction, target, expect);

  onStep('estimate');
  const estimate = await estimateMana(transaction);
  verifyMintTransaction(transaction.transaction, target, expect);
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) throw new Error('The wallet did not sign. Nothing was sent.');
  verifyMintTransaction(transaction.transaction, target, { ...expect, header });
  if (transaction.transaction.id !== id) throw new Error(`${REFUSE} (the wallet changed its id). Nothing was sent.`);

  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) throw new Error(`The contract refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  onStep('confirm');
  const back = await lookupName(nodeUrl, n, { contract });
  if (back.address !== owner) await assertNotRevertedInBlock(provider, id, blockNumber); // say so when the block refused it
  if (back.address !== owner) throw new Error(`Sent (transaction ${transaction.transaction.id}), but @${n} does not point to your wallet yet. Look it up again in a minute.`);
  return { name: n, transactionId: transaction.transaction.id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed), rcLimit: estimate.rcLimit };
}

// Plain words for an error while creating. step is the last onStep() value.
export function describeError(error, step) {
  const message = String(error?.message ?? error);
  if (error?.name === 'SubmitUnknownError') return message;
  if (message.startsWith(REFUSE)) return `Stopped for your safety: ${message}`;
  if ((step === 'wait' || step === 'confirm') && !/refused|reverted|does not point/i.test(message)) {
    return 'The name was sent, but the node did not confirm it in time. Look the name up in a minute before trying again.';
  }
  if (error?.fromWallet && ['connect', 'estimate', 'sign'].includes(step) && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return explainError(error)?.message ?? message;
}
