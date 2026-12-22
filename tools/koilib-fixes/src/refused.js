// Handing a signed transaction to a node has three endings: the chain took it, the chain refused it, or nobody knows.
// Only the chain's own refusal means it will not land. A timeout ("context deadline exceeded"), a broken answer, a node
// failure or words we don't know may all hide a transaction that is on its way, and "nothing was sent" would make the
// person send it twice.

import { explainText } from './words.js';

const REFUSALS = new Set(['mana_reserved', 'rc_limit_over_mana', 'rc_limit_too_low', 'out_of_mana', 'koin_locked', 'nonce', 'reverted']);
// The chain's own codes for a transaction it did not take (koinos-proto koinos/chain/error.proto; -206 is the limit of
// waiting transactions). Not here: internal and rpc failures (100, -1000 to -1011, -32603), which say nothing about it.
const isRefusalCode = (c) => (c >= 101 && c <= 108) || (c >= -206 && c <= -200) || (c >= -1014 && c <= -1012);

/** True only when `error`, thrown while a transaction was submitted, is the chain saying it did not take it. */
export function refusedByChain(error) {
  if (error?.name === 'SubmitUnknownError' || error?.name === 'NodeError') return false;
  const text = String(error?.message ?? error ?? '');
  let said;
  try { said = JSON.parse(text); } catch { /* plain words */ }
  // A contract may use words like "timed out" itself: the chain's log of the revert makes it a refusal.
  if (said?.code === 1 && Array.isArray(said.logs) && said.logs.some((l) => /^transaction reverted/i.test(String(l)))) return true;
  if (/deadline exceeded|time[ds]?[ -]?out/i.test(text)) return false;
  return isRefusalCode(said?.code) || REFUSALS.has(explainText(text)?.kind);
}
