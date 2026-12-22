// Proof of when: sending a stamp. ONE KOIN transfer of 0.00000001 KOIN to the stamp address with the stamp memo,
// signed in the person's own wallet (Kondor or Pocket Signer). This file never sees a private key.
//
// The same safety steps as Pay me links (tools/pay-links/src/pay.js), whose code builds and checks the transfer:
//  1. the node is on the network picked; the signer is the connected wallet;
//  2. the operation is built with koilib's BUILT-IN token ABI;
//  3. a dry run sizes the Mana limit; every transaction the wallet hands back is checked field by field;
//  4. sent, then waited for in a block; the page shows the proof link, which anyone checks with checkProof.

import { Transaction } from 'koilib';
import { assertNotRevertedInBlock, estimateMana } from '../../koilib-fixes/src/index.js';
import { buildPayOperation, verifyPayTransaction } from '../../pay-links/src/pay.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { KOIN } from '../../pay-links/src/request.js';
import { STAMP_RAW, STAMP_TO, memoFor } from './proof-of-when.js';

const REFUSE = 'The transaction is not the stamp that was built';

async function checkNetwork(provider, network) {
  const chainId = await provider.getChainId();
  if (typeof chainId !== 'string' || !chainId) throw new Error('The node did not give its chain id. Nothing was sent.');
  if (network === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('This node is not Koinos mainnet, but mainnet was picked. Nothing was sent.');
  if (network === 'test' && isMainnetChainId(chainId)) throw new Error('This node is Koinos MAINNET, but a test chain was picked. Nothing was sent.');
  if (network !== 'mainnet' && network !== 'test') throw new TypeError('network must be "mainnet" or "test"');
  return chainId;
}

/**
 * Sends a stamp for fingerprint `sha` from `from`, signed by `signer`, through `provider` (a koilib Provider).
 * koin / to: the KOIN contract and stamp address (a local test chain has its own KOIN). Returns { transactionId, blockNumber }.
 */
export async function sendStamp({ provider, signer, from, sha, network, koin = KOIN, to = STAMP_TO, waitMs = 90_000, onStep = () => {} }) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  if (signer.getAddress() !== from) throw new Error('The connected wallet is not the wallet that stamps. Nothing was sent.');
  if (from === to) throw new Error('This wallet is the stamp address itself: stamp from another wallet. Nothing was sent.');
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const target = { token: koin, from, to, raw: STAMP_RAW, memo: memoFor(sha) };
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
  await estimateMana(transaction);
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
  if (receipt?.reverted) throw new Error(`KOIN refused it (the Mana it used is still spent): ${(receipt.logs ?? []).join('; ')}`);
  onStep('wait');
  let blockNumber;
  try {
    ({ blockNumber } = await transaction.wait('byBlock', waitMs));
    await assertNotRevertedInBlock(provider, id, blockNumber); // a stamp the block reverted proves nothing
  } catch (e) {
    if (e?.revertedInBlock) throw e;
    // It went out: stamping again would only pay twice. The page keeps the proof link and says to look first.
    const error = new Error(`It was sent (transaction ${id}), but the node did not confirm it in time. Open the proof link in a minute before you stamp again.`);
    error.sentId = id;
    throw error;
  }
  return { transactionId: transaction.transaction.id, blockNumber };
}
