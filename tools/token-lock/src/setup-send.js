// Set up a sealed contract from a NEW account while the person's main wallet pays the Mana (real-wallet test, finding
// 1): once a contract is sealed, KOIN on its address can never leave (or, for a multisig, only by a proposal), so the
// new account should not have to hold any. Shared by multisig, community polls, the game kit, boss raid and DAO voting.
// This file never sees a private key: both accounts sign in the person's own wallet.

import { Transaction } from 'koilib';
import { ADDRESS, checkHeader, checkedSigner, refuser, signAndSend, twoSigner } from './lock.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Throws unless tx is exactly the set-up that was built: the upload to `contract` with every safety switch on, then
 * only calls to that same contract. Paid by `payer`: the contract's address itself, or another wallet (then the
 * contract's address must be the payee, so the transaction uses its own turn number).
 */
export function verifySetup(tx, { contract, payer = contract, operations }, expect = {}) {
  checkHeader(tx?.header ?? {}, payer, expect, refuser, contract);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || !ops.length || ops.length !== operations.length) refuser('it has a different number of operations');
  const up = ops[0]?.upload_contract;
  if (!up || Object.keys(ops[0]).length !== 1) refuser('the first operation is not the upload');
  if (up.contract_id !== contract) refuser('it uploads to another address');
  if (up.authorizes_call_contract !== true || up.authorizes_transaction_application !== true || up.authorizes_upload_contract !== true) {
    refuser('a safety switch is off: the address\'s key could still act for the contract');
  }
  for (const o of ops.slice(1)) {
    if (!o?.call_contract || Object.keys(o).length !== 1 || o.call_contract.contract_id !== contract) refuser('it does more than set up the new contract');
  }
  if (!same(ops, operations)) refuser('the operations were changed');
}

// Room above the free test run: an upload and a set-up do the same work in the block, so a little is enough.
const ROOM = { marginPercent: 20, extraRc: 2_000_000n };

/**
 * Checks, signs and sends a set-up. signer: the NEW account (its address becomes the contract). payerSigner
 * (optional): the wallet that pays the Mana. chainId: from checkNetwork. operations: [upload, ...calls to it].
 * Returns signAndSend's answer: { transactionId, blockNumber, rcUsed, usage, receipt }.
 */
export async function sendSetup({ provider, signer, payerSigner, chainId, network, operations, waitMs = 90_000, onStep = () => {} }) {
  const contract = signer.getAddress();
  const payer = (payerSigner ?? signer).getAddress();
  if (!ADDRESS.test(String(payer))) throw new Error('Pick the wallet that pays the Mana. Nothing was sent.');
  const separate = payer !== contract;
  const ops = JSON.parse(JSON.stringify(operations));
  const verify = (tx, extra) => verifySetup(tx, { contract, payer, operations: ops }, { chainId, network, ...extra });
  const transaction = new Transaction({
    signer: checkedSigner(separate ? twoSigner(signer, payerSigner) : signer, (tx) => verify(tx, {})),
    provider,
    options: separate ? { chainId, payer, payee: contract } : { chainId, payer: contract },
  });
  for (const o of ops) await transaction.pushOperation(o);
  verify(transaction.transaction, {});
  return signAndSend(transaction, verify, onStep, waitMs, ROOM);
}
