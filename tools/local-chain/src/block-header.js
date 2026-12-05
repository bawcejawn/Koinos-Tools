// Block ids with governance votes. koilib's prepareBlock leaves out header.approved_proposals (the
// proposals a block producer votes yes on), so the kit adds them and works out the block id again:
// the id is the sha256 multihash of the protobuf-encoded block header (koinos-proto,
// koinos/protocol/protocol.proto, block_header). Only the local test chain uses this.

import { createHash } from 'node:crypto';
import { utils } from 'koilib';

function varint(value) {
  const out = [];
  let n = BigInt(value);
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n) byte |= 0x80;
    out.push(byte);
  } while (n);
  return out;
}

const fromHex = (hex) => Buffer.from(String(hex).replace(/^0x/, ''), 'hex');
const fromB64 = (text) => Buffer.from(String(text).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

const PROPOSAL_ID = /^0x1220[0-9a-f]{64}$/;

// Protobuf bytes of a block header as koilib and the node write it in JSON.
export function encodeBlockHeader(header) {
  const out = [];
  const bytes = (field, value) => {
    if (!value.length) return;
    out.push(...varint((field << 3) | 2), ...varint(value.length), ...value);
  };
  const number = (field, value) => {
    if (BigInt(value) === 0n) return;
    out.push(...varint(field << 3), ...varint(value));
  };
  bytes(1, fromHex(header.previous ?? ''));
  number(2, header.height ?? 0);
  number(3, header.timestamp ?? 0);
  bytes(4, fromB64(header.previous_state_merkle_root ?? ''));
  bytes(5, fromB64(header.transaction_merkle_root ?? ''));
  bytes(6, header.signer ? Buffer.from(utils.decodeBase58(header.signer)) : Buffer.alloc(0));
  for (const id of header.approved_proposals ?? []) bytes(7, fromHex(id));
  return Uint8Array.from(out);
}

export function blockId(header) {
  return `0x1220${createHash('sha256').update(encodeBlockHeader(header)).digest('hex')}`;
}

// Adds yes votes for these proposal ids (0x1220... hex) to a block made by koilib's prepareBlock,
// and gives it its new id. The block must be signed after this.
export function addVotes(block, proposalIds) {
  const ids = [...new Set(proposalIds)];
  if (!ids.length) return block;
  for (const id of ids) if (!PROPOSAL_ID.test(id)) throw new Error(`not a proposal id: ${id}`);
  block.header = { ...block.header, approved_proposals: ids };
  block.id = blockId(block.header);
  return block;
}
