// A pretend node for the liquidity positions tests: A Few Pools' pool contract, KoinDX pair contracts,
// tokens and account history, in the same layouts as mainnet (checked against real answers in
// positions.test.js). No network, no keys.
import { argsBase64, encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, MAINNET, afpOrder } from '../src/positions.js';

const TOKEN = { name: 0x82a3537f, symbol: 0xb76a7ca1, decimals: 0xee80fd2f };
const s = (t) => new TextEncoder().encode(t);
const b64 = (bytes) => argsBase64(bytes);
const addrAt = (f, n) => base58Encode(f[n][0]);

// ---- event data, as the contracts write it ----
export const afpLiquidity = async ({ account, tokenA, tokenB, amountA, amountB, shares, added }) => b64(encodeMessage([
  [1, await addressBytes(account)], [2, await addressBytes(tokenA)], [3, await addressBytes(tokenB)],
  [4, BigInt(amountA)], [5, BigInt(amountB)], [6, BigInt(shares)], [7, added === true],
]));
export const koindxMint = async (to, amount0, amount1) => b64(encodeMessage([[1, await addressBytes(to)], [2, BigInt(amount0)], [3, BigInt(amount1)]]));
export const koindxBurn = async (from, to, amount0, amount1) => b64(encodeMessage([[1, await addressBytes(from)], [2, await addressBytes(to)], [3, BigInt(amount0)], [4, BigInt(amount1)]]));
export const lpMint = async (to, value) => b64(encodeMessage([[1, await addressBytes(to)], [2, BigInt(value)]]));
export const lpTransfer = async (from, to, value) => b64(encodeMessage([[1, await addressBytes(from)], [2, await addressBytes(to)], [3, BigInt(value)]]));

/** A history entry (a transaction with these events). */
export const tx = (seq, events, { reverted = false } = {}) => ({
  seq_num: String(seq),
  trx: { transaction: { id: `0x1220${String(seq).padStart(64, '0')}`, header: {}, operations: [] }, receipt: { reverted, events } },
});

/**
 * state = {
 *   chainId, afpContract,
 *   afp: [{ tokens: [a, b] (any order), reserves: [ra, rb] (pool order), total, shares: { owner: n } }],
 *   koindx: { pair: { tokens: [t0, t1], reserves: [r0, r1], total, balances: { owner: n } } },
 *   tokens: { address: { name, symbol, decimals } },
 *   history: { owner: [entry] (newest first, seq numbers going down) } | null (node keeps no history),
 * }
 */
export function makeAnswer(state) {
  state.calls ??= [];
  const afpContract = state.afpContract ?? MAINNET.afp.contract;
  return async (method, params) => {
    state.calls.push({ method, params });
    if (method === 'chain.get_chain_id') return { chain_id: state.chainId ?? 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' };
    if (method === 'account_history.get_account_history') {
      if (!state.history) throw new Error('unknown method');
      const list = state.history[params.address] ?? [];
      const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
      return { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
    }
    if (method !== 'chain.read_contract') throw new Error(`unexpected method ${method}`);
    const f = decodeFields(base64ToBytes(params.args ?? ''));
    const { contract_id: id, entry_point: entry } = params;
    if (id === afpContract) {
      const [a, b] = [addrAt(f, 1), addrAt(f, 2)];
      const [x, y] = await afpOrder(a, b);
      if (x !== a) throw new Error('pair given in the wrong order');
      const pool = (state.afp ?? []).find((p) => [...p.tokens].sort().join() === [a, b].sort().join());
      if (entry === ENTRY.getShares) return { result: b64(encodeMessage([[1, BigInt(pool?.shares?.[addrAt(f, 3)] ?? 0)]])) };
      if (entry === ENTRY.getPool) {
        if (!pool) return { result: b64(encodeMessage([[1, false]])) };
        return { result: b64(encodeMessage([[1, true], [2, await addressBytes(x)], [3, await addressBytes(y)], [4, BigInt(pool.reserves[0])], [5, BigInt(pool.reserves[1])], [6, 30n], [7, 1000n], [8, BigInt(pool.total)]])) };
      }
    }
    const pair = state.koindx?.[id];
    if (pair) {
      if (entry === ENTRY.balanceOf) return { result: b64(encodeMessage([[1, BigInt(pair.balances?.[addrAt(f, 1)] ?? 0)]])) };
      if (entry === ENTRY.totalSupply) return { result: b64(encodeMessage([[1, BigInt(pair.total)]])) };
      if (entry === ENTRY.getTokens) return { result: b64(encodeMessage([[1, await addressBytes(pair.tokens[0])], [2, await addressBytes(pair.tokens[1])]])) };
      if (entry === ENTRY.getReserves) return { result: b64(encodeMessage([[1, s('0')], [2, BigInt(pair.reserves[0])], [3, BigInt(pair.reserves[1])]])) };
    }
    const token = state.tokens?.[id];
    if (token) {
      if (entry === TOKEN.name) return { result: b64(encodeMessage([[1, s(token.name)]])) };
      if (entry === TOKEN.symbol) return { result: b64(encodeMessage([[1, s(token.symbol)]])) };
      if (entry === TOKEN.decimals) return { result: b64(encodeMessage([[1, BigInt(token.decimals)]])) };
    }
    throw new Error('contract does not exist');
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
