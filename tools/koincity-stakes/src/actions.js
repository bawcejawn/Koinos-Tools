// KoinCity actions, on this page: claim rewards, take staked tokens out (unstake) and unlock a token lock,
// calling the old KoinCity contracts directly on chain (Carl, 2026-12-06: the KoinCity site is closed,
// so this page is where people get their leftovers back).
//
// Safety, the same way the allowance checker cancels (tools/allowances/src/allowances.js):
//  - This code never sees a private key: the signer is the person's own wallet (Kondor), or a test key in
//    tests. The wallet must be the address whose stakes are shown.
//  - The arguments are written by hand from the field numbers in KoinCity's ABI (read from mainnet,
//    2026-12-06). No ABI from the chain is ever handed to koilib (CLAUDE.md, CVE-2026-41242).
//  - Before the wallet signs, and again after, the transaction is checked: the right chain, paid by the
//    wallet itself, and exactly one call, to the KoinCity contract, with this wallet as the user.
//  - A dry run (never broadcast) sizes the Mana limit first, so a call KoinCity would refuse fails
//    before anything is sent.

import { Transaction } from 'koilib';
import { TEST_COPY_NOTE, WALLET_SAID_NO, assertNotRevertedInBlock, saidNoIn, estimateMana } from '../../koilib-fixes/src/index.js';
import { assertExact64, assertNetwork, MAINNET_CHAIN_ID } from '../../allowances/src/allowances.js';
import { encodeMessage, argsBase64 } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { MAINNET } from './stakes.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

// Write methods of KoinCity's contracts (their ABIs on mainnet, 2026-12-06).
export const ACTIONS = Object.freeze({
  claim: { contract: 'staking', entry: 0xdd1b3c31, words: 'Claim rewards' }, // { contract uint32 = 1, user bytes = 2 }
  unstake: { contract: 'staking', entry: 0x453c505b, words: 'Take out staked tokens' }, // { contract = 1, user = 2, amount uint64 = 3 }
  unlock: { contract: 'locks', entry: 0xaa99387b, words: 'Unlock' }, // unlockTokenLock { value uint32 = 1 } (the lock id)
});

const U32 = 2n ** 32n - 1n;
const U64 = 2n ** 64n - 1n;

export class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
  }
}
const refuse = (m) => {
  throw new ActionError(m);
};

function u32(v, what) {
  if (!/^\d+$/.test(String(v ?? '')) || BigInt(v) < 1n || BigInt(v) > U32) refuse(`${what} is not a valid number.`);
  return BigInt(v);
}

/**
 * The arguments for one action, as bytes. action: claim | unstake | unlock.
 *  claim:   { pool, user }          unstake: { pool, user, amount (raw units, > 0) }
 *  unlock:  { lock }
 */
export async function encodeArgs(action, { pool, user, amount, lock } = {}) {
  if (action === 'claim') return encodeMessage([[1, u32(pool, 'The pool number')], [2, await addressBytes(user)]]);
  if (action === 'unstake') {
    const a = BigInt(amount ?? 0);
    if (a <= 0n) refuse('The amount to take out must be more than 0.');
    if (a > U64) refuse('The amount to take out is too large.');
    return encodeMessage([[1, u32(pool, 'The pool number')], [2, await addressBytes(user)], [3, a]]);
  }
  if (action === 'unlock') return encodeMessage([[1, u32(lock, 'The lock number')]]);
  return refuse(`Unknown action "${action}".`);
}

/** The one operation for an action. contracts = { staking, locks } (KoinCity's mainnet ones by default). */
export async function buildOperation(action, params, contracts = MAINNET) {
  const spec = ACTIONS[action] ?? refuse(`Unknown action "${action}".`);
  const contractId = contracts?.[spec.contract];
  if (!contractId) refuse('The KoinCity contract address is missing.');
  return { call_contract: { contract_id: contractId, entry_point: spec.entry, args: argsBase64(await encodeArgs(action, params)) } };
}

const one = (f, n) => (f[n] === undefined ? undefined : f[n][f[n].length - 1]);
const sameBytes = (a, b) => a instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Throws unless tx is exactly this action: paid by `user`, no other payee, on the expected chain (never
 * mainnet when network is 'test'), one call to the right KoinCity contract and method, and its arguments
 * name `user` (claim, unstake) with the expected pool, amount or lock.
 * expect.header (optional): rc_limit, nonce, chain id and payer must be unchanged after signing.
 */
export async function verifyAction(tx, action, params, { contracts = MAINNET, chainId, network, header } = {}) {
  const no = (why) => refuse(`The transaction is not the one that was built (${why}). Nothing was sent.`);
  const spec = ACTIONS[action] ?? no('unknown action');
  const h = tx?.header ?? {};
  const user = params.user;
  if (!user || h.payer !== user) no('another account pays for it');
  if (h.payee && h.payee !== user) no('another account is its payee');
  if (chainId !== undefined && h.chain_id !== chainId) no('it is for another chain');
  if (network === 'test' && isMainnetChainId(h.chain_id)) no('it is for mainnet');
  if (network === 'mainnet' && !isMainnetChainId(h.chain_id)) no('it is not for mainnet');
  if (header) for (const k of ['chain_id', 'rc_limit', 'nonce', 'payer', 'operation_merkle_root']) if (String(h[k] ?? '') !== String(header[k] ?? '')) no(`the wallet changed its ${k}`);
  const ops = tx?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) no('it must hold exactly one call');
  const call = ops[0]?.call_contract;
  if (!call || Object.keys(ops[0]).length !== 1) no('the operation is not a contract call');
  if (Object.keys(call).some((k) => !['contract_id', 'entry_point', 'args'].includes(k))) no('the call has extra fields');
  if (call.contract_id !== contracts[spec.contract] || Number(call.entry_point) !== spec.entry) no('it calls something else');
  let f;
  try {
    f = decodeFields(base64ToBytes(call.args ?? ''));
  } catch {
    no('its arguments cannot be read');
  }
  const expected = decodeFields(await encodeArgs(action, params));
  const fields = Object.keys(f).sort().join();
  if (fields !== Object.keys(expected).sort().join()) no('its arguments are not the expected ones');
  for (const n of Object.keys(expected)) {
    if ((f[n] ?? []).length !== 1) no('an argument is repeated');
    const got = one(f, n);
    const want = one(expected, n);
    if (want instanceof Uint8Array ? !sameBytes(got, want) : got !== want) no(Number(n) === 2 && action !== 'unlock' ? 'it names another wallet' : 'its arguments are not the expected ones');
  }
}

