// Event decoder (item 103): every event a contract, a transaction or a block sent, in plain words and as data.
// Runs in Node.js 22+ and in the browser. READ ONLY: every read goes through the starter kit's client
// (tools/kit/src/chain-read.js), which refuses anything that writes.
//
// Decoding uses the transaction explainer's explainEvent: ABIs from the site's checked ABI registry, the standard
// token ABI for token events, and NEVER an ABI read from the chain (koilib's protobufjs can be attacked by crafted type
// names, CVE-2026-41242). An event no checked ABI describes is listed with its name and raw data, undecoded.

import { addressBytes } from '../../kit/src/chain-read.js';
import { explainEvent } from '../../tx-explainer/src/explain.js';

export const LIMITS = Object.freeze({ entries: 50, events: 500, blockSpan: 1 });
const TX_ID = /^0x1220[0-9a-f]{64}$/;

/** What the person typed: { kind: 'contract', address } | { kind: 'tx', id } | { kind: 'block', height }. Throws plain words. */
export async function parseQuery(text) {
  const t = String(text ?? '').trim();
  if (!t) throw new Error('Paste a contract address, a transaction id or a block number.');
  if (TX_ID.test(t.toLowerCase())) return { kind: 'tx', id: t.toLowerCase() };
  if (/^\d{1,12}$/.test(t.replace(/[,_ ]/g, ''))) {
    const height = Number(t.replace(/[,_ ]/g, ''));
    if (height < 1) throw new Error('Block numbers start at 1.');
    return { kind: 'block', height };
  }
  await addressBytes(t); // plain-words error for a typo
  return { kind: 'contract', address: t };
}

const raw = (event, more) => ({ source: String(event?.source ?? ''), name: String(event?.name ?? ''), data: String(event?.data ?? ''), ...more });

/**
 * A contract's recent events, newest first: its own history (account_history), keeping only events it sent.
 * before: the history entry to start below (from the last call's `next`), or null for the newest.
 * Returns { items: [{ source, name, data, tx, seq }], next (number or null when the start was reached) }.
 */
export async function readContractEvents(reader, address, { before = null, entries = LIMITS.entries } = {}) {
  await addressBytes(address);
  const params = { address, limit: entries, ascending: false, irreversible: false };
  if (before !== null) {
    if (before <= 0) return { items: [], next: null };
    params.seq_num = String(before - 1);
  }
  const values = (await reader.call('account_history.get_account_history', params))?.values ?? [];
  const items = [];
  let lowest = null;
  for (const v of values) {
    const seq = Number(v?.seq_num ?? 0);
    lowest = lowest === null ? seq : Math.min(lowest, seq);
    const receipt = v?.trx?.receipt ?? v?.block?.receipt;
    if (!receipt || receipt.reverted) continue;
    const tx = v?.trx?.transaction?.id ?? null;
    for (const e of receipt.events ?? []) if (e?.source === address) items.push(raw(e, { tx, seq }));
  }
  return { items: items.slice(0, LIMITS.events), next: values.length < entries || lowest === null || lowest === 0 ? null : lowest };
}

/** Every event one sent transaction caused, in order. */
export async function readTxEvents(reader, id) {
  const t = await reader.call('transaction_store.get_transactions_by_id', { transaction_ids: [id] });
  const blockId = t?.transactions?.[0]?.containing_blocks?.[0];
  if (!t?.transactions?.[0]?.transaction) throw new Error('The node does not know this transaction (not sent yet, or on another network).');
  if (!blockId) throw new Error('This transaction is not in a block yet: try again in a few seconds.');
  const b = await reader.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: false, return_receipt: true });
  const receipt = b?.block_items?.[0]?.receipt?.transaction_receipts?.find((r) => r.id === id);
  if (!receipt) throw new Error('The node did not send this transaction\'s receipt.');
  if (receipt.reverted) return { items: [], reverted: true };
  return { items: (receipt.events ?? []).slice(0, LIMITS.events).map((e) => raw(e, { tx: id })), reverted: false };
}

/** Every event in one block: its transactions' events, then the block's own (rewards). */
export async function readBlockEvents(reader, height) {
  const head = await reader.headInfo();
  if (height > head.height) throw new Error(`Block ${height} is not made yet (the newest is ${head.height}).`);
  const r = await reader.call('block_store.get_blocks_by_height', { head_block_id: head.id, ancestor_start_height: String(height), num_blocks: LIMITS.blockSpan, return_block: false, return_receipt: true });
  const receipt = r?.block_items?.[0]?.receipt;
  if (!receipt) throw new Error('The node did not send this block.');
  const items = [];
  for (const tr of receipt.transaction_receipts ?? []) {
    if (tr.reverted) continue;
    for (const e of tr.events ?? []) items.push(raw(e, { tx: tr.id ?? null }));
  }
  for (const e of receipt.events ?? []) items.push(raw(e, { tx: null }));
  return { items: items.slice(0, LIMITS.events) };
}

/** Each raw event in plain words. ctx: makeContext(...) from the transaction explainer. */
export async function decodeEvents(ctx, items) {
  const out = [];
  for (const item of items) {
    const e = await explainEvent(ctx, item);
    out.push({ ...item, text: e.text, args: e.args ?? null, decoded: Boolean(e.args) });
  }
  return out;
}

/** Keeps events whose name contains the text (any case); empty text keeps all. */
export function filterEvents(rows, text) {
  const t = String(text ?? '').trim().toLowerCase();
  return t ? rows.filter((r) => r.name.toLowerCase().includes(t)) : rows;
}

/** The short event name people search for: "koinos.contracts.token.transfer_event" -> "transfer_event". */
export const shortName = (name) => String(name ?? '').split('.').pop();

/** Rows as a JSON file an app can read (koinos-events/1). */
export function eventsFile(rows, { query = null, chainId = null, readAt = new Date().toISOString() } = {}) {
  return {
    standard: 'koinos-events/1',
    chainId,
    readAt,
    query,
    events: rows.map((r) => ({ tx: r.tx ?? null, seq: r.seq ?? null, contract: r.source, name: r.name, data: r.data, decoded: r.decoded, args: r.args, text: r.text })),
  };
}

/** Upgrade pass (2026-12-11): the events as CSV for a spreadsheet: transaction, contract, event, what it says. */
export function eventsCsv(rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never a formula in a spreadsheet
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [['transaction', 'contract', 'event', 'what it says', 'raw data'].join(',')];
  for (const r of rows) lines.push([r.tx ?? 'block reward', r.source, r.name, r.text, r.decoded ? '' : r.data].map(cell).join(','));
  return `${lines.join('\n')}\n`;
}
