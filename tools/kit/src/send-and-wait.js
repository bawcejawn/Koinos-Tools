// Hands a signed transaction to a node and says honestly how it ended. The one place that sends for every tool here (its
// own file, so a small page does not load the whole escrow). It never signs, builds or checks a transaction: the tool
// that calls it has done that. Browsers and Node.js 22+.

import { blockReceipt, explainError } from '../../koilib-fixes/src/index.js';

export const LOOK_FIRST = 'Look it up in a minute before trying again.';
const RECEIPT_TRIES = 4; // the node that answers may be a block behind the one that saw the block
const RECEIPT_MS = 20_000; // and never longer than this in all: a swap claim may need to be sent again soon

// Sent, but nobody could say whether it worked: never "Done", and never "Nothing was sent".
function unconfirmed(id, retryNote, cause) {
  const error = new Error(`It was sent (transaction ${id}), but the result is not confirmed. ${retryNote}`, { cause });
  error.unconfirmed = true;
  error.transactionId = id;
  return error;
}

// While the transaction is handed over, only the chain's own refusal means it will not land. A timeout ("context deadline
// exceeded"), a broken answer or words we don't know may still land.
const REFUSALS = new Set(['mana_reserved', 'rc_limit_over_mana', 'rc_limit_too_low', 'out_of_mana', 'koin_locked', 'nonce', 'reverted']);
// The chain's own codes for a transaction it did not take (koinos-proto koinos/chain/error.proto; -206 is the limit of
// waiting transactions). Not here: internal and rpc failures (100, -1000 to -1011, -32603), which say nothing about it.
const isRefusalCode = (c) => (c >= 101 && c <= 108) || (c >= -206 && c <= -200) || (c >= -1014 && c <= -1012);
function chainRefused(error) {
  const text = String(error?.message ?? error);
  let said;
  try { said = JSON.parse(text); } catch { /* plain words */ }
  // a contract may use words like "timed out" or "deadline exceeded" itself: its log makes it a refusal
  if (said?.code === 1 && Array.isArray(said.logs) && said.logs.some((l) => /^transaction reverted/i.test(String(l)))) return true;
  if (/deadline exceeded|time[ds]?[ -]?out/i.test(text)) return false;
  return isRefusalCode(said?.code) || REFUSALS.has(explainError(error)?.kind);
}

// The chain ran it and refused it: nothing moved, but it was sent and its Mana is spent.
function failedOnChain(logs) {
  const list = Array.isArray(logs) ? logs.map(String) : [];
  const error = new Error(`It failed on chain, so nothing changed (the Mana it used is still spent): ${list.join('; ') || 'no reason given'}`);
  error.revertedInBlock = true;
  error.logs = list;
  return error;
}

function within(ms, promise) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The node did not answer in time.')), Math.max(ms, 0)); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Waits for the block and reads the block's own receipt. koilib's wait() only says which block holds the transaction:
 * the block can still have reverted it, so nothing moved. Returns the block only when the block kept it. Throws
 * an error with `revertedInBlock` (nothing changed in that block) or `unconfirmed` (it may have worked).
 */
async function waitUntilLanded({ transaction, provider, waitMs, retryNote, refused }) {
  const { id } = transaction.transaction;
  let block;
  try { block = await transaction.wait('byBlock', waitMs); } catch (e) { throw unconfirmed(id, retryNote, e); }
  let cause;
  const end = Date.now() + RECEIPT_MS;
  for (let i = 0; i < RECEIPT_TRIES && Date.now() < end; i++) {
    if (i > 0) await new Promise((done) => { setTimeout(done, 1000); });
    let r;
    try { r = await within(end - Date.now(), blockReceipt(provider, id, block.blockNumber)); } catch (e) { cause = e; continue; }
    if (!r.found) continue;
    if (!r.reverted) return { blockId: block.blockId, blockNumber: block.blockNumber };
    throw refused(r.logs);
  }
  throw unconfirmed(id, retryNote, cause);
}

/**
 * Sends a signed, checked transaction and waits until its block kept it: { receipt, blockId, blockNumber }. The one place that
 * tells three endings apart: the chain's own refusal of the send (thrown as it is: nothing was sent), an error with
 * `revertedInBlock` (final; refused(logs) makes it), or one with `unconfirmed` (it may have worked; retryNote says what
 * to do). Used by the escrow's signAndSend and the token lock's, and by gifts, Pay me links, stamps, @names and
 * allowance cancels.
 */
export async function sendAndWait({ transaction, provider, waitMs = 90_000, onStep = () => {}, retryNote = LOOK_FIRST, refused = failedOnChain }) {
  onStep('send');
  let receipt;
  try { receipt = await transaction.send({ broadcast: true }); } catch (e) {
    if (chainRefused(e)) throw e;
    throw unconfirmed(transaction.transaction.id, retryNote, e); // it may have gone through
  }
  if (receipt?.reverted) throw refused(receipt.logs);
  onStep('wait');
  return { receipt, ...await waitUntilLanded({ transaction, provider, waitMs, retryNote, refused }) };
}
