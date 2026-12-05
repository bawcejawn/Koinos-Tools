import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Serializer, Signer, utils } from 'koilib';
import { PRICE_FEED_ABI } from '../src/abi.js';
import { assertAddress, measureTwap, readObservation } from '../src/read.js';
import { PriceFeedError, Q64, accumulate } from '../src/twap.js';

const address = () => new Signer({ privateKey: randomBytes(32) }).getAddress();
const FEED = address(), A = address(), B = address(), C = address();
const serializer = new Serializer(PRICE_FEED_ABI.koilib_types);
const code = (c) => (e) => e instanceof PriceFeedError && e.code === c;

// A node that answers get_price_observation from `state(args)`, encoded the way a contract would.
function fakeProvider(state) {
  const calls = [];
  return {
    calls,
    async readContract(op) {
      calls.push(op);
      assert.equal(op.contract_id, FEED);
      assert.equal(op.entry_point, 0xe7f0c49f);
      const args = await serializer.deserialize(op.args, 'feed.pair_arguments');
      const answer = state(args);
      if (answer === undefined) return {};
      const bytes = await serializer.serialize(answer, 'feed.price_observation');
      return { result: utils.encodeBase64url(bytes) };
    },
  };
}

const base = { price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '1000', token_a: A, token_b: B, reserve_a: '100', reserve_b: '200' };

test('reads an observation, in either token order, with zeros filled in', async () => {
  const p = fakeProvider(() => ({ ...base }));
  const o = await readObservation(p, FEED, B, A);
  assert.equal(o.token_a, A);
  assert.equal(o.price_a_hi, '0'); // protobuf leaves zeros out; the reader puts them back
  assert.equal(o.reserve_b, '200');
  const sent = await serializer.deserialize(p.calls[0].args, 'feed.pair_arguments');
  assert.deepEqual(sent, { token_a: B, token_b: A });
});

test('refuses bad addresses before calling the node', async () => {
  const p = fakeProvider(() => base);
  for (const bad of ['', 'abc', '0OIl' + 'x'.repeat(30), '<script>', null]) {
    await assert.rejects(readObservation(p, bad, A, B), code('bad-address'));
    await assert.rejects(readObservation(p, FEED, bad, B), code('bad-address'));
  }
  assert.equal(p.calls.length, 0);
  assert.equal(assertAddress(` ${A} `), A);
});

test('refuses the same token twice, in the question or the answer', async () => {
  const p = fakeProvider(() => base);
  await assert.rejects(readObservation(p, FEED, A, A), code('same-token'));
  assert.equal(p.calls.length, 0);
  await assert.rejects(readObservation(fakeProvider(() => ({ ...base, token_b: A })), FEED, A, B), code('different-pair'));
});

test('measureTwap gives up when the chain stops, and when its clock goes back', async () => {
  let clock = 0;
  await assert.rejects(
    measureTwap(fakeProvider(() => base), FEED, A, B, { windowS: 60, maxPollMs: 0, now: () => (clock += 1000) }),
    code('timeout'),
  );
  let t = 1000;
  const back = fakeProvider(() => ({ ...base, time_s: String(t) }));
  await assert.rejects(measureTwap(back, FEED, A, B, { windowS: 60, maxPollMs: 0, onWait: () => { t = 990; } }), code('clock-back'));
});

test('refuses an answer for another pair, or no answer', async () => {
  await assert.rejects(readObservation(fakeProvider(() => ({ ...base, token_b: C })), FEED, A, B), code('different-pair'));
  await assert.rejects(readObservation(fakeProvider(() => undefined), FEED, A, B), code('no-answer'));
});

test('measureTwap waits for the window by block time, then averages', async () => {
  let now = 1000;
  const p = fakeProvider(() => accumulate(base, now));
  const waits = [];
  const r = await measureTwap(p, FEED, A, B, { windowS: 60, maxPollMs: 0, onWait: (left) => { waits.push(left); now += 20; } });
  assert.equal(r.seconds, 60);
  assert.equal(r.a, 2n * Q64);
  assert.equal(r.b, Q64 / 2n);
  assert.deepEqual(waits, [60, 40, 20]);
});

