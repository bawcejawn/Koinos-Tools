// A pretend Koinos node that answers from the mainnet fixture, the way api.koinos.io answered on
// 2026-12-05. Used by the unit tests and by the page test in a real browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ENTRY, MAINNET } from '../../src/index.js';
import { REAL } from '../../../pool-depth/test/fixtures.js';
import { encode, stringField, uintField } from '../../src/proto.js';

export const FIX = JSON.parse(readFileSync(new URL('./mainnet-2026-12-05.json', import.meta.url), 'utf8'));
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
export const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
export const VUSDC = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';
export const VETH = '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG';

// A pretend node that answers from the mainnet fixture, the way api.koinos.io answered.
// afp: also answer with A Few Pools' real pools (captured 2026-12-06); without it that contract has no pools.
export function fixtureNode({ fail = new Set(), afp = false } = {}) {
  const answers = new Map();
  const key = (contract, ep, args) => `${contract}|${ep}|${args}`;
  const p = MAINNET.koindx.periphery;
  for (const pair of FIX.koindx.pairs) {
    answers.set(key(p, ENTRY.getPair, encode(stringField(1, pair.a), stringField(2, pair.b))), pair.getPair);
    answers.set(key(p, ENTRY.getPair, encode(stringField(1, pair.b), stringField(2, pair.a))), pair.getPair);
    if (pair.pair) {
      answers.set(key(pair.pair, ENTRY.getTokens, ''), pair.getTokens);
      answers.set(key(pair.pair, ENTRY.getReserves, ''), pair.getReserves);
    }
  }
  for (const v of FIX.koindx.math) {
    if (v.getAmountOut && !v.getAmountOut.startsWith('ERR')) answers.set(key(p, ENTRY.getAmountOut, encode(uintField(1, BigInt(v.x)), uintField(2, BigInt(v.rA)), uintField(3, BigInt(v.rB)))), v.getAmountOut);
  }
  if (afp) for (const [contract, ep, args, result] of REAL) if (contract === MAINNET.afp.contract) answers.set(key(contract, ep, args), result);
  const tk = FIX.tradekoinos;
  answers.set(key(tk.contract, ENTRY.getMarkets, ''), tk.getMarkets);
  answers.set(key(tk.contract, ENTRY.getOrderbook, encode(uintField(1, 7n), uintField(2, 50n))), tk.getOrderbookMarket7Limit20);
  const symbols = { [KOIN]: 'KOIN', [VHP]: 'VHP', [VUSDT]: 'vUSDT', [VUSDC]: 'vUSDC', [VETH]: 'vETH' };
  for (const [t, s] of Object.entries(symbols)) {
    answers.set(key(t, ENTRY.decimals, ''), encode(uintField(1, 8n)));
    answers.set(key(t, ENTRY.symbol, ''), encode(stringField(1, s)));
  }
  const calls = [];
  const call = async (method, params) => {
    calls.push([method, params]);
    if (method === 'chain.get_head_info') return { head_topology: { height: FIX.height } };
    assert.equal(method, 'chain.read_contract');
    if (fail.has(params.contract_id)) throw new Error('node down');
    const k = key(params.contract_id, params.entry_point, params.args);
    if (!answers.has(k)) {
      // Unknown pairs and empty order books answer with an empty result, like the real node.
      if (params.entry_point === ENTRY.getPool || params.entry_point === ENTRY.getPair || params.entry_point === ENTRY.getOrderbook) return {};
      throw new Error(`fixture has no answer for ${k}`);
    }
    const r = answers.get(k);
    return r === null ? {} : { result: r };
  };
  call.calls = calls;
  return call;
}

