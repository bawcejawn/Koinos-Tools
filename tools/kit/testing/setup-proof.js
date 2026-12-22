// Test help for contracts that save their set-up transaction (tools/kit/src/setup-proof.js): the answers a node gives
// for a clean set-up, and a stand-in for a published build when the contract is not built (npm test builds none).

import { createHash } from 'node:crypto';
import { bytesField, bytesToBase64url, concatBytes, uint64Field } from '../src/chain-read.js';

export const SETUP_ID = `0x1220${'ab'.repeat(32)}`;
export const SETUP_HEIGHT = 77;
/** Stands in for a build's bytes: see standInBuild. */
export const FAKE_BUILD = new TextEncoder().encode('stand-in for the published build');

/** settings fields 8 (setup_transaction) and 9 (setup_height), as the contracts store them. */
export const setupFields = () => concatBytes(bytesField(8, Uint8Array.from(Buffer.from(SETUP_ID.slice(2), 'hex'))), uint64Field(9, SETUP_HEIGHT));

/** The block_store.get_blocks_by_height answer holding the set-up of `address`. The options bend it for refusals. */
export function setupBlocks(address, initializeEntry, { bytecode = FAKE_BUILD, upload = {}, init = {}, reverted, extra = [], id = SETUP_ID } = {}) {
  const operations = [
    { upload_contract: { contract_id: address, bytecode: bytesToBase64url(bytecode), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true, ...upload } },
    { call_contract: { contract_id: address, entry_point: initializeEntry, args: '', ...init } },
    ...extra,
  ];
  return { block_items: [{ block: { transactions: [{ id, operations }] }, receipt: { transaction_receipts: [{ id, ...(reverted ? { reverted: true } : {}) }] } }] };
}

/** For this test file only: SHA-256 of FAKE_BUILD answers the published fingerprint; every other hash is real. */
export function standInBuild(mock, sha256) {
  const real = crypto.subtle.digest.bind(crypto.subtle);
  const fake = createHash('sha256').update(FAKE_BUILD).digest('hex');
  mock.method(crypto.subtle, 'digest', async (alg, data) => {
    const out = await real(alg, data);
    return Buffer.from(out).toString('hex') === fake ? Uint8Array.from(Buffer.from(sha256, 'hex')).buffer : out;
  });
}
