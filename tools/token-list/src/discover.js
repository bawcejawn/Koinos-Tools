// Finds tokens on Koinos mainnet that are NOT only the ones KoinDX lists: every token in any KoinDX
// pool (listed or not) and every token used by a KoinCity stake pool, with each token's symbol,
// name, decimals and code fingerprint read from the chain. READ ONLY: nothing is signed or sent.
//
//   npm run token-list:discover -- --out found.json
//
// The result is a report for a person to review; it never changes the list by itself. Node only
// (uses koilib for the contract calls and the code fingerprint).

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Contract, Provider } from 'koilib';
import { readCodeInfo } from '../../source-verification/src/verify.js';
import { KOINOS_ADDRESS, MAINNET_CHAIN_ID, readChainId, readTokenInfo } from './token-list.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

export const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
export const KOINDX_PAIRS = 'https://api.koindx.com/v2/pairs';
// KoinCity's staking contract (its stake pools name a staking token and a rewards token).
export const KOINCITY_STAKING = '1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ';
// KoinDX's API names KOIN and VHP by these short names.
const ALIASES = { koin: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', vhp: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq' };

// Only the two read-only KoinCity staking calls used here, with only the fields read.
const ADDRESS = { '(koinos.btype)': 'ADDRESS' };
export const KOINCITY_STAKING_ABI = {
  methods: {
    getTotalStakes: { argument: 'kc.empty', return: 'kc.uint32', entry_point: 0x79410ec4, read_only: true },
    getStakes: { argument: 'kc.get_stakes_arguments', return: 'kc.stake_info_list', entry_point: 0x889f1a80, read_only: true },
  },
  koilib_types: {
    nested: {
      kc: {
        nested: {
          empty: { fields: {} },
          uint32: { fields: { value: { type: 'uint32', id: 1 } } },
          get_stakes_arguments: { fields: { start: { type: 'uint32', id: 1 }, limit: { type: 'uint32', id: 2 }, user: { type: 'bytes', id: 3, options: ADDRESS } } },
          create_arguments: { fields: { stakingToken: { type: 'bytes', id: 4, options: ADDRESS }, rewardsToken: { type: 'bytes', id: 5, options: ADDRESS } } },
          stake_contract_info_result: { fields: { create_arguments: { type: 'create_arguments', id: 1 } } },
          stake_info_entry: { fields: { stake_contract_info_result: { type: 'stake_contract_info_result', id: 1 }, contract: { type: 'uint32', id: 6 } } },
          stake_info_list: { fields: { stake_info_entry: { rule: 'repeated', type: 'stake_info_entry', id: 2 } } },
        },
      },
    },
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Public nodes limit how fast anyone may read (HTTP 429). Go slowly, and wait longer after each
// refusal, so the scan never crowds out other users.
export async function politely(fn, { tries = 6, firstWaitMs = 1000, wait = sleep } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < tries - 1) await wait(Math.min(firstWaitMs * 2 ** i, 30_000));
    }
  }
  throw last;
}

const normalize = (id) => ALIASES[String(id ?? '').toLowerCase()] ?? String(id ?? '');

// Token addresses in KoinDX pools, with the deepest pool's value in USD as KoinDX reports it.
export async function koindxTokens({ fetchFn = globalThis.fetch, maxPages = 50 } = {}) {
  const found = new Map();
  for (let page = 1; page <= maxPages; page += 1) {
    const res = await fetchFn(`${KOINDX_PAIRS}?pageSize=100&page=${page}`);
    if (!res.ok) throw new Error(`KoinDX pairs: HTTP ${res.status}`);
    const rows = (await res.json())?.result ?? [];
    for (const pair of rows) {
      const usd = Number(pair?.reserveUSD) || 0;
      for (const side of [pair?.token0, pair?.token1]) {
        const address = normalize(side?.id);
        if (!KOINOS_ADDRESS.test(address)) continue;
        const seen = found.get(address) ?? { pools: 0, deepestUsd: 0 };
        seen.pools += 1;
        seen.deepestUsd = Math.max(seen.deepestUsd, usd);
        found.set(address, seen);
      }
    }
    if (rows.length < 100) break;
  }
  return found;
}

// Token addresses named by KoinCity stake pools (staking token and rewards token).
export async function koincityTokens(provider, { contractId = KOINCITY_STAKING } = {}) {
  const staking = new Contract({ id: contractId, abi: KOINCITY_STAKING_ABI, provider });
  const total = Number((await politely(() => staking.functions.getTotalStakes({}))).result?.value ?? 0);
  const found = new Map();
  for (let id = total; id >= 1; id -= 1) {
    let entries = [];
    try {
      entries = (await politely(() => staking.functions.getStakes({ start: id, limit: 1, user: contractId }))).result?.stake_info_entry ?? [];
    } catch {
      continue;
    }
    for (const e of entries) {
      const args = e?.stake_contract_info_result?.create_arguments ?? {};
      for (const address of [args.stakingToken, args.rewardsToken]) {
        if (!KOINOS_ADDRESS.test(String(address ?? ''))) continue;
        found.set(address, (found.get(address) ?? 0) + 1);
      }
    }
  }
  return { total, found };
}

export async function discover({ nodes = NODES, log = console.log, fetchFn = globalThis.fetch, pauseMs = 400 } = {}) {
  let url;
  for (const candidate of nodes) {
    try {
      if (isMainnetChainId(await readChainId(candidate, { fetchFn }))) { url = candidate; break; }
    } catch (e) {
      log(`${candidate}: ${e.message}`);
    }
  }
  if (!url) throw new Error('no mainnet node answered');
  const provider = new Provider([url]);
  log(`Reading from ${url}`);

  const kdx = await koindxTokens({ fetchFn });
  log(`KoinDX pools name ${kdx.size} tokens`);
  const kc = await koincityTokens(provider);
  log(`KoinCity has ${kc.total} stake pools naming ${kc.found.size} tokens`);

  const addresses = [...new Set([...kdx.keys(), ...kc.found.keys()])].sort();
  const tokens = [];
  for (const address of addresses) {
    const row = { address, foundIn: [] };
    if (kdx.has(address)) row.foundIn.push({ source: 'koindx-pools', pools: kdx.get(address).pools, deepestUsd: Math.round(kdx.get(address).deepestUsd) });
    if (kc.found.has(address)) row.foundIn.push({ source: 'koincity-stakes', stakePools: kc.found.get(address) });
    try {
      Object.assign(row, await politely(() => readTokenInfo(url, address, { fetchFn })));
    } catch (e) {
      row.error = `token info: ${e.message}`;
    }
    try {
      row.codeSha256 = (await politely(() => readCodeInfo(provider, address)))?.codeSha256 ?? null;
    } catch (e) {
      row.codeError = e.message;
    }
    log(`  ${address} ${JSON.stringify(row.symbol ?? '?')} ${row.codeSha256?.slice(0, 12) ?? '-'} ${row.foundIn.map((f) => f.source).join(',')}`);
    tokens.push(row);
    await sleep(pauseMs);
  }
  return { node: url, readAt: new Date().toISOString(), koincityStakePools: kc.total, tokens };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1] : null;
  try {
    const report = await discover();
    const json = JSON.stringify(report, null, 2) + '\n';
    if (out) writeFileSync(out, json);
    else process.stdout.write(json);
    console.error(`Found ${report.tokens.length} tokens.`);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
