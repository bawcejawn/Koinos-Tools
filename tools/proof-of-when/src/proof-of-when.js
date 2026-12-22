// Proof of when (item 161): prove you had a file on a date, without sharing the file.
//
// How (no new contract, so it works on mainnet today):
//  - the page makes the file's SHA-256 fingerprint in the browser; the file itself never leaves the computer;
//  - the person's own wallet signs ONE KOIN transfer of the smallest amount (0.00000001 KOIN) to the Koinos Tools tip
//    address, with the memo "proof-of-when:v1:sha256:<fingerprint>". KOIN refuses a transfer to yourself ("cannot
//    transfer to self", checked on a local chain), so the stamp needs a receiver; one fixed receiver keeps every stamp
//    in one place, easy to check;
//  - the block that holds the transaction has a time (set by its producer, within the network's limits, and fixed once
//    the block is final): the file existed by then.
//  - Checking needs only the proof link (transaction id + fingerprint) and, to be sure it is the same file, the file.
//
// Pure rules here (fingerprint, memo, links, reading a stored transaction). stamp.js signs and sends.

import { KOIN, TRANSFER_ENTRY, readTransferArgs } from '../../pay-links/src/request.js';

export const VERSION = 'v1';
export const MEMO_PREFIX = `proof-of-when:${VERSION}:sha256:`;
/** Where every stamp goes: the Koinos Tools tip address (site/tools.json donate.koinos). */
export const STAMP_TO = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
/** What a stamp sends: the smallest KOIN amount, 0.00000001 KOIN. */
export const STAMP_RAW = 1n;
export const SITE_URL = 'https://koinos-tools.pages.dev/proof-of-when/';
export const LIMITS = Object.freeze({ fileBytes: 2 * 1024 ** 3, label: 80 });

const HEX64 = /^[0-9a-f]{64}$/;
const TX_ID = /^0x1220[0-9a-f]{64}$/;

/** The SHA-256 fingerprint of a file's bytes (ArrayBuffer or Uint8Array), as 64 lowercase hex letters. */
export async function fingerprint(bytes) {
  let view;
  if (bytes instanceof ArrayBuffer) view = new Uint8Array(bytes);
  else if (bytes instanceof Uint8Array) view = bytes;
  else throw new TypeError('fingerprint needs the file\'s bytes');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', view));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The memo for a fingerprint. */
export function memoFor(sha) {
  const s = String(sha ?? '').toLowerCase();
  if (!HEX64.test(s)) throw new Error('A fingerprint is 64 letters and numbers (0-9, a-f).');
  return `${MEMO_PREFIX}${s}`;
}

/** The fingerprint in a memo, or null when the memo is not a stamp. */
export function shaOfMemo(memo) {
  const m = String(memo ?? '');
  if (!m.startsWith(MEMO_PREFIX)) return null;
  const s = m.slice(MEMO_PREFIX.length);
  return HEX64.test(s) ? s : null;
}

/** A plain label the person may add to THEIR link (never sent to the chain). */
export function cleanLabel(text) {
  const s = String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, LIMITS.label).join('');
}

/** The proof link: the transaction, the fingerprint, and an optional label. Nothing private is in it. */
export function proofLink({ tx, sha, label = '' }, base = SITE_URL) {
  if (!TX_ID.test(String(tx))) throw new Error('A transaction id looks like 0x1220 followed by 64 letters and numbers.');
  memoFor(sha);
  const u = new URL(base);
  u.searchParams.set('tx', tx);
  u.searchParams.set('sha', String(sha).toLowerCase());
  const l = cleanLabel(label);
  if (l) u.searchParams.set('label', l);
  return u.href;
}

/** A proof link's parts from location.search, or null when it holds no proof. */
export function readProofLink(search) {
  const p = new URLSearchParams(search);
  const tx = String(p.get('tx') ?? '').toLowerCase();
  const sha = String(p.get('sha') ?? '').toLowerCase();
  if (!TX_ID.test(tx) || !HEX64.test(sha)) return null;
  return { tx, sha, label: cleanLabel(p.get('label')) };
}

/**
 * The stamp in a stored transaction (from transaction_store): { from, sha } or null. Exactly one operation, a call to
 * KOIN's transfer, to the stamp address, of the stamp amount, with a stamp memo, paid by the sender. Anything else
 * (more operations, another token, another receiver, another amount) is not a stamp of this tool.
 */
export function stampIn(transaction, { koin = KOIN, to = STAMP_TO } = {}) {
  const ops = transaction?.operations;
  if (!Array.isArray(ops) || ops.length !== 1) return null;
  const call = ops[0]?.call_contract;
  if (!call || call.contract_id !== koin || Number(call.entry_point) !== TRANSFER_ENTRY) return null;
  const args = readTransferArgs(call.args);
  if (!args || args.to !== to || args.value !== STAMP_RAW) return null;
  const sha = shaOfMemo(args.memo);
  if (!sha) return null;
  if (transaction?.header?.payer !== args.from) return null;
  return { from: args.from, sha };
}

/**
 * Checks a proof against the chain. reader: tools/kit createReader (read methods only), or anything with call().
 * Returns { ok, why?, from, sha, blockNumber, time (ms), final (irreversible), matches (the given fingerprint) }.
 */
