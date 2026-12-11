// Pay me links receipts (item 78): a printable receipt for a paid request, with the note and a link anyone
// can open to check it on chain. READ ONLY and no dependencies: it only arranges what findPayment found.
// Everything in it comes from a link or the chain: pages show it with textContent only.

import { formatAmount } from './request.js';

/**
 * A receipt for a paid request. req: checked request; token: { symbol, decimals }; result: findPayment's
 * answer (must be 'paid'); link: the request's link (opening it shows Paid from the chain again).
 * Returns { number, to, name, note, amount, symbol, payments: [{ from, amount, txId }], checked, link }.
 */
export function receiptFor({ req, token, result, link, now = new Date() }) {
  if (result?.status !== 'paid') throw new Error('A receipt is only made once the request is paid.');
  return {
    number: req.id,
    to: req.to,
    name: req.name || '',
    note: req.note || '',
    amount: formatAmount(result.paid, token.decimals),
    symbol: token.symbol,
    payments: result.payments.map((p) => ({ from: p.from, amount: formatAmount(p.arrived, token.decimals), txId: p.txId })),
    checked: now.toISOString().slice(0, 10),
    link,
  };
}

/** The receipt as plain text, for copying into an email or chat. */
export function receiptText(r) {
  const lines = [`Receipt ${r.number}`, `Paid: ${r.amount} ${r.symbol}`, `To: ${r.to}${r.name ? ` (@${r.name})` : ''}`];
  if (r.note) lines.push(`For: ${r.note}`);
  for (const p of r.payments) lines.push(`From ${p.from}: ${p.amount} ${r.symbol}, transaction ${p.txId}`);
  lines.push(`Checked on chain: ${r.checked}`, `Anyone can check it again: ${r.link}`);
  return lines.join('\n');
}
