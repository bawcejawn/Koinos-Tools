// A fake Koinos node for tests: answers the read calls the upgrade watcher makes, from plain data.
// Nothing here talks to a real network.
import { addressBytes, base58Decode, bytesToBase64url, decodeFields } from '../src/upgrades.js';

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
export const TOKEN = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
export const CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const SHA_A = 'a'.repeat(64);
export const SHA_B = 'b'.repeat(64);

function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}

export function field(num, value) {
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'bigint') return [...varint((num << 3) | 0), ...varint(value === true ? 1 : value === false ? 0 : value)];
  return [...varint((num << 3) | 2), ...varint(value.length), ...value];
}

const hexBytes = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));

// The bytes get_contract_metadata answers for { codeSha256, system, flags }.
export function metadataBytes({ codeSha256, system = false, flags = {} }, { multihash = true } = {}) {
  const hash = multihash ? [0x12, 0x20, ...hexBytes(codeSha256)] : [...hexBytes(codeSha256)];
  const inner = [...field(1, hash)];
  if (system) inner.push(...field(2, true));
  if (flags.call) inner.push(...field(3, true));
  if (flags.transaction) inner.push(...field(4, true));
  if (flags.upload) inner.push(...field(5, true));
  return Uint8Array.from(field(1, inner));
}

// fakeNode({ contracts: { addr: state }, names: { koin: addr }, history: { addr: [values] }, txs: { id: { block, height, time } } })
export function fakeNode({ chainId = CHAIN_ID, contracts = {}, names = {}, history = {}, txs = {}, fail = {} } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const answer = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (fail[method]) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: fail[method] } }) };
    if (method === 'chain.get_chain_id') return answer({ chain_id: chainId });
    if (method === 'chain.invoke_system_call') {
      // Like the real Koinos JSON-RPC service: unpadded base64 of the wrong length is refused.
      if (params.args.length % 4 !== 0) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: 'Unable to translate request' } }) };
      const args = decodeFields(Uint8Array.from(atob(params.args.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (params.args.length % 4)) % 4)), (c) => c.charCodeAt(0)));
      const arg = args[1][0];
      if (params.id === 112) {
        const { base58Encode } = await import('../src/upgrades.js');
        const state = contracts[base58Encode(arg)];
        return answer(state ? { value: bytesToBase64url(metadataBytes(state, state.options)) } : {});
      }
      if (params.name === 'get_contract_address') {
        const address = names[new TextDecoder().decode(arg)];
        if (!address) return answer({});
        return answer({ value: bytesToBase64url(Uint8Array.from(field(1, field(1, [...base58Decode(address)])))) });
      }
      throw new Error('unexpected system call');
    }
    if (method === 'account_history.get_account_history') {
      const up = params.ascending === true;
      const all = (history[params.address] ?? []).slice().sort((a, b) => (up ? a.seq_num - b.seq_num : b.seq_num - a.seq_num));
      const start = params.seq_num === undefined ? (up ? 0 : Infinity) : Number(params.seq_num);
      const values = all.filter((v) => (up ? v.seq_num >= start : v.seq_num <= start)).slice(0, params.limit);
      return answer({ values: values.map((v) => ({ ...v, seq_num: String(v.seq_num) })) });
    }
    if (method === 'transaction_store.get_transactions_by_id') {
      const t = txs[params.transaction_ids[0]];
      return answer(t ? { transactions: [{ containing_blocks: [t.block], ...(t.transaction && { transaction: t.transaction }) }] } : {});
    }
    if (method === 'block_store.get_blocks_by_id') {
      const t = Object.values(txs).find((x) => x.block === params.block_ids[0]);
      return answer({ block_items: [{ block_id: t.block, block_height: String(t.height), block: { header: { timestamp: String(t.time) } } }] });
    }
    throw new Error(`unexpected method ${method}`);
  };
  return { fetchFn, calls };
}

// An account history entry with one upload_contract operation.
export function uploadEntry(seq, address, bytecode, { reverted = false, flags = {}, id = `0x1220${String(seq).padStart(64, '0')}` } = {}) {
  return {
    seq_num: seq,
    trx: {
      transaction: { id, operations: [{ upload_contract: {
        contract_id: address,
        bytecode: bytesToBase64url(bytecode),
        ...(flags.call && { authorizes_call_contract: true }),
        ...(flags.transaction && { authorizes_transaction_application: true }),
        ...(flags.upload && { authorizes_upload_contract: true }),
      } }] },
      receipt: { id, ...(reverted && { reverted: true }) },
    },
  };
}

export const transferEntry = (seq) => ({ seq_num: seq, trx: { transaction: { id: `0xt${seq}`, operations: [{ call_contract: { contract_id: KOIN } }] }, receipt: {} } });

export { addressBytes };
