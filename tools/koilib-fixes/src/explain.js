// Plain-word explanations for the errors people actually meet when sending a Koinos transaction.
// Text only: nothing here builds, signs or sends anything.
//
// The node's own words ("insufficient pending account resources", code 104) mean nothing to most
// people. explainError(error) returns { kind, message } for a known error, or null.
// Every message is in MESSAGES, so an app can replace any of them (for wording or translation):
//   explainError(error, { messages: { mana_reserved: 'My own words' } })
// The words and the patterns are in words.js.
//
// Safety: `message` can contain text from the chain (a contract's revert reason). Show it as text
// (textContent), never as HTML.

import { NodeError, SubmitUnknownError } from './timeout-provider.js';
import { MESSAGES, explainText } from './words.js';

export { MESSAGES };

export function explainError(error, { messages } = {}) {
  const words = { ...MESSAGES, ...messages };
  const result = (kind, extra = {}) => ({ kind, message: words[kind].replace('{reason}', extra.reason ?? ''), ...extra });
  if (error instanceof SubmitUnknownError) return result('submit_unknown', { txId: error.txId });
  if (error instanceof NodeError) return result(error.kind === 'timeout' ? 'node_timeout' : 'node_down');
  if (error && typeof error === 'object' && error.kind && words[error.kind] && error.name === 'ManaError') {
    return result(error.kind);
  }
  return explainText(String(error?.message ?? error ?? ''), { messages });
}