test('measureTwap stops when asked, and refuses a feed that has not started', async () => {
  const controller = new AbortController();
  const p = fakeProvider(() => base);
  await assert.rejects(
    measureTwap(p, FEED, A, B, { windowS: 60, maxPollMs: 0, signal: controller.signal, onWait: () => controller.abort() }),
    code('stopped'),
  );
  await assert.rejects(measureTwap(fakeProvider(() => ({ ...base, time_s: '0' })), FEED, A, B), code('not-started'));
});

// ---- A Few Pools pools (get_oracle + get_pool) ----
import { AFP_POOL_ABI } from '../src/abi.js';
import { priceOf, readAfpObservation, readerFor } from '../src/read.js';

const afpSerializer = new Serializer(AFP_POOL_ABI.koilib_types);
function fakeAfp({ pool, oracle }) {
  const calls = [];
  return {
    calls,
    async readContract(op) {
      calls.push(op.entry_point);
      const name = op.entry_point === 0x5c137711 ? 'pool_object' : op.entry_point === 0x36c62fcd ? 'oracle_object' : null;
      assert.ok(name, `unexpected entry point ${op.entry_point}`);
      if (name === 'oracle_object' && !pool?.exists) throw new Error('pool does not exist'); // like the real contract
      const value = name === 'pool_object' ? pool : oracle;
      if (!value) return {};
      return { result: utils.encodeBase64url(await afpSerializer.serialize(value, `pool.${name}`)) };
    },
  };
}
const pool = { exists: true, token_a: B, token_b: A, reserve_a: '400', reserve_b: '100' };

test('A Few Pools: totals from get_oracle, token order and reserves from get_pool', async () => {
  const p = fakeAfp({ pool, oracle: { price_a_hi: '1', price_a_lo: '2', price_b_hi: '3', price_b_lo: '4', time_s: '1000' } });
  const o = await readAfpObservation(p, FEED, A, B);
  assert.deepEqual(o, { price_a_hi: '1', price_a_lo: '2', price_b_hi: '3', price_b_lo: '4', time_s: '1000', token_a: B, token_b: A, reserve_a: '400', reserve_b: '100' });
  assert.deepEqual(p.calls, [0x5c137711, 0x36c62fcd]); // get_pool first
});

test('A Few Pools: no pool, another pair, same token twice are refused', async () => {
  await assert.rejects(readAfpObservation(fakeAfp({ pool: { exists: false }, oracle: {} }), FEED, A, B), code('no-pool'));
  await assert.rejects(readAfpObservation(fakeAfp({ pool: { ...pool, token_a: C }, oracle: { time_s: '1' } }), FEED, A, B), code('different-pair'));
  await assert.rejects(readAfpObservation(fakeAfp({ pool, oracle: {} }), FEED, A, A), code('same-token'));
  await assert.rejects(readAfpObservation(fakeAfp({ pool, oracle: {} }), 'x', A, B), code('bad-address'));
});

test('measureTwap reads A Few Pools pools with kind "a-few-pools", and priceOf turns it the asked way', async () => {
  let now = 1000;
  const start = { price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '1000', reserve_a: '400', reserve_b: '100' };
  const p = {
    async readContract(op) {
      if (op.entry_point === 0x5c137711) return { result: utils.encodeBase64url(await afpSerializer.serialize(pool, 'pool.pool_object')) };
      const { reserve_a, reserve_b, ...o } = accumulate(start, now);
      return { result: utils.encodeBase64url(await afpSerializer.serialize(o, 'pool.oracle_object')) };
    },
  };
  const r = await measureTwap(p, FEED, A, B, { windowS: 60, maxPollMs: 0, kind: 'a-few-pools', onWait: () => { now += 30; } });
  assert.equal(r.a, Q64 / 4n); // B (pool token_a) in A: 100 / 400
  assert.equal(r.b, 4n * Q64);
  const asked = priceOf(r, A); // A priced in B
  assert.equal(asked.average, 4n * Q64);
  assert.equal(asked.spot, 4n * Q64);
  assert.equal(asked.baseReserve, 100n);
  assert.equal(asked.quoteReserve, 400n);
  assert.equal(priceOf(r, B).average, Q64 / 4n);
  assert.throws(() => priceOf(r, C), code('different-pair'));
  assert.throws(() => readerFor('other'), code('bad-kind'));
  assert.equal(readerFor(), readObservation);
});