/**
 * Runs one action, signed in the user's own wallet.
 *  1. The wallet must be `params.user`; the node must be on `network` ('mainnet' or 'test').
 *  2. Builds the call, checks it, sizes the Mana with a dry run (the wallet is asked to sign the dry run,
 *     which is never broadcast), checks it again, asks the wallet to sign, checks what came back, sends it
 *     and waits for its block.
 * Returns { transactionId, blockNumber, rcUsed, events } (events from the receipt).
 */
export async function runAction({ provider, signer, action, params, contracts = MAINNET, network, waitMs = 60_000, onStep = () => {} }) {
  if (!provider || !signer) throw new TypeError('provider and signer are required');
  if (network !== 'mainnet' && network !== 'test') throw new TypeError("network must be 'mainnet' or 'test'");
  const user = params?.user;
  if (signer.getAddress() !== user) refuse('The connected wallet is not the wallet these stakes belong to. Nothing was sent.');
  // On mainnet only KoinCity's own two contracts are ever called, whatever the page was given.
  if (network === 'mainnet' && (contracts?.staking !== MAINNET.staking || contracts?.locks !== MAINNET.locks)) {
    refuse('On Koinos mainnet this page only calls KoinCity\'s own contracts. Nothing was sent.');
  }
  await assertExact64();
  const chainId = await assertNetwork(provider, network);
  const operation = await buildOperation(action, params, contracts);
  const expect = { contracts, chainId, network };
  const transaction = new Transaction({ signer, provider, options: { chainId, payer: user } });
  await transaction.pushOperation(operation);
  await verifyAction(transaction.transaction, action, params, expect);
  onStep('estimate');
  const estimate = await estimateMana(transaction);
  await verifyAction(transaction.transaction, action, params, expect);
  const header = { ...transaction.transaction.header };
  const id = transaction.transaction.id;
  onStep('sign');
  const signed = await transaction.sign();
  if (signed && signed !== transaction.transaction) transaction.transaction = signed;
  if (!transaction.transaction.signatures?.length) refuse('The wallet did not sign. Nothing was sent.');
  await verifyAction(transaction.transaction, action, params, { ...expect, header });
  if (transaction.transaction.id !== id || Transaction.computeTransactionId(transaction.transaction.header) !== id) refuse('The wallet changed the transaction. Nothing was sent.');
  onStep('send');
  const receipt = await transaction.send({ broadcast: true });
  if (receipt?.reverted) refuse(`KoinCity's contract refused it: ${(receipt.logs ?? []).join('; ') || 'reverted'}. Nothing moved, but some Mana was used.`);
  onStep('wait');
  const { blockNumber } = await transaction.wait('byBlock', waitMs);
  await assertNotRevertedInBlock(provider, id, blockNumber); // wait() only says which block holds it, not that it worked
  return { transactionId: id, blockNumber, rcUsed: BigInt(receipt?.rc_used ?? estimate.rcUsed), events: receipt?.events ?? [] };
}

/**
 * Plain words for an error. step is the last onStep() value. Once a transaction was handed to the node
 * ('send', 'wait'), never say "nothing was sent": it may still land in a block.
 */
export function describeActionError(error, step, transactionId = '') {
  const message = String(error?.message ?? error);
  if (error?.name === 'ActionError') return message;
  if (error?.revertedInBlock) return `It failed on chain, so nothing moved. ${message}.`;
  if (step === 'send' || step === 'wait') {
    return `It was sent${transactionId ? ` (transaction ${transactionId})` : ''}, but the node did not confirm it in time. It may still go through: click Look for my coins again in a minute before trying again.`;
  }
  if ((step === 'estimate' || step === 'sign') && WALLET_SAID_NO.test(message)) {
    return error?.afterTestRun ? `${saidNoIn(error)} ${TEST_COPY_NOTE}` : `${saidNoIn(error)} Nothing was sent.`;
  }
  return `It did not go through: ${message}`;
}

/** What the person is asked to confirm, in plain words, before the wallet opens. */
export function describeAction(action, { pool, amountText, lock, title } = {}) {
  if (action === 'claim') return `Claim the rewards waiting in "${title || `pool ${pool}`}". KoinCity's staking contract sends them to your wallet.`;
  if (action === 'unstake') return `Take ${amountText} out of "${title || `pool ${pool}`}". Your tokens go back to your wallet; rewards still waiting stay claimable.`;
  if (action === 'unlock') return `Unlock "${title || `lock ${lock}`}". KoinCity's lock contract sends the tokens to your wallet.`;
  return '';
}
