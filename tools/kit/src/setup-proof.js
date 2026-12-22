// The proof that a sealed contract from this repo started clean, checked with read calls only and no library, so a
// read-only page can check it too. The token lock, the game kit and the boss raid (and every tool that imports
// checkSetupProof from tools/token-lock/src/lock.js) use this one check.
//
// The contracts refuse to be set up on an address that already holds records, and save the id and block height of the
// transaction that set them up. This reads that transaction back from the chain.

import { base64urlToBytes } from './chain-read.js';

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromB64 = (text) => base64urlToBytes(String(text ?? ''));
const sha256Hex = async (bytes) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

/**
 * Checks that the transaction a contract says set it up is on the chain, in a block near the saved height, not
 * reverted, with exactly two operations: a published build uploaded to this address with all three switches on, then
 * initialize. call(method, params) makes one read call and resolves with its result. info: { setupTransaction
 * (base64), setupHeight }. initializeEntry: the contract's initialize entry point. codes: { sha256: template name } of the
 * builds this repo published. Returns { ok, reason }.
 */
export async function checkSetup(call, address, info, { initializeEntry, codes }) {
  if (!info.setupTransaction || !info.setupHeight) return { ok: false, reason: 'It does not say how it was set up.' };
  const txId = `0x${toHex(fromB64(info.setupTransaction))}`;
  const head = await call('chain.get_head_info', {});
  const answer = await call('block_store.get_blocks_by_height', {
    head_block_id: head.head_topology.id, ancestor_start_height: Number(info.setupHeight), num_blocks: 2, return_block: true, return_receipt: true,
  });
  for (const item of answer?.block_items ?? []) {
    const tx = (item.block?.transactions ?? []).find((x) => x?.id === txId);
    if (!tx) continue;
    const receipt = (item.receipt?.transaction_receipts ?? []).find((x) => x?.id === txId);
    if (!receipt || receipt.reverted) return { ok: false, reason: 'Its set-up transaction was reverted.' };
    const ops = tx.operations ?? [];
    const up = ops[0]?.upload_contract;
    const init = ops[1]?.call_contract;
    if (ops.length !== 2 || !up || !init) return { ok: false, reason: 'Its set-up transaction is not an upload followed by initialize.' };
    if (up.contract_id !== address || init.contract_id !== address || Number(init.entry_point) !== initializeEntry) return { ok: false, reason: 'Its set-up transaction is for another address.' };
    if (!(up.authorizes_call_contract && up.authorizes_transaction_application && up.authorizes_upload_contract)) return { ok: false, reason: 'It was set up with a safety switch off.' };
    const sha = await sha256Hex(fromB64(up.bytecode));
    if (!Object.hasOwn(codes, sha) || !codes[sha]) return { ok: false, reason: 'It was set up with code that is not a Koinos Tools build.' };
    return { ok: true };
  }
  return { ok: false, reason: 'Its set-up transaction was not found where it says.' };
}

/** checkSetup through a createReader(...) client. A node that does not answer is a reason too, never a pass. */
export async function readerSetupProof(reader, address, info, options) {
  try {
    return await checkSetup((method, params) => reader.call(method, params), String(address).trim(), info, options);
  } catch (e) {
    return { ok: false, unread: true, reason: `Its set-up could not be checked on this node (${e.message}) Try again.` };
  }
}
