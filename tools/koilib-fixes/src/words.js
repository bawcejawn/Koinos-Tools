// The plain words for the errors people meet when sending a Koinos transaction, matched by their text alone.
// No imports, so a page can use it without koilib (the "What does this error mean?" box on the koilib fixes
// page). Apps use explainError in explain.js, which also knows this package's own error types.
//
// Patterns were measured on the local test chain (koinos chain v1.5.2, mempool v1.5.0) and match
// the messages A Few Pools sees on mainnet. The idea comes from A Few Pools js/mana-msg.js
// (bawcejawn/A-Few-Pools at commit b6b59d7b); Carl, its copyright holder, released it under MIT.
//
// Safety: `message` can contain text from the chain (a contract's revert reason). Show it as text
// (textContent), never as HTML.

export const MESSAGES = Object.freeze({
  mana_reserved:
    'Your Mana is still held for an earlier transaction that is not final yet. Nothing was sent. ' +
    'Try again in about 3 minutes, or send with a smaller Mana limit.',
  rc_limit_over_mana:
    'The Mana limit is more than this account has. Nothing was sent. Use a smaller Mana limit.',
  rc_limit_too_low:
    'This transaction needs more Mana than its limit allows, so it was not completed. ' +
    'Raise the Mana limit, or let the estimate pick it.',
  out_of_mana:
    'This account does not have enough Mana for this transaction. Mana comes from the KOIN in the ' +
    'account and refills by itself over about 5 days. Wait, or add a little KOIN, then try again.',
  koin_locked:
    'This account could not pay the Mana. This usually means the KOIN being moved is also paying ' +
    'for Mana. Move a smaller amount of KOIN, or wait for Mana to refill.',
  nonce:
    'Another transaction from this account is still going through, so this one was not accepted. ' +
    'Wait for a new block, check the account activity, then try again.',
  node_timeout: 'The Koinos node did not answer in time. Nothing new was sent. Try again, or use another node.',
  node_down: 'The Koinos node could not be reached or gave a broken answer. Try again, or use another node.',
  submit_unknown:
    'The node did not confirm the transaction. It may still have gone through. ' +
    'Check the account activity before sending it again.',
  reverted: 'The contract refused this transaction: {reason}',
});

// Order matters: the first match wins.
const RULES = [
  ['mana_reserved', /insufficient pending account resources/i],
  ['rc_limit_over_mana', /payer does not have the rc to cover transaction rc limit/i],
  ['koin_locked', /unable to consume rc for payer|insufficient mana for transfer/i],
  ['nonce', /invalid (transaction |account )?nonce|nonce (was |is )?already used/i],
  // "insufficient rc" while running means the limit ran out; without logs it can also mean the
  // limit was below the bare minimum. Both are fixed by a bigger limit, if the account has the Mana.
  ['rc_limit_too_low', /insufficient rc\b/i],
  ['out_of_mana', /not enough mana|insufficient mana/i],
];

// The contract's own reason from a koilib error like
// {"error":"'from' has insufficient balance","code":1,"logs":["transaction reverted: ..."]}
function revertReason(text) {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && typeof data.error === 'string') {
      const reverted = Array.isArray(data.logs) && data.logs.some((l) => /^transaction reverted/i.test(String(l)));
      if (reverted || data.code === 1) return data.error;
    }
  } catch {
    // not JSON: fall through
  }
  const match = /transaction reverted:\s*(.+)/i.exec(text);
  return match ? match[1] : null;
}

export function explainText(text, { messages } = {}) {
  const words = { ...MESSAGES, ...messages };
  const said = String(text ?? '');
  for (const [kind, pattern] of RULES) if (pattern.test(said)) return { kind, message: words[kind] };
  const found = revertReason(said);
  if (!found) return null;
  const reason = found.slice(0, 300);
  return { kind: 'reverted', message: words.reverted.replace('{reason}', () => reason), reason };
}
