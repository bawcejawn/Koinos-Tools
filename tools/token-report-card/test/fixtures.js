// Shared pretend chains for the token report card tests (unit tests and the browser test).
// Every address is a real-format Koinos address; wallets are made from fixed bytes, never from a key.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { base58Encode } from '../../upgrade-transparency/src/upgrades.js';
import { MAINNET } from '../src/report.js';
import { afpOrder } from '../../liquidity-positions/src/positions.js';
import { transfer } from './fake-node.js';
import { LOCK_ENTRY } from '../src/locks.js';

// A pretend token lock build: a published one's bytes are not in the repo, and its set-up proof needs them.
const LOCK_WASM = Buffer.from('a pretend token lock build');
export const LOCK_SHA = createHash('sha256').update(LOCK_WASM).digest('hex');
export const VENUES = Object.freeze({ ...MAINNET, lockCodes: { [LOCK_SHA]: 'koinos-tools-token-lock/3' } });

/** A token lock for the pretend node, set up cleanly. records: [{ amount, claimed?, claimable? }]; held: all it owes. */
export function pretendLock(address, records, held = records.reduce((s, r) => s + r.amount - (r.claimed ?? 0n), 0n), setupHeight = 500) {
  const setupId = `1220${createHash('sha256').update(address).digest('hex')}`;
  return {
    records, held, setupId, setupHeight,
    setup: {
      id: `0x${setupId}`,
      operations: [
        { upload_contract: { contract_id: address, bytecode: LOCK_WASM.toString('base64url'), authorizes_call_contract: true, authorizes_transaction_application: true, authorizes_upload_contract: true } },
        { call_contract: { contract_id: address, entry_point: LOCK_ENTRY.initialize, args: '' } },
      ],
    },
  };
}

