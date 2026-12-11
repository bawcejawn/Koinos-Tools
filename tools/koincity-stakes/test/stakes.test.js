import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import {
  MAINNET, OLD_KOIN, checkAddress, decodeLockList, decodeStakeList, describeLock, describeStake, readKoinCity, readLocks, readStakes, tokenFlag,
} from '../src/stakes.js';
import { REAL } from './fixtures.js';
import { fakeFetch } from './fake-node.js';

const LIST = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
const A = '15qL1J9nMqs3aaNqh2CipJCkF2R8KS4MT3';
const B = '162GhJwsciDiKsgwzj2t6VoFHt3RMzGKdG';
const KOIN = { address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', name: 'Koin', symbol: 'KOIN', decimals: 8 };
const VHP = { address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq', name: 'Virtual Hash Power', symbol: 'VHP', decimals: 8 };
const FAKE = { address: '1DvxckhWxqbnbyXZPEYjbvQLqYQno7nmh5', name: 'Koin', symbol: 'K0IN', decimals: 8 };
const ODD = { address: '1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ', name: 'Odd', symbol: 'ODD', decimals: 8 };
const E8 = 100000000n;

const pool = (id, over = {}) => ({ id, title: `Pool ${id}`, creator: B, staking: VHP, rewards: KOIN, start: 1700000000000, end: 1900000000000, total: 1000n * E8, status: 'active', users: {}, ...over });

test('real mainnet answers decode', () => {
  const list = decodeStakeList(base64ToBytes(REAL.stakesPool47));
  assert.equal(list.blockTime, 1796537036360);
  const [p] = list.entries;
  assert.equal(p.id, 47);
  assert.equal(p.title, 'Stake UP/ETH earn $KOIN');
  assert.equal(p.stakingToken.symbol, 'KOINDX-LP');
  assert.equal(p.rewardsToken.address, OLD_KOIN);
  assert.equal(p.status, 'ended');
  assert.equal(p.staked, 0n);
  assert.equal(p.rewards, 69021742861n);
  assert.equal(p.claimed, 28666951548n);
  const words = describeStake(p, LIST, list.blockTime);
  assert.deepEqual(words.lines, ['Rewards waiting to claim: 690.21742861 KOIN.', 'Rewards claimed so far: 286.66951548 KOIN.', 'Rewards ended on 2026-03-31.']);
  assert.equal(words.flag.level, 'info', 'KoinCity\'s old KOIN address is said plainly, not called a copy');
  assert.match(words.flag.text, /old address/);

  const empty = decodeStakeList(base64ToBytes(REAL.stakesPool1Empty)).entries[0];
  assert.equal(empty.id, 1);
  assert.equal(empty.rewardsToken.symbol, 'KROK');
  assert.equal(empty.staked + empty.rewards + empty.claimed, 0n);

  const [lock] = decodeLockList(base64ToBytes(REAL.lock12));
  assert.equal(lock.id, 12);
  assert.equal(lock.token.symbol, 'UP');
  assert.equal(lock.receiver, A);
  assert.equal(lock.amount, 500000000000000n);
  assert.equal(lock.claimed, true);
  assert.equal(describeLock(lock).state, 'claimed');
  assert.equal(decodeFields(base64ToBytes(REAL.totalStakes))[1][0], 48n);
  assert.equal(decodeFields(base64ToBytes(REAL.locksCount))[1][0], 29n);
});

test('reward tokens are checked against the verified list', () => {
  assert.equal(tokenFlag(LIST, KOIN).level, 'ok');
  assert.equal(tokenFlag(LIST, FAKE).level, 'danger', 'a K0IN look-alike is red');
  assert.match(tokenFlag(LIST, FAKE).text, /copy of KOIN/);
  assert.equal(tokenFlag(LIST, ODD).level, 'info');
  assert.match(tokenFlag(LIST, ODD).text, /Not on the verified token list/);
  assert.match(tokenFlag(null, ODD).text, /could not be read/);
});

test('reads every pool newest first, in small pages, keeping only pools with a part', async () => {
  const pools = Array.from({ length: 21 }, (_, i) => pool(i + 1));
  pools[0].users[A] = { claimed: 5n * E8 };
  pools[9].users[A] = { staked: 3n * E8, rewards: 1n };
  pools[20].users[A] = { rewards: 2n * E8 };
  pools[20].rewards = FAKE;
  pools[15].users[B] = { staked: 9n };
  const state = { pools, maxLimit: 8 };
  const got = await readStakes('https://node.test', A, { fetchFn: fakeFetch(state) });
  assert.equal(got.total, 21);
  assert.deepEqual(got.stakes.map((p) => p.id), [21, 10, 1]);
  const calls = state.calls.filter((c) => c.params.entry_point !== 0x79410ec4);
  assert.equal(calls.length, 3, '21 pools in pages of 8 = 3 calls');
  assert.ok(state.calls.every((c) => c.method === 'chain.read_contract'));
});

test('a page too big for the node fails plainly instead of hiding pools', async () => {
  const state = { pools: Array.from({ length: 20 }, (_, i) => pool(i + 1)), maxLimit: 4 };
  await assert.rejects(readStakes('https://node.test', A, { fetchFn: fakeFetch(state) }), /compute bandwidth/);
});

test('locks: only the ones this address receives, with their state', async () => {
  const now = Date.now();
  const lock = (id, over) => ({ id, token: KOIN, owner: B, receiver: A, start: now - 1000, end: now + 86400000, amount: 7n * E8, description: `Lock ${id}`, claimed: false, ...over });
  const locks = [lock(1), lock(2, { receiver: B }), lock(3, { end: now - 1000 }), lock(4, { claimed: true })];
  for (let i = 5; i <= 14; i += 1) locks.push(lock(i));
  const state = { pools: [], locks: { [A]: locks } };
  const got = await readLocks('https://node.test', A, { fetchFn: fakeFetch(state), pageSize: 5 });
  assert.equal(got.total, 14);
  assert.deepEqual(got.locks.map((l) => l.id), [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  const states = got.locks.slice(0, 3).map((l) => describeLock(l, now).state);
  assert.deepEqual(states, ['locked', 'claimable', 'claimed']);
  assert.match(describeLock(got.locks[0], now).lines.join(' '), /Locked until .* Locked for you by 162G/);
});

test('the whole view, with a bad address refused first', async () => {
  await assert.rejects(checkAddress('hello'), /not a valid Koinos address/);
  await assert.rejects(checkAddress(''), /Paste a wallet address/);
  const pools = [pool(1, { users: { [A]: { staked: 2n * E8 } } }), pool(2, { status: 'upcoming', rewards: FAKE, users: { [A]: { staked: E8 } } })];
  const state = { pools, locks: {} };
  const v = await readKoinCity({ url: 'https://node.test', owner: ` ${A} `, tokenList: LIST, fetchFn: fakeFetch(state) });
  assert.equal(v.owner, A);
  assert.equal(v.poolsChecked, 2);
  assert.deepEqual(v.stakes.map((s) => s.words.flag.level), ['danger', 'ok']);
  assert.match(v.stakes[0].words.lines.join(' '), /Rewards start on/);
  assert.deepEqual(v.locks, []);
  assert.deepEqual(v.notes, []);
  const noList = await readKoinCity({ url: 'https://node.test', owner: A, tokenList: { broken: true }, fetchFn: fakeFetch(state) });
  assert.match(noList.notes[0], /not checked/);
});

test('other contract addresses (a test chain copy) are used when given', async () => {
  const contracts = { staking: '1DvxckhWxqbnbyXZPEYjbvQLqYQno7nmh5', locks: '143CLkKmfqa6trCbjxDMKojjeLq2q4RGD8' };
  const state = { pools: [pool(1, { users: { [A]: { staked: 1n } } })], locks: {} };
  const v = await readKoinCity({ url: 'http://127.0.0.1:8280', owner: A, contracts, tokenList: LIST, fetchFn: fakeFetch(state, contracts) });
  assert.equal(v.stakes.length, 1);
  assert.ok(state.calls.every((c) => [contracts.staking, contracts.locks].includes(c.params.contract_id)));
  assert.notEqual(MAINNET.staking, contracts.staking);
});

test('AB-145: pool titles and lock descriptions read from chain lose bidi and invisible characters', async () => {
  const { decodeStakeEntry, decodeLock } = await import('../src/stakes.js');
  const { encodeMessage } = await import('../../wallet-scanner/src/scanner.js');
  const enc = (t) => new TextEncoder().encode(t);
  const evil = 'Claim‮NIOK 0001‬ ⁧x⁩​';
  const s = decodeStakeEntry(encodeMessage([[1, encodeMessage([[1, encodeMessage([[2, enc(evil)], [3, enc(evil)]])]])], [6, 1]]));
  const l = decodeLock(encodeMessage([[1, 1], [2, encodeMessage([[1, encodeMessage([[7, enc(evil)]])]])]]));
  for (const t of [s.title, s.description, l.description]) assert.equal(t, 'Claim NIOK 0001 x');
});

test('AB-146: a node that reports a huge pool count is refused, and at most 500 pools are ever read', async () => {
  const { readStakes, ENTRY: E } = await import('../src/stakes.js');
  const { encodeMessage } = await import('../../wallet-scanner/src/scanner.js');
  const user = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  let count = 2n ** 60n;
  const calls = [];
  const fetchFn = async (_, init) => {
    const p = JSON.parse(init.body).params;
    calls.push(p.entry_point);
    const bytes = p.entry_point === E.getTotalStakes ? encodeMessage([[1, count]]) : new Uint8Array(0);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, result: { result: Buffer.from(bytes).toString('base64url') } }) };
  };
  await assert.rejects(readStakes('https://node.example', user, { fetchFn, retries: 0, sleep: async () => {} }), /strange number of pools/);
  assert.equal(calls.length, 1);
  count = 100_000n;
  calls.length = 0;
  await readStakes('https://node.example', user, { fetchFn, retries: 0, sleep: async () => {} });
  assert.ok(calls.length <= 1 + Math.ceil(500 / 8), `${calls.length} reads`);
});
