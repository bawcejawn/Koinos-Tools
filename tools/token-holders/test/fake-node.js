// A stand-in Koinos node for the fast tests: one token with a made-up history and balances.
// Answers only the read calls the holders reader makes. No network.
import { createHash, randomBytes } from 'node:crypto';
import { base58Encode, base64ToBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY_POINTS } from '../src/holders.js';

const sha = (b) => createHash('sha256').update(b).digest();

// A valid random Koinos address (version byte, 20 bytes, 4-byte checksum).
export function randomAddress() {
  const body = Buffer.concat([Buffer.from([0]), randomBytes(20)]);
  return base58Encode(Buffer.concat([body, sha(sha(body)).subarray(0, 4)]));
}

const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
};
const numberAnswer = (n) => (BigInt(n) === 0n ? new Uint8Array(0) : Uint8Array.from([0x08, ...varint(n)]));
const textAnswer = (s) => {
  const b = new TextEncoder().encode(s);
  return Uint8Array.from([0x0a, b.length, ...b]);
};

// history: list of [from|null, to|null] moves; each becomes one history entry whose event touches
// both accounts. balances: { address: bigint }.
export function fakeNode({ token, chainId = 'test-chain', symbol = 'TST', name = 'Test token', decimals = 8, supply, history = [], balances = {}, failBalanceOnce = new Set(), calls = [] }) {
  const entries = history.map(([from, to], i) => ({
    seq_num: i === 0 ? undefined : String(i), // protobuf JSON leaves 0 out
    trx: {
      transaction: { id: `0x${String(i).padStart(4, '0')}` },
      receipt: { events: [{ source: token, name: 'token.transfer_event', impacted: [to, from].filter(Boolean) }, { source: randomAddress(), impacted: [randomAddress()] }] },
    },
  }));
  const state = { entries, balances, failBalanceOnce };
  const answer = (method, params) => {
    calls.push(method);
    if (method === 'chain.get_chain_id') return { chain_id: chainId };
    if (method === 'chain.read_contract') {
      if (params.contract_id !== token) throw new Error('contract not found');
      const ep = params.entry_point;
      if (ep === ENTRY_POINTS.symbol) return { result: bytesToBase64url(textAnswer(symbol)) };
      if (ep === ENTRY_POINTS.name) return { result: bytesToBase64url(textAnswer(name)) };
      if (ep === ENTRY_POINTS.decimals) return { result: bytesToBase64url(numberAnswer(decimals)) };
      if (ep === ENTRY_POINTS.totalSupply) {
        if (supply === 'refused') throw new Error('user code cannot access system space');
        return { result: bytesToBase64url(numberAnswer(supply)) };
      }
      if (ep === ENTRY_POINTS.balanceOf) {
        const owner = base58Encode(decodeFields(base64ToBytes(params.args))[1][0]);
        if (state.failBalanceOnce.has(owner)) {
          state.failBalanceOnce.delete(owner);
          throw new Error('busy');
        }
        return { result: bytesToBase64url(numberAnswer(state.balances[owner] ?? 0n)) };
      }
      throw new Error('unknown entry point');
    }
    if (method === 'account_history.get_account_history') {
      if (params.address !== token) return { };
      const all = state.entries;
      if (all.length === 0) return {};
      const start = params.seq_num === undefined ? (params.ascending ? 0 : all.length - 1) : Number(params.seq_num);
      const out = [];
      for (let i = start; i >= 0 && i < all.length && out.length < params.limit; i += params.ascending ? 1 : -1) out.push(all[i]);
      return out.length ? { values: out } : {};
    }
    if (method === 'transaction_store.get_transactions_by_id') return { transactions: [{ containing_blocks: ['0xblock'] }] };
    if (method === 'block_store.get_blocks_by_id') return { block_items: [{ block: { header: { timestamp: '1700000000000' } } }] };
    throw new Error(`unexpected method ${method}`);
  };
  const fetchFn = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    try {
      const result = answer(method, params);
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
    } catch (e) {
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message: e.message } }) };
    }
  };
  // Adds a move after the fact (new activity since the last reading).
  const move = (from, to) => state.entries.push({ seq_num: String(state.entries.length), trx: { transaction: { id: '0xnew' }, receipt: { events: [{ source: token, impacted: [to, from].filter(Boolean) }] } } });
  return { fetchFn, state, move, calls };
}

// For snapshots (item 88): a token whose history entries happen at the given block heights. moves: [height, events, reverted?]
export function chain(token, moves, balancesNow, { chainId = 'test-chain', symbol = 'TST', decimals = 8 } = {}) {
  const node = fakeNode({ token, supply: 0n, balances: balancesNow, chainId, symbol, decimals });
  const heightOf = new Map();
  node.state.entries = moves.map(([height, events, reverted = false], i) => {
    const id = `0x${(i + 1).toString(16).padStart(8, '0')}`;
    heightOf.set(id, height);
    return { seq_num: i === 0 ? undefined : String(i), trx: { transaction: { id }, receipt: { reverted, events } } };
  });
  const inner = node.fetchFn;
  const reads = { blocks: 0 };
  node.fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const reply = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (method === 'transaction_store.get_transactions_by_id') return reply({ transactions: params.transaction_ids.map((id) => ({ containing_blocks: [`0xb${id}`] })) });
    if (method === 'block_store.get_blocks_by_id') {
      reads.blocks += 1;
      return reply({ block_items: params.block_ids.map((b) => ({ block_id: b, block_height: String(heightOf.get(b.slice(3))) })) });
    }
    return inner(url, init);
  };
  node.reads = reads;
  return node;
}