const root = new URL('../../../', import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

/** The site's real public lists, as the page reads them. */
export const siteFiles = ({ audit = false, pairs = null } = {}) => ({
  tokenList: json('site/token-list/mainnet.json'),
  sourceIndex: json('site/source-verification/records/index.json'),
  watchlist: json('site/upgrade-transparency/watchlist.json'),
  knownContracts: json('site/known-contracts/mainnet.json'),
  ...(audit ? { codeAudit: json('site/known-contracts/code-audit.json') } : {}),
  ...(pairs ? { koindxPairs: pairs } : {}),
});

/** The real KoinCity staking contract (site/known-contracts/mainnet.json, kind staking). */
export const STAKING = '1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ';
export const VETH = '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG';

/** A valid address from a fixed seed (version 0, RIPEMD-like 20 bytes from sha256, real checksum). */
export function addressFrom(seed) {
  const body = Buffer.concat([Buffer.from([0]), createHash('sha256').update(`report-card-${seed}`).digest().subarray(0, 20)]);
  const check = createHash('sha256').update(createHash('sha256').update(body).digest()).digest().subarray(0, 4);
  return base58Encode(Uint8Array.from(Buffer.concat([body, check])));
}

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
export const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
export const AFP = MAINNET.afp.contract;
export const PERIPHERY = MAINNET.koindx.periphery;
export const KOINDX_UP = addressFrom('koindx-up-pair');
// UP was the base coin of KoinCity-made tokens, so it sits in many KoinDX pairs against them.
export const CITY_TOKEN = addressFrom('city-token');
export const KOINDX_UP_CITY = addressFrom('koindx-up-city');
export const KOINDX_UP_VETH = addressFrom('koindx-up-veth');
export const KOINDX_OTHER = addressFrom('koindx-other');
/** A pairs file (koinos-koindx-pairs/1) for the pretend mainnet. */
export const pairsFile = (extra = {}) => ({
  standard: 'koinos-koindx-pairs/1',
  chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==',
  pairs: { [KOINDX_UP]: [KOIN, UP], [KOINDX_UP_CITY]: [UP, CITY_TOKEN], [KOINDX_UP_VETH]: [VETH, UP], [KOINDX_OTHER]: [KOIN, CITY_TOKEN], ...extra },
});
export const NEW_TOKEN = addressFrom('new-token');
export const FAKE_KOIN = addressFrom('fake-koin');
export const LOCKER = addressFrom('locker');
export const WALLETS = Array.from({ length: 30 }, (_, i) => addressFrom(`wallet-${i}`));
const E8 = 100000000n;
const SHA = (x) => createHash('sha256').update(x).digest('hex');

// A history in which every listed wallet received the token once.
const historyFor = (token, owners) => owners.map((o, i) => transfer(i, token, o));

/**
 * A pretend mainnet:
 *  - UP: verified on the token list, one-key upgrades, spread over 25 wallets, 10% in a token lock,
 *        pools on A Few Pools (UP/KOIN, 60,000 KOIN deep) and KoinDX (UP/KOIN, 5,000 KOIN).
 *  - NEW_TOKEN: unknown code, one wallet holds 90%, no pools.
 *  - FAKE_KOIN: symbol "KOlN" (small L), reads like KOIN.
 */
export async function mainnetState({ evil = false } = {}) {
  // A Few Pools keeps reserves in its own pair order (smaller address bytes first).
  const afpPool = async (x, rx, y, ry) => {
    const [a] = await afpOrder(x, y);
    return { tokens: [x, y], reserves: a === x ? [rx, ry] : [ry, rx], total: 1000n, shares: {} };
  };
  const upBalances = Object.fromEntries(WALLETS.slice(0, 25).map((w) => [w, 3_000_000n * E8]));
  upBalances[LOCKER] = 10_000_000n * E8;
  upBalances[AFP] = 15_000_000n * E8;
  const upHolders = [...WALLETS.slice(0, 25), LOCKER, AFP];
  return {
    locks: { [LOCKER]: pretendLock(LOCKER, [{ amount: 10_000_000n * E8 }]) },
    code: {
      [KOIN]: { sha: 'eb38ea471cf855ff4d336e51bf47df8cfc8a0a9ae49193b0d7e103b890d464d6', system: true },
      // Real fingerprints (site/upgrade-transparency/watchlist.json), so nothing looks changed.
      [UP]: { sha: 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc' },
      [NEW_TOKEN]: { sha: SHA('new-token') },
      [FAKE_KOIN]: { sha: SHA('fake-koin') },
      [LOCKER]: { sha: LOCK_SHA, sealed: true },
      [AFP]: { sha: '5ed4148ee5969bc1c0ecf4b1d7c2a99c09329a248e8798182e94ee815f7a0460' },
      [VUSDT]: { sha: SHA('vusdt') },
    },
    tokens: {
      [KOIN]: { name: 'Koin', symbol: 'KOIN', decimals: 8, supply: 100_000_000n * E8, balances: { [WALLETS[0]]: 1n }, history: null },
      [VUSDT]: { name: 'Tether', symbol: 'vUSDT', decimals: 8, supply: 1_000_000n * E8, balances: {}, history: [] },
      [UP]: { name: evil ? '<img src=x onerror=alert(1)>' : 'Up', symbol: 'UP', decimals: 8, supply: 100_000_000n * E8, balances: upBalances, history: historyFor(UP, upHolders) },
      [NEW_TOKEN]: { name: 'Moon Rocket', symbol: 'MOON', decimals: 8, supply: 1_000_000n * E8, balances: { [WALLETS[0]]: 900_000n * E8, [WALLETS[1]]: 100_000n * E8 }, history: historyFor(NEW_TOKEN, [WALLETS[0], WALLETS[1]]) },
      [FAKE_KOIN]: { name: 'Koin', symbol: 'KOlN', decimals: 8, supply: 1_000n * E8, balances: { [WALLETS[2]]: 1_000n * E8 }, history: historyFor(FAKE_KOIN, [WALLETS[2]]) },
    },
    afp: [await afpPool(UP, 15_000_000n * E8, KOIN, 60_000n * E8), await afpPool(KOIN, 6_500_000n * E8, VUSDT, 100_000n * E8)],
    koindx: {
      [KOINDX_UP]: { tokens: [KOIN, UP], reserves: [5_000n * E8, 1_000_000n * E8], total: 1n },
      [KOINDX_UP_CITY]: { tokens: [UP, CITY_TOKEN], reserves: [20_000_000n * E8, 5n * E8], total: 1n },
      [KOINDX_UP_VETH]: { tokens: [VETH, UP], reserves: [1n * E8, 4_000_000n * E8], total: 1n },
      [KOINDX_OTHER]: { tokens: [KOIN, CITY_TOKEN], reserves: [1n * E8, 1n * E8], total: 1n },
    },
    periphery: { address: PERIPHERY, pairs: { [[UP, KOIN].sort().join('|')]: KOINDX_UP } },
  };
}
