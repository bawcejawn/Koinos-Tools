// A pretend node for the token report card tests: token contracts with holders and history, contract
// code fingerprints, A Few Pools' pool contract and KoinDX's periphery and pairs, in the same layouts as
// mainnet (A Few Pools and KoinDX through the liquidity positions tool's pretend node, which is checked
// against real mainnet answers). No network, no keys.
import { ENTRY as WALLET, argsBase64, encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY_POINTS as TOKEN } from '../../token-holders/src/holders.js';
import { ENTRY as QUOTE } from '../../swap-quote/src/chain.js';
import { LOCK_ENTRY } from '../src/locks.js';
import { makeAnswer as lpAnswer } from '../../liquidity-positions/test/fake-node.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const GET_ALLOWANCES = WALLET.getAllowances;
const s = (t) => new TextEncoder().encode(t);
const b64 = (bytes) => argsBase64(bytes);
const hex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

const YEAR_AHEAD = () => BigInt(Date.now()) + 365n * 86_400_000n; // a lock's end date, unless the test says one

/** A token history entry: a transfer event that touched these accounts. */
export const transfer = (seq, token, ...impacted) => ({
  seq_num: String(seq),
  trx: { transaction: { id: `0x1220${String(seq).padStart(64, '0')}` }, receipt: { events: [{ source: token, name: 'token.transfer_event', impacted }] } },
});

/**
 * state = {
 *   chainId,
 *   code: { address: { sha (64 hex), system?, upload? } },          // contracts (anything else is a wallet)
 *   tokens: { address: { name, symbol, decimals, supply, balances: { owner: n }, history: [entry] | null } },
 *   afp: [...], koindx: { pair: {...} },                             // as in liquidity-positions/test/fake-node.js
 *   periphery: { address, pairs: { 'tokenA|tokenB' (sorted): pair } },
 *   locks: { address: lock from fixtures.js pretendLock() },          // token lock contracts
 *   down: [method or contract that fails],
 * }
 */
