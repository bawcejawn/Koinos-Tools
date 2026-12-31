// A pretend Koinos node for the fast tests: answers the read calls the scanner makes, from a
// plain description of the chain. No network, no keys.
import { createHash } from 'node:crypto';
import { base58Encode, base58Decode, base64ToBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, MAINNET_CHAIN_ID, encodeMessage } from '../src/scanner.js';

const sha = (b) => createHash('sha256').update(b).digest();

// A valid Koinos address made from a word (version 0, 20 bytes, double-SHA-256 checksum).
export function addr(word) {
  const body = Buffer.concat([Buffer.from([0]), sha(Buffer.from(word)).subarray(0, 20)]);
  const check = sha(sha(body)).subarray(0, 4);
  return base58Encode(Uint8Array.from(Buffer.concat([body, check])));
}

export const hex = (word) => sha(Buffer.from(`code:${word}`)).toString('hex');

const str = (s) => encodeMessage([[1, new TextEncoder().encode(s)]]);

// chain = {
//   chainId, history: { [address]: [entries newest first] } | null (no history service),
//   contracts: { [address]: { codeSha256, system, flags: { call, transaction, upload } } },
//   tokens: { [address]: { symbol, name, decimals, balances: { owner: n }, allowances: { owner: [[spender, value]] }, noAllowances, noAllowance } },
//   fail: { [method]: 'http' | 'error' | 'cors' }, calls: [] (filled in)
//   ('cors' = what a browser sees when a busy node answers without CORS headers: fetch throws a TypeError)
// }
export function fakeNode(chain) {
  chain.calls = [];
  chain.chainId ??= MAINNET_CHAIN_ID;
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
  const nodeError = (message) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { message } }) });
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    chain.calls.push({ method, params });
    const mode = chain.fail?.[method];
    if (mode === 'http') return { ok: false, status: 500, json: async () => ({}) };
    if (mode === 'cors') throw new TypeError('Failed to fetch');
    if (mode === 'error') return nodeError('boom');
    if (method === 'chain.get_chain_id') return ok({ chain_id: chain.chainId });
    if (method === 'chain.invoke_system_call') {
      const target = base58Encode(decodeFields(base64ToBytes(params.args))[1][0]);
      const c = chain.contracts?.[target];
      if (!c) return ok({});
      const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(c.codeSha256, 'hex')]);
      const inner = encodeMessage([[1, hash], [2, Boolean(c.system)], [3, Boolean(c.flags?.call)], [4, Boolean(c.flags?.transaction)], [5, Boolean(c.flags?.upload)]]);
      return ok({ value: bytesToBase64url(encodeMessage([[1, inner]])) });
    }
    if (method === 'chain.read_contract') {
      const t = chain.tokens?.[params.contract_id];
      if (!t) return nodeError('contract does not exist / unknown entry point');
      const args = decodeFields(base64ToBytes(params.args ?? ''));
      const reply = (bytes) => ok({ result: bytesToBase64url(bytes) });
      switch (params.entry_point) {
        case ENTRY.symbol: return reply(str(t.symbol));
        case ENTRY.name: return reply(str(t.name ?? t.symbol));
        case ENTRY.decimals: return reply(encodeMessage([[1, BigInt(t.decimals ?? 8)]]));
        case ENTRY.balanceOf: {
          const owner = base58Encode(args[1][0]);
          return reply(encodeMessage([[1, BigInt(t.balances?.[owner] ?? 0)]]));
        }
        case ENTRY.allowance: {
          if (t.noAllowance) return nodeError('unknown entry point');
          const [owner, spender] = [1, 2].map((n) => base58Encode(args[n][0]));
          return reply(encodeMessage([[1, BigInt((t.allowances?.[owner] ?? []).find(([s]) => s === spender)?.[1] ?? 0)]]));
        }
        case ENTRY.getAllowances: {
          if (t.noAllowances) return nodeError('unknown entry point');
          const ownerBytes = args[1][0];
          const owner = base58Encode(ownerBytes);
          const start = args[2]?.[0] ? base58Encode(args[2][0]) : null;
          const limit = Number(args[3]?.[0] ?? 10);
          let list = [...(t.allowances?.[owner] ?? [])].sort((a, b) => (a[0] < b[0] ? -1 : 1));
          if (start) list = list.filter(([s]) => s > start);
          list = list.slice(0, limit);
          const items = list.map(([s, v]) => [2, encodeMessage([[1, base58Decode(s)], [2, BigInt(v)]])]);
          return reply(encodeMessage([[1, ownerBytes], ...items]));
        }
        default: return nodeError('unknown entry point');
      }
    }
    if (method === 'account_history.get_account_history') {
      if (chain.history === null) return nodeError('unknown method account_history');
      const all = chain.history?.[params.address] ?? [];
      // ascending: oldest first from seq_num (default 0); otherwise newest first from seq_num.
      const values = params.ascending
        ? all.filter((e) => Number(e.seq_num) >= Number(params.seq_num ?? 0)).sort((x, y) => Number(x.seq_num) - Number(y.seq_num)).slice(0, params.limit)
        : all.filter((e) => Number(e.seq_num) <= (params.seq_num === undefined ? Infinity : Number(params.seq_num))).slice(0, params.limit);
      return ok(values.length ? { values } : {});
    }
    return nodeError(`unknown method ${method}`);
  };
  return fetchFn;
}

// Builds history entries (newest first, seq numbers counting down).
export function history(owner, txs) {
  return txs.map((tx, i) => ({ seq_num: String(txs.length - 1 - i), trx: tx }));
}

// A transaction the owner sent that calls `contract`, with events.
export function sentTx(owner, { calls = [], events = [], reverted = false } = {}) {
  return {
    transaction: { id: '0x00', header: { payer: owner }, operations: calls.map((c) => ({ call_contract: { contract_id: c, entry_point: 1, args: '' } })) },
    receipt: { reverted, events },
  };
}

export function approveEvent(token, owner, spender, value) {
  const data = encodeMessage([[1, base58Decode(owner)], [2, base58Decode(spender)], [3, BigInt(value)]]);
  return { source: token, name: 'token.approve_event', data: bytesToBase64url(data), impacted: [spender, owner] };
}

export function transferEvent(token, from, to) {
  return { source: token, name: 'token.transfer_event', data: '', impacted: [to, from] };
}
