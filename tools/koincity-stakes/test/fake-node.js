// A pretend node for the KoinCity stakes tests: answers getTotalStakes, getStakes, getMyTokenLocksCount
// and getMyTokenLocks the way KoinCity's mainnet contracts do (same field numbers, same order: pools
// newest first, locks by 1-based position). No network, no keys.
import { encodeMessage, argsBase64 } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, MAINNET } from '../src/stakes.js';

const s = (t) => new TextEncoder().encode(t);
const info = (t) => encodeMessage([[1, s(t.name)], [2, s(t.symbol)], [3, BigInt(t.decimals)]]);

// pool: { id, title, creator, staking: {address,name,symbol,decimals}, rewards: {...}, start, end, total,
//         left, totalStaked, status, users: { address: { staked, rewards, claimed } } }
export async function encodeStakeEntry(pool, user) {
  const create = encodeMessage([
    [1, await addressBytes(pool.creator)], [2, s(pool.title)], [3, s(pool.description ?? '')],
    [4, await addressBytes(pool.staking.address)], [5, await addressBytes(pool.rewards.address)],
    [6, BigInt(pool.start)], [7, BigInt(pool.end)], [8, BigInt(pool.total)],
  ]);
  const contract = encodeMessage([[1, create], [2, info(pool.staking)], [3, info(pool.rewards)], [4, BigInt(pool.left ?? 0)], [6, BigInt(pool.totalStaked ?? 0)], [7, s('1')]]);
  const u = pool.users?.[user] ?? {};
  const userInfo = encodeMessage([[1, BigInt(u.staked ?? 0)], [2, BigInt(u.rewards ?? 0)], [3, BigInt(u.claimed ?? 0)]]);
  return encodeMessage([[1, contract], [2, userInfo], [3, pool.status === 'upcoming'], [4, pool.status === 'active'], [5, pool.status === 'ended'], [6, BigInt(pool.id)]]);
}

// lock: { id, token: {address,name,symbol,decimals}, owner, receiver, start, end, amount, description, claimed }
export async function encodeLock(lock) {
  const item = encodeMessage([
    [1, await addressBytes(lock.token.address)], [2, await addressBytes(lock.owner)], [3, await addressBytes(lock.receiver)],
    [4, BigInt(lock.start)], [5, BigInt(lock.end)], [6, BigInt(lock.amount)], [7, s(lock.description ?? '')], [8, BigInt(lock.claimed ? 1 : 0)],
  ]);
  return encodeMessage([[1, BigInt(lock.id)], [2, encodeMessage([[1, item], [3, 1796537036360n]])], [3, info(lock.token)]]);
}

const toB64 = (bytes) => argsBase64(bytes);
const addrOf = (f, n) => base58Encode(f[n][0]);

/**
 * state = { pools: [pool] (ids 1..n), locks: { address: [lock] } (as listed for that address),
 *           blockTime, maxLimit (a getStakes limit above this fails, like mainnet's compute limit) }.
 * Returns answer(method, params) -> result, and keeps calls in state.calls.
 */
export function makeAnswer(state, contracts = MAINNET) {
  state.calls ??= [];
  return async (method, params) => {
    state.calls.push({ method, params });
    if (method === 'chain.get_chain_id') return { chain_id: state.chainId ?? 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' };
    if (method !== 'chain.read_contract') throw new Error(`unexpected method ${method}`);
    const args = decodeFields(base64ToBytes(params.args ?? ''));
    const { contract_id: id, entry_point: entry } = params;
    if (id === contracts.staking && entry === ENTRY.getTotalStakes) return { result: toB64(encodeMessage([[1, BigInt(state.pools.length)]])) };
    if (id === contracts.staking && entry === ENTRY.getStakes) {
      const start = Number(args[1][0]);
      const limit = Number(args[2][0]);
      if (limit > (state.maxLimit ?? 16)) throw new Error('compute bandwidth limit exceeded');
      const user = addrOf(args, 3);
      const entries = [];
      for (let i = start; i > Math.max(0, start - limit); i -= 1) entries.push([2, await encodeStakeEntry(state.pools[i - 1], user)]);
      return { result: toB64(encodeMessage([[1, BigInt(state.blockTime ?? Date.now())], ...entries])) };
    }
    if (id === contracts.locks && entry === ENTRY.getMyTokenLocksCount) {
      return { result: toB64(encodeMessage([[1, BigInt((state.locks?.[addrOf(args, 1)] ?? []).length)]])) };
    }
    if (id === contracts.locks && entry === ENTRY.getMyTokenLocks) {
      const list = state.locks?.[addrOf(args, 1)] ?? [];
      const start = Number(args[2][0]);
      const limit = Number(args[3][0]);
      const rows = [];
      for (const l of list.slice(start - 1, start - 1 + limit)) rows.push([1, await encodeLock(l)]);
      return rows.length ? { result: toB64(encodeMessage(rows)) } : {};
    }
    throw new Error('contract does not exist');
  };
}

/** A fetch function for the tools' rpc. */
export function fakeFetch(state, contracts) {
  const answer = makeAnswer(state, contracts);
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    let body;
    try {
      body = { jsonrpc: '2.0', id: 1, result: await answer(method, params) };
    } catch (e) {
      body = { jsonrpc: '2.0', id: 1, error: { message: e.message } };
    }
    return { ok: true, status: 200, json: async () => body };
  };
}

export { bytesToBase64url };
