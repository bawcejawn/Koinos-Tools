import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, utils } from 'koilib';
import { AFP_POOL_ABI } from '../src/abi.js';
import { checkAll, checkFeed, MAINNET_CHAIN_ID } from '../src/check-mainnet.js';
import { KNOWN_FEEDS } from '../src/sources.js';
import { accumulate } from '../src/twap.js';

const serializer = new Serializer(AFP_POOL_ABI.koilib_types);
const noSleep = async () => {};

// A fake mainnet node answering get_pool and get_oracle like an A Few Pools pool. `times` gives
// time_s for each get_oracle read in turn (the reserves stay 1 : 4).
function fakeNode({ chainId = MAINNET_CHAIN_ID, times = [1000, 1010], failWith } = {}) {
  let reads = 0;
  return {
    getChainId: async () => chainId,
    async readContract(op) {
      if (failWith) throw new Error(failWith);
      // The contract id says which feed is asked; every known feed shares one contract, so the
      // pair comes from the args. Any pair is answered as the asked one, in pool order.
      if (op.entry_point === 0x5c137711) {
        const args = await serializer.deserialize(op.args, 'pool.pair_arguments').catch(() => null);
        const feed = KNOWN_FEEDS.find((f) => args && [f.base.address, f.quote.address].includes(args.token_a) && [f.base.address, f.quote.address].includes(args.token_b)) ?? KNOWN_FEEDS[0];
        const pool = { exists: true, token_a: feed.base.address, token_b: feed.quote.address, reserve_a: '100', reserve_b: '400' };
        return { result: utils.encodeBase64url(await serializer.serialize(pool, 'pool.pool_object')) };
      }
      const t = times[Math.min(reads++, times.length - 1)];
      const start = { price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: String(times[0]), reserve_a: '100', reserve_b: '400' };
      const { reserve_a, reserve_b, ...o } = t === 0 ? { ...start, time_s: '0' } : t < times[0] ? { ...start, time_s: String(t) } : accumulate(start, t);
      return { result: utils.encodeBase64url(await serializer.serialize(o, 'pool.oracle_object')) };
    },
  };
}

test('checkAll passes when every pool answers and its totals move forward', async () => {
  // Each feed reads get_oracle twice; one shared fake counts reads across feeds, so give rising times.
  const r = await checkAll(fakeNode({ times: Array.from({ length: 20 }, (_, i) => 1000 + i * 10) }), KNOWN_FEEDS, { sleep: noSleep });
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.equal(r.lines.length, KNOWN_FEEDS.length);
  for (const line of r.lines) assert.match(line, /^ok {3}.+: now [\d.]+ v?\w+, average /);
});

test('checkFeed shows the price now and the average, oriented to the base token', async () => {
  const feed = KNOWN_FEEDS[0];
  const r = await checkFeed(fakeNode(), feed, { sleep: noSleep });
  assert.equal(r.ok, true, r.line);
  assert.equal(r.line, `ok   ${feed.label}: now 4.00000 ${feed.quote.symbol}, average 4.00000 ${feed.quote.symbol}`);
});

test('checkFeed fails a pool whose running totals have not started', async () => {
  const r = await checkFeed(fakeNode({ times: [0] }), KNOWN_FEEDS[0], { sleep: noSleep });
  assert.equal(r.ok, false);
  assert.match(r.line, /^FAIL .*not started/);
});

test('checkFeed fails when the clock goes back', async () => {
  const r = await checkFeed(fakeNode({ times: [1000, 900] }), KNOWN_FEEDS[0], { sleep: noSleep });
  assert.equal(r.ok, false);
  assert.match(r.line, /clock went back/);
});

test('checkFeed reports a node error as FAIL with the pool name', async () => {
  const r = await checkFeed(fakeNode({ failWith: 'node down' }), KNOWN_FEEDS[0], { sleep: noSleep });
  assert.equal(r.ok, false);
  assert.match(r.line, /^FAIL KOIN priced in vUSDT.*node down/);
});

test('checkAll refuses a node that is not mainnet, and fails when any feed fails', async () => {
  await assert.rejects(checkAll(fakeNode({ chainId: 'other' }), KNOWN_FEEDS, { sleep: noSleep }), /not Koinos mainnet/);
  const r = await checkAll(fakeNode({ failWith: 'boom' }), KNOWN_FEEDS, { sleep: noSleep });
  assert.equal(r.ok, false);
});
