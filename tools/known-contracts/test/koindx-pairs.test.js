// Every KoinDX pair and its two tokens (site/known-contracts/koindx-pairs.json): the file on the site, its
// checks, and a refresh that reads only new pairs, with a pretend node. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addressBytes } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY } from '../../swap-quote/src/chain.js';
import { LP_SYMBOL, MAINNET_CHAIN_ID, pairsInMemory, pairsWith, refreshPairs, STANDARD, validatePairs } from '../src/koindx-pairs.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const FILE = read('site/known-contracts/koindx-pairs.json');
const INDEX = read('tools/chain-memory/data/mainnet/contract-index.json');
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const UP_KOIN = '1914pEZsFMmAUJ1BkPgRzhTSn8muxKgRYa'; // the real KoinDX UP/KOIN pair

test('the file on the site is valid, for mainnet, and names only KoinDX pairs from chain memory', () => {
  assert.deepEqual(validatePairs(FILE), []);
  assert.equal(FILE.standard, STANDARD);
  assert.equal(FILE.chainId, MAINNET_CHAIN_ID);
  const lps = new Set(pairsInMemory(INDEX));
  const listed = Object.keys(FILE.pairs);
  assert.ok(listed.every((p) => lps.has(p)), 'every pair is a KOINDX-LP contract in chain memory');
  // A few old pairs answer no get_tokens; nearly every pair is listed.
  assert.ok(listed.length >= lps.size - 20, `${listed.length} of ${lps.size}`);
  assert.deepEqual(listed, [...listed].sort(), 'sorted, so a refresh changes only what is new');
});

test('UP sits in dozens of KoinDX pairs, its KOIN pair among them', () => {
  const up = pairsWith(FILE, UP);
  assert.ok(up.length >= 50, `${up.length} pairs`);
  assert.deepEqual(up.find((p) => p.pair === UP_KOIN)?.tokens, [KOIN, UP]);
  assert.deepEqual(pairsWith(null, UP), []);
});

test('validatePairs catches damaged files', () => {
  const bad = structuredClone(FILE);
  const [first] = Object.keys(bad.pairs);
  bad.pairs[first] = [KOIN, KOIN];
  bad.pairs['<img src=x>'] = [KOIN, UP];
  bad.pairs[UP_KOIN] = [KOIN];
  const p = validatePairs(bad).join('\n');
  assert.match(p, /bad tokens/);
  assert.match(p, /bad pair address/);
  assert.deepEqual(validatePairs({ standard: 'x' }), ['wrong standard', 'no chainId', 'no pairs']);
});

test('refresh: reads get_tokens only for pairs it does not know yet; a failed pair is tried next time', async () => {
  const lp = (n) => INDEX.contracts.filter((c) => c.token?.symbol === LP_SYMBOL)[n].address;
  const index = { chainId: MAINNET_CHAIN_ID, scannedTo: 5, contracts: [
    { address: lp(0), token: { symbol: LP_SYMBOL } }, { address: lp(1), token: { symbol: LP_SYMBOL } }, { address: lp(2), token: { symbol: LP_SYMBOL } },
    { address: UP, token: { symbol: 'UP' } },
  ] };
  const previous = { standard: STANDARD, chainId: MAINNET_CHAIN_ID, pairs: { [lp(0)]: [KOIN, UP] } };
  const asked = [];
  const call = async (method, params) => {
    asked.push(params.contract_id);
    assert.equal(method, 'chain.read_contract');
    assert.equal(params.entry_point, ENTRY.getTokens);
    if (params.contract_id === lp(2)) throw new Error('node is busy');
    const bytes = encodeMessage([[1, await addressBytes(KOIN)], [2, await addressBytes(UP)]]);
    return { result: Buffer.from(bytes).toString('base64url') };
  };
  const { file, added, failed } = await refreshPairs({ index, previous, call, now: () => new Date('2026-12-10T00:00:00Z') });
  assert.deepEqual([...asked].sort(), [lp(1), lp(2)].sort());
  assert.ok(!asked.includes(lp(0)), 'a known pair is never read again');
  assert.equal(added, 1);
  assert.deepEqual(failed, [lp(2)]);
  assert.deepEqual(Object.keys(file.pairs).sort(), [lp(0), lp(1)].sort());
  assert.equal(file.updated, '2026-12-10');
  assert.deepEqual(validatePairs(file), []);
  // A previous file for another chain is not used.
  const other = await refreshPairs({ index, previous: { ...previous, chainId: 'other' }, call: async () => ({ result: Buffer.from(encodeMessage([[1, await addressBytes(KOIN)], [2, await addressBytes(UP)]])).toString('base64url') }) });
  assert.equal(other.added, 3);
});