export async function checkProof(reader, { tx, sha }, { koin = KOIN, to = STAMP_TO } = {}) {
  const t = await reader.call('transaction_store.get_transactions_by_id', { transaction_ids: [tx] });
  const item = t?.transactions?.[0];
  if (!item?.transaction) return { ok: false, why: 'This network does not know that transaction (another network, or not sent yet).' };
  if (item.transaction.id !== tx) return { ok: false, why: 'The node answered with another transaction.' };
  const stamp = stampIn(item.transaction, { koin, to });
  if (!stamp) return { ok: false, why: 'That transaction is not a Proof of when stamp.' };
  const blockId = item.containing_blocks?.[0];
  if (!blockId) return { ok: false, why: 'That transaction is not in a block yet. Try again in a minute.' };
  const b = await reader.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: true });
  const bi = b?.block_items?.[0];
  if (!bi || (bi.block_id && bi.block_id !== blockId)) return { ok: false, why: 'The node answered with another block.' };
  const receipt = (bi?.receipt?.transaction_receipts ?? []).find((r) => r?.id === tx);
  if (!receipt) return { ok: false, why: 'The node has not stored that block\'s receipt yet. Try again in a minute.' };
  if (receipt.reverted) return { ok: false, why: 'That stamp failed on chain (it was reverted), so it proves nothing.' };
  const blockNumber = Number(bi.block_height ?? bi.block?.header?.height);
  const time = Number(bi.block?.header?.timestamp);
  if (!Number.isFinite(blockNumber) || !Number.isFinite(time) || time <= 0) return { ok: false, why: 'The node gave no block time.' };
  const head = await reader.call('chain.get_head_info', {});
  const lib = Number(head?.last_irreversible_block ?? 0); // left out of the answer when 0
  // The transaction store can list a block from a fork that was dropped: the block at that height on the chain the
  // node follows now must be this one.
  const onChain = await reader.call('block_store.get_blocks_by_height', {
    head_block_id: head?.head_topology?.id, ancestor_start_height: String(blockNumber), num_blocks: 1, return_block: false, return_receipt: false,
  });
  if (onChain?.block_items?.[0]?.block_id !== blockId) return { ok: false, why: 'That stamp is in a block the network dropped (a fork). Stamp the file again.' };
  return {
    ok: true, from: stamp.from, sha: stamp.sha, blockNumber, time, final: blockNumber <= lib,
    matches: sha ? stamp.sha === String(sha).toLowerCase() : null,
  };
}

/** The "Check before you sign" lines for a stamp. */
export function describeStamp({ from, sha, fileName }) {
  memoFor(sha);
  return [
    `From your wallet: ${from}`,
    `Sends 0.00000001 KOIN (the smallest amount there is) to the Koinos Tools tip address ${STAMP_TO}. KOIN cannot be sent to yourself, so a stamp needs a receiver.`,
    `Its note says: ${MEMO_PREFIX}${sha}`,
    `That is the fingerprint of ${fileName ? `"${fileName}"` : 'your file'}. The file itself is never sent, and the fingerprint cannot be turned back into it.`,
    'It also uses a little Mana from your KOIN (Mana refills by itself).',
  ];
}

/** The plain words for a checked proof: { level: good|bad, text }. */
export function proofWords(r) {
  if (!r.ok) return { level: 'bad', text: r.why, big: r.why, note: '', details: [] };
  const date = new Date(r.time).toISOString().replace('T', ' ').slice(0, 16);
  const when = `${date} UTC (block ${r.blockNumber}${r.final ? ', final' : ', not final yet: check again in a few minutes'})`;
  const day = `${new Date(r.time).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).replace(/\u202f/g, ' ')} UTC`;
  const by = `Stamped by ${r.from}.`;
  const soon = r.final ? '' : ' Not final yet: the chain could still drop this block. Check again in a few minutes.';
  const details = [`Block: ${r.blockNumber}`, `Fingerprint in the stamp: ${r.sha}`];
  const short = r.matches === false ? { big: 'This is NOT the stamped file', note: `The stamp is real, from ${day}, but for another file. Even one changed letter makes another file. ${by}${soon}`, details }
    : r.matches === true ? { big: r.final ? `Proven: this file existed by ${day}` : `This is the stamped file, from ${day}, but not final yet`, note: `${by}${soon}`, details }
      : { big: `A real stamp from ${day}${r.final ? '' : ', not final yet'}`, note: `Drop the file below to see that it is the stamped one. ${by}${soon}`, details };
  const sure = r.final ? 'good' : 'warn'; // green only once nobody can change it
  if (r.matches === false) return { ...short, level: 'bad', text: `This is NOT the stamped file: its fingerprint differs from the stamp (a real stamp from ${when}, for another file).` };
  if (r.matches === true) return { ...short, level: sure, text: `${r.final ? 'Proven: this exact file existed by' : 'The stamped file, from'} ${when}, stamped by ${r.from}.` };
  return { ...short, level: sure, text: `A real stamp from ${when}, by ${r.from}. Drop the file to see that it is the same one.` };
}

/**
 * The line under the file box. Green only against a stamp that was read from the chain: a link can carry any
 * fingerprint. result: checkProof's answer, or null while (or when) the stamp could not be read.
 */
export function fileWords({ sha, linkSha, result }) {
  if (sha !== (result?.ok ? result.sha : linkSha)) return { level: 'bad', text: `❌ Not the same file: its fingerprint is not the one in ${result?.ok ? 'the stamp' : 'this link'}.` };
  if (result?.ok) return { level: result.final ? 'good' : 'warn', text: `${result.final ? '✅ ' : ''}Same file: its fingerprint matches the stamp.` };
  return { level: 'warn', text: `This file fits the link, but ${result ? 'no stamp was confirmed (see above)' : 'the stamp itself is not read yet'}, so this proves nothing yet.` };
}
