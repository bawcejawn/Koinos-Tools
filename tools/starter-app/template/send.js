// Sends any contract calls the safe way: works out who pays the Mana, lets the preview and the wallet check the
// transaction, sends exactly what was checked, and tells "refused" from "maybe sent". app.js uses it for the KOIN send;
// use it the same way for your own contract (see "Call your own contract" in README.md).

import { STATION_EXTRA, rcLimitFor, signedAsPrepared, toUnits, withLimit } from './koinos.js';
import { stationPays } from './mana-station.js';

const plain = (x) => JSON.parse(JSON.stringify(x));

/** The preview box wraps Kondor when preview.js loads. Without it, this app does not send. */
export const previewReady = (win = globalThis) => Boolean(win.KoinosTxPreview && win.kondor?.[Symbol.for('koinos-tx-preview.wrapped')]);

const WALLET_MS = 10 * 60_000; // a person reads the preview and their wallet: long, but never forever
let sending = false; // one at a time, so a double click never sends twice

/** The chain's own "no" to a transaction: koilib gives it as JSON text with the chain's error code. Anything else after a
 * send (offline, a time limit, a gateway's error page) leaves open whether the transaction went through. */
export function chainRefusal(e) {
  try {
    const { error = '', code } = JSON.parse(e.message);
    // 429 and 500 to 599 are a web server's codes, not the chain's.
    return Number.isInteger(code) && code !== 429 && !(code >= 500 && code < 600) && !/deadline|timed? ?out/i.test(e.message) ? String(error || 'refused') : null;
  } catch {
    return null;
  }
}

/** What the block says about a transaction: { reverted, logs }, or null when the node has no receipt for it (yet). */
async function blockReceipt(provider, height, id) {
  for (let i = 0; i < 4; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, 1000));
    const [entry] = await withLimit(provider.getBlocks(height, 1, undefined, { returnReceipt: true }));
    const found = entry?.receipt?.transaction_receipts?.find((r) => r.id === id);
    if (found) return found;
  }
  return null;
}

/**
 * operations: made with `(await contract.functions.name(args, { onlyOperation: true })).operation`.
 * abis: { [contract address]: abi }, so the wallet can show the call in words.
 * maxManaKoin: the most Mana the person's own wallet may spend on it.
 * station: { address, usualManaKoin } to let a Mana Station pay when it agrees; leave it out and the person pays.
 * stillSame: throws when the person switched accounts meanwhile. onStep: gets one plain line per step.
 * Returns { id, block, paidBy: 'station' | 'wallet' }. An error with .sentId means it was sent but not seen in a block:
 * never offer a plain "try again" for those. An error with .station means the station's transaction was refused; .busy that
 * an earlier send is still going, so leave its status line alone.
 */
export async function sendOperations(options) {
  if (sending) throw Object.assign(new Error('Your earlier send is still going. This press did nothing.'), { busy: true });
  sending = true;
  try {
    return await sendOne(options);
  } finally {
    sending = false;
  }
}

async function sendOne({
  provider, from, operations, abis = {}, maxManaKoin, station = null, stillSame = () => {}, onStep = () => {}, win = globalThis,
}) {
  if (!previewReady(win)) throw new Error('The preview box did not load. Check your internet, then reload the page. Nothing was sent.');
  onStep('Getting it ready…');
  let header = null;
  let stationSaid = '';
  if (station?.address) {
    // A station-paid transaction needs room for the station's own check on top of what the call usually costs.
    const rcLimit = (BigInt(toUnits(station.usualManaKoin, 8)) + STATION_EXTRA).toString();
    const answer = await stationPays({ Contract: win.Contract, provider, station: station.address, from, operations, rcLimit });
    if (answer.ok) header = { payer: station.address, payee: from, rc_limit: rcLimit };
    else stationSaid = answer.reason;
  }
  const paidBy = header ? 'station' : 'wallet';
  if (!header) {
    try {
      header = { payer: from, rc_limit: rcLimitFor(await withLimit(provider.getAccountRc(from)), maxManaKoin) };
    } catch (e) {
      throw stationSaid ? new Error(`The Mana Station does not pay for this (${stationSaid}), and: ${e.message}`) : e;
    }
  }
  const tx = await withLimit(win.Transaction.prepareTransaction({ header, operations }, provider, header.payer));
  stillSame();
  onStep(paidBy === 'station' ? 'A Mana Station pays the Mana. Check the preview, then your wallet…' : 'Check the preview, then your wallet…');
  // Kondor gets plain data (it cannot receive class objects).
  let signed;
  try {
    signed = await withLimit(win.kondor.getSigner(from).signTransaction(plain(tx), plain(abis)), WALLET_MS);
  } catch (e) {
    throw e?.name === 'TimeLimit' ? new Error('Your wallet did not answer. Nothing was sent.') : Object.assign(Object(e), { wallet: true });
  }
  stillSame();
  // Send our own transaction with the wallet's signatures, and only if the wallet signed exactly it (same id).
  const ready = signedAsPrepared(tx, signed);
  onStep('Sending…');
  const maybeSent = (why) => Object.assign(new Error(why), { sentId: tx.id });
  try {
    await withLimit(provider.sendTransaction(ready), 30_000);
  } catch (e) {
    const no = chainRefusal(e);
    if (!no) throw maybeSent('The node did not answer clearly.');
    if (paidBy === 'station' && (/\brc\b|resources/i.test(no) || (/authori[sz]|authority/i.test(no) && no.includes(station.address)))) {
      throw Object.assign(new Error('The Mana Station did not pay for this one after all. Press the button again to use your own Mana. Nothing was sent.'), { station: true });
    }
    throw e;
  }
  // The node took it. Only the block says whether it worked: a transaction can land REVERTED (Mana spent, nothing done)
  // without koilib throwing.
  onStep('Sent. Waiting for the next block…');
  let block;
  let receipt;
  try {
    ({ blockNumber: block } = await withLimit(provider.wait(tx.id, 'byBlock', 60_000), 75_000));
    receipt = await blockReceipt(provider, block, tx.id);
  } catch { /* told below */ }
  if (!receipt) throw maybeSent('Not seen in a block yet.');
  if (receipt.reverted) throw new Error(`It failed on the chain: ${(receipt.logs ?? []).join('; ').slice(0, 200) || 'reverted'}. Some Mana was used. Nothing was sent.`);
  return { id: tx.id, block: Number(block), paidBy };
}
