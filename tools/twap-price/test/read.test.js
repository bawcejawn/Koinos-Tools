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