export function makeAnswer(state) {
  state.calls ??= [];
  const lp = lpAnswer(state);
  return async (method, params) => {
    state.calls.push({ method, params });
    if ((state.down ?? []).includes(method) || (state.down ?? []).includes(params?.contract_id)) throw new Error('node is busy');
    if (method === 'chain.get_chain_id') return { chain_id: state.chainId ?? MAINNET_CHAIN_ID };
    if (method === 'chain.invoke_system_call') {
      const address = base58Encode(decodeFields(base64ToBytes(params.args))[1][0]);
      const c = state.code?.[address];
      if (!c) return {};
      const inner = encodeMessage([[1, Uint8Array.from([0x12, 0x20, ...hex(c.sha)])], [2, Boolean(c.system)], [3, Boolean(c.sealed)], [4, Boolean(c.sealed)], [5, Boolean(c.upload || c.sealed)]]);
      return { value: b64(encodeMessage([[1, inner]])) };
    }
    if (method === 'chain.get_head_info') return { head_topology: { id: '0x1220ff', height: '9000' }, head_block_time: String(state.headTime ?? Date.now()) };
    if (method === 'block_store.get_blocks_by_height') {
      const at = Number(params.ancestor_start_height);
      const made = Object.values(state.locks ?? {}).filter((l) => l.setupHeight === at && l.setup);
      return { block_items: [{ block: { transactions: made.map((l) => l.setup) }, receipt: { transaction_receipts: made.map((l) => ({ id: l.setup.id })) } }] };
    }
    if (method === 'account_history.get_account_history') {
      const t = state.tokens?.[params.address];
      if (!t || t.history === null) throw new Error('unknown method');
      const all = [...(t.history ?? [])].sort((a, b) => Number(a.seq_num) - Number(b.seq_num));
      const seq = params.seq_num === undefined ? null : Number(params.seq_num);
      const list = params.ascending
        ? all.filter((e) => seq === null || Number(e.seq_num) >= seq)
        : all.filter((e) => seq === null || Number(e.seq_num) <= seq).reverse();
      return { values: list.slice(0, params.limit) };
    }
    // The transaction and block stores, for the times of history entries (dead or alive, item 67).
    // state.usedAt: { [seq]: ms } for a token's entries; any other entry is dated a day ago.
    if (method === 'transaction_store.get_transactions_by_id') {
      return { transactions: params.transaction_ids.map((id) => ({ transaction: { id }, containing_blocks: [`0x1220f${id.slice(-63)}`] })) };
    }
    if (method === 'block_store.get_blocks_by_id') {
      return {
        block_items: params.block_ids.map((id) => {
          const seq = Number(id.slice(-63));
          const time = state.usedAt?.[seq] ?? Date.now() - 86_400_000;
          return { block_id: id, block_height: String(1000 + seq), block: { header: { timestamp: String(time), height: String(1000 + seq) } } };
        }),
      };
    }
    if (method !== 'chain.read_contract') throw new Error(`unexpected method ${method}`);
    const { contract_id: id, entry_point: entry } = params;
    const f = decodeFields(base64ToBytes(params.args ?? ''));
    const lock = state.locks?.[id];
    if (lock) {
      if (entry === LOCK_ENTRY.get_info) return { result: b64(encodeMessage([[1, s('koinos-tools-token-lock/3')], [8, hex(lock.setupId)], [9, lock.setupHeight]])) };
      if (entry === LOCK_ENTRY.held) return { result: b64(encodeMessage([[1, lock.held]])) };
      if (entry === LOCK_ENTRY.get_locks_by_token) {
        const list = lock.records.map((r, i) => ({ id: BigInt(i + 1), ...r })).filter((r) => r.id > (f[2]?.[0] ?? 0n)).slice(0, Number(f[3][0]));
        return { result: b64(encodeMessage(list.map((r) => [1, encodeMessage([[1, r.id], [5, r.amount], [6, r.claimed ?? 0n], [7, r.start ?? 1n], [8, r.cliff ?? r.end ?? YEAR_AHEAD()], [9, r.end ?? YEAR_AHEAD()]])]))) };
      }
      throw new Error('unknown entry point');
    }
    const t = state.tokens?.[id];
    if (t) {
      if (entry === TOKEN.name) return { result: b64(encodeMessage([[1, s(t.name)]])) };
      if (entry === TOKEN.symbol) return { result: b64(encodeMessage([[1, s(t.symbol)]])) };
      if (entry === TOKEN.decimals) return { result: b64(encodeMessage([[1, BigInt(t.decimals)]])) };
      if (entry === TOKEN.totalSupply) return { result: b64(encodeMessage([[1, BigInt(t.supply)]])) };
      if (entry === TOKEN.balanceOf) return { result: b64(encodeMessage([[1, BigInt(t.balances?.[base58Encode(f[1][0])] ?? 0)]])) };
      if (entry === GET_ALLOWANCES && t.namelessAllowances) return { result: '' }; // empty, and not said whose list it is
      if (entry === GET_ALLOWANCES && !t.noAllowances) {
        const given = t.allowances?.[base58Encode(f[1][0])] ?? [];
        return { result: b64(encodeMessage([[1, f[1][0]], ...await Promise.all(given.map(async ([who, v]) => [2, encodeMessage([[1, await addressBytes(who)], [2, v]])]))])) };
      }
      throw new Error('unknown entry point');
    }
    if (state.periphery && id === state.periphery.address && entry === QUOTE.getPair) {
      const name = (n) => ({ koin: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', vhp: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq' }[n] ?? n);
      const key = [name(new TextDecoder().decode(f[1][0])), name(new TextDecoder().decode(f[2][0]))].sort().join('|');
      const pair = state.periphery.pairs?.[key];
      return { result: pair ? b64(encodeMessage([[1, await addressBytes(pair)]])) : '' };
    }
    return lp(method, params);
  };
}

export function fakeFetch(state) {
  const answer = makeAnswer(state);
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    let body;
    try {
      body = { jsonrpc: '2.0', id: 1, result: await answer(method, params) };
    } catch (e) {
      body = { jsonrpc: '2.0', id: 1, error: { message: e.message } };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
  };
}
