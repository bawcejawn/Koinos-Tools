import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AmmError, amountIn, amountOut, bestRoute, bookQuote, buildQuote, cpmmQuote, decodeMarkets, decodeOrderbook,
  demoVenues, DEMO_TOKENS, ENTRY, findPaths, koindxAmountOut, loadVenues, MAINNET, minimumOut, readAfpPool, readBook,
  readKoindxPair, readMarkets, rpc, U64_MAX, validateQuote, headHeight, balanceOf,
} from '../src/index.js';
import {
  addressField, base58Decode, bytesField, base58Encode, decodeFields, encode, fieldMap, fromBase64Url, isAddress, stringField, toBase64Url, uintField, varint,
} from '../src/proto.js';

import { FIX, KOIN, VHP, VUSDT, VUSDC, VETH, fixtureNode } from './fixtures/fixture-node.js';
const u64Of = (b64) => (b64 === null ? 0n : fieldMap(fromBase64Url(b64)).uint(1));

// ---------- proto ----------

test('proto: base58, base64url and varints round-trip', () => {
  for (const a of [KOIN, VHP, VUSDT, MAINNET.koindx.periphery]) {
    assert.equal(base58Decode(a).length, 25);
    assert.equal(base58Encode(base58Decode(a)), a);
    assert.ok(isAddress(a));
  }
  for (const bad of ['', 'koin', '0GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', `${KOIN}1`, 'l9GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', null, 42]) assert.equal(isAddress(bad), false, String(bad));
  for (const n of [0n, 1n, 127n, 128n, 300n, U64_MAX]) {
    const [[, v]] = decodeFields(Uint8Array.from(uintField(1, n)));
    assert.equal(v, n);
  }
  assert.throws(() => varint(-1n), RangeError);
  assert.throws(() => varint(U64_MAX + 1n), RangeError);
  const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  assert.deepEqual(fromBase64Url(undefined), new Uint8Array(0));
  assert.throws(() => fromBase64Url('ab$c'), /bad base64/);
  assert.throws(() => addressField(1, 'not-an-address'), /not a Koinos address/);
});

test('proto: cut-off or odd answers are refused, not half-read', () => {
  assert.throws(() => decodeFields(Uint8Array.from([0x0a, 0x05, 0x01])), /cut off/);
  assert.throws(() => decodeFields(Uint8Array.from([0x08])), /cut off/);
  assert.throws(() => decodeFields(Uint8Array.from([0x0b])), /wire type 3/);
  assert.throws(() => decodeFields(Uint8Array.from([0x00, 0x01])), /field 0/);
  assert.throws(() => decodeFields(Uint8Array.from([0x08, ...Array(11).fill(0xff), 0x01])), /too long/);
  assert.throws(() => fieldMap(Uint8Array.from(stringField(1, 'x'))).uint(1), /not a number/);
  assert.throws(() => fieldMap(Uint8Array.from(uintField(1, 5n))).address(1), /not bytes/);
  assert.throws(() => fieldMap(Uint8Array.from(stringField(1, 'short'))).address(1), /not an address/);
  // fixed-width fields are skipped safely
  const f = decodeFields(Uint8Array.from([0x09, 1, 2, 3, 4, 5, 6, 7, 8, 0x10, 0x07]));
  assert.deepEqual(f, [[2, 7n]]);
});

// ---------- amm: matches KoinDX's own math on mainnet ----------

test('uniswap-v2 math matches KoinDX get_amount_out and get_amount_in on mainnet, refusals included', () => {
  let checked = 0;
  for (const v of FIX.koindx.math) {
    const x = BigInt(v.x);
    const rA = BigInt(v.rA);
    const rB = BigInt(v.rB);
    if (typeof v.getAmountOut === 'string' && v.getAmountOut.startsWith('ERR')) {
      assert.throws(() => amountOut('uniswap-v2', x, rA, rB, 25), (e) => e instanceof AmmError && e.code === 'overflow', v.x);
    } else if (v.getAmountOut !== undefined) {
      assert.equal(amountOut('uniswap-v2', x, rA, rB, 25), u64Of(v.getAmountOut), `out ${v.x}`);
      checked++;
    }
    if (v.getAmountIn === undefined) continue;
    if (v.getAmountIn.startsWith('ERR')) {
      assert.throws(() => amountIn('uniswap-v2', x, rA, rB, 25), AmmError, `in ${v.x}`);
    } else {
      assert.equal(amountIn('uniswap-v2', x, rA, rB, 25), u64Of(v.getAmountIn), `in ${v.x}`);
      checked++;
    }
  }
  assert.ok(checked >= 8);
});

test('amm: refuses bad input instead of guessing', () => {
  assert.throws(() => amountOut('uniswap-v2', 0n, 10n, 10n, 25), /more than 0/);
  assert.throws(() => amountOut('uniswap-v2', 5n, 0n, 10n, 25), /no liquidity/);
  assert.throws(() => amountOut('uniswap-v2', 5, 10n, 10n, 25), TypeError);
  assert.throws(() => amountOut('uniswap-v2', -5n, 10n, 10n, 25), /64-bit/);
  assert.throws(() => amountOut('uniswap-v2', U64_MAX + 1n, 10n, 10n, 25), /64-bit/);
  assert.throws(() => amountOut('nope', 5n, 10n, 10n, 25), /unknown pool model/);
  assert.throws(() => amountOut('uniswap-v2', 5n, 10n, 10n, 10000), /fee/);
  assert.throws(() => amountOut('uniswap-v2', 5n, 10n, 10n, -1), /fee/);
  assert.throws(() => amountIn('fee-first', 10n, 100n, 10n, 30), /does not hold/);
  assert.throws(() => amountOut('fee-first', U64_MAX, U64_MAX, 10n, 30), /too large/);
});

test('fee-first math: fee rounded up, then the constant-product formula', () => {
  // 1000 in at 30 bps: fee ceil(3) = 3, x = 997, out = floor(997 * 5000 / (10000 + 997)) = 453
  assert.equal(amountOut('fee-first', 1000n, 10000n, 5000n, 30), 453n);
  // 1 in at 30 bps: the fee takes it all
  assert.equal(amountOut('fee-first', 1n, 10000n, 5000n, 30), 0n);
  assert.throws(() => cpmmQuote({ kind: 'cpmm', model: 'fee-first', feeBps: 30, tokenA: KOIN, tokenB: VUSDT, reserveA: 10000n, reserveB: 5000n }, KOIN, 1n), /too small/);
});

// A small seeded random generator, so failures repeat.
function rng(seed) {
  let s = BigInt(seed);
  return (max) => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & U64_MAX;
    return (s >> 11n) % max;
  };
}

test('amountIn is the least amount that pays at least the amount wanted (both models, 2000 random cases)', () => {
  const r = rng(7);
  for (let i = 0; i < 2000; i++) {
    const model = i % 2 ? 'uniswap-v2' : 'fee-first';
    const fee = Number(r(300n)) + 1;
    const rIn = r(10n ** 15n) + 1000n;
    const rOut = r(10n ** 15n) + 1000n;
    const want = r(rOut - 1n) + 1n;
    let need;
    try {
      need = amountIn(model, want, rIn, rOut, fee);
    } catch (e) {
      assert.ok(e instanceof AmmError, e.message);
      continue;
    }
    assert.ok(amountOut(model, need, rIn, rOut, fee) >= want, `${model} ${need} pays ${want}`);
    if (model === 'fee-first' && need > 1n) assert.ok(amountOut(model, need - 1n, rIn, rOut, fee) < want, 'least');
    // KoinDX's formula is the textbook one: never more than 1 unit above the least amount
    if (model === 'uniswap-v2' && need > 2n) assert.ok(amountOut(model, need - 2n, rIn, rOut, fee) < want, 'within 1');
  }
});

test('amountOut never pays more than the pool holds and grows with the amount in', () => {
  const r = rng(11);
  for (let i = 0; i < 1000; i++) {
    const model = i % 2 ? 'uniswap-v2' : 'fee-first';
    const rIn = r(10n ** 14n) + 1n;
    const rOut = r(10n ** 14n) + 1n;
    const x = r(10n ** 14n) + 1n;
    const a = amountOut(model, x, rIn, rOut, 25);
    const b = amountOut(model, x + r(10n ** 12n) + 1n, rIn, rOut, 25);
    assert.ok(a < rOut && b < rOut);
    assert.ok(b >= a);
    // k never shrinks (the pool does not lose to rounding)
    assert.ok((rIn + x) * (rOut - a) >= rIn * rOut);
  }
});

// ---------- order book ----------

const book = () => ({
  kind: 'orderbook', venue: 'test-book', id: 'b', address: KOIN, marketId: 1n, base: KOIN, quote: VUSDT, priceScale: 100000000n, minBaseAmount: 0n,
  asks: [{ id: 'a2', price: 300n, remaining: 1000n }, { id: 'a1', price: 200n, remaining: 1000n }],
  bids: [{ id: 'b1', price: 100n, remaining: 500n }, { id: 'b2', price: 150n, remaining: 500n }],
});

test('order book: sells into the best bids first and buys from the cheapest asks first', () => {
  const S = 100000000n;
  const sell = bookQuote({ ...book(), priceScale: 100n }, KOIN, 700n);
  assert.deepEqual(sell.fills.map((f) => [f.id, f.base]), [['b2', 500n], ['b1', 200n]]);
  assert.equal(sell.amountOut, (500n * 150n) / 100n + (200n * 100n) / 100n);
  const buy = bookQuote({ ...book(), priceScale: 100n }, VUSDT, 2000n + 300n);
  assert.deepEqual(buy.fills.map((f) => [f.id, f.base]), [['a1', 1000n], ['a2', 100n]]);
  assert.equal(buy.amountOut, 1100n);
  assert.equal(buy.tokenOut, KOIN);
  // dust that cannot buy one more unit is fine
  const dust = bookQuote({ ...book(), priceScale: 100n }, VUSDT, 2000n + 299n + 1n);
  assert.equal(dust.amountOut, 1100n);
  // not enough orders
  assert.throws(() => bookQuote({ ...book(), priceScale: 100n }, KOIN, 1001n), /not enough buy orders/);
  assert.throws(() => bookQuote({ ...book(), priceScale: 100n }, VUSDT, 2000n + 3000n + 100n), /not enough sell orders/);
  assert.throws(() => bookQuote({ ...book(), priceScale: 100n, asks: [] }, VUSDT, 10n), /not enough sell orders/);
  assert.throws(() => bookQuote({ ...book(), priceScale: 100n, minBaseAmount: 800n }, KOIN, 700n), /smallest order/);
  assert.throws(() => bookQuote(book(), VETH, 5n), /does not trade/);
  assert.throws(() => bookQuote(book(), KOIN, 0n), /more than 0/);
  assert.throws(() => bookQuote({ ...book(), priceScale: 0n }, KOIN, 5n), /price scale/);
  assert.throws(() => bookQuote(book(), KOIN, 1n), /too small/, `1 unit at 150/${S} pays nothing`);
});

// ---------- reading mainnet answers (fixture) ----------

test('reads the real KoinDX KOIN/vUSDT pair: tokens in the pair\'s own order, reserves equal its balances', async () => {
  const call = fixtureNode();
  const v = await readKoindxPair(call, { periphery: MAINNET.koindx.periphery, tokenA: VUSDT, tokenB: KOIN, names: MAINNET.koindx.names });
  assert.equal(v.address, '1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN');
  assert.equal(v.tokenA, KOIN);
  assert.equal(v.tokenB, VUSDT);
  assert.equal(v.reserveA, u64Of(FIX.koindx.balancesOfKoinVusdtPair[KOIN]));
  assert.equal(v.reserveB, u64Of(FIX.koindx.balancesOfKoinVusdtPair[VUSDT]));
  // vUSDT/vUSDC: the pair lists vUSDC first, whatever order we ask in
  const s = await readKoindxPair(call, { periphery: MAINNET.koindx.periphery, tokenA: VUSDT, tokenB: VUSDC, names: MAINNET.koindx.names });
  assert.equal(s.tokenA, VUSDC);
  assert.equal(await readKoindxPair(call, { periphery: MAINNET.koindx.periphery, tokenA: VHP, tokenB: VUSDT, names: MAINNET.koindx.names }), null);
  assert.equal(await headHeight(call), BigInt(FIX.height));
});

test('a pair that reports other tokens than the ones asked for is refused', async () => {
  const call = fixtureNode();
  const liar = async (method, params) => {
    if (params.entry_point === ENTRY.getTokens) return { result: encode(addressField(1, KOIN), addressField(2, VETH)) };
    return call(method, params);
  };
  await assert.rejects(readKoindxPair(liar, { periphery: MAINNET.koindx.periphery, tokenA: KOIN, tokenB: VUSDT, names: MAINNET.koindx.names }), /different tokens/);
});

test('reads the real Trade Koinos markets and the KOIN/vUSDT book (one ask: 1 KOIN for 1 vUSDT)', async () => {
  const call = fixtureNode();
  const markets = await readMarkets(call, MAINNET.tradekoinos.contract);
  assert.ok(markets.length >= 30);
  const m7 = markets.find((m) => m.marketId === 7n);
  assert.equal(m7.base, KOIN);
  assert.equal(m7.quote, VUSDT);
  const b = await readBook(call, { contract: MAINNET.tradekoinos.contract, market: m7 });
  assert.equal(b.bids.length, 0);
  assert.deepEqual(b.asks.map((a) => [a.id, a.price, a.remaining]), [['22', 100000000n, 100000000n]]);
  assert.equal(b.exact, false);
  // decoding the same bytes directly
  assert.equal(decodeOrderbook(fromBase64Url(FIX.tradekoinos.getOrderbookMarket7Limit20)).asks.length, 1);
  assert.equal(decodeMarkets(fromBase64Url(FIX.tradekoinos.getMarkets)).length, markets.length);
});

test('loads every venue among the five mainnet tokens, and names what could not be read', async () => {
  const tokens = MAINNET.tokens.map((t) => t.address);
  const r = await loadVenues(fixtureNode(), MAINNET, tokens);
  assert.deepEqual(r.problems, []);
  assert.equal(r.venues.filter((v) => v.venue === 'koindx').length, 5);
  assert.deepEqual(r.venues.filter((v) => v.venue === 'tradekoinos').map((v) => v.marketId), [7n]);
  assert.equal(r.tokens[VUSDT].symbol, 'vUSDT');
  // a pair contract that does not answer is left out and named; the rest still load
  const broken = await loadVenues(fixtureNode({ fail: new Set(['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN']) }), MAINNET, tokens);
  assert.equal(broken.venues.filter((v) => v.venue === 'koindx').length, 4);
  assert.equal(broken.problems.length, 1);
  assert.match(broken.problems[0], /KoinDX KOIN\/vUSDT/);
});

test('A Few Pools pools load with their own fee, and match what its contract reports', async () => {
  const { venues, problems } = await loadVenues(fixtureNode({ afp: true }), MAINNET, MAINNET.tokens.map((t) => t.address));
  assert.deepEqual(problems, []);
  const afp = venues.filter((v) => v.venue === 'afp');
  assert.equal(afp.length, 4, 'KOIN with VHP, vETH, vUSDT and vUSDC');
  assert.equal(venues[0].venue, 'afp', 'A Few Pools is listed first');
  for (const v of afp) {
    assert.equal(v.model, 'fee-first');
    assert.ok(v.feeBps > 0 && v.feeBps < 10000 && v.ownerShareBps > 0);
    assert.ok(v.reserveA > 0n && v.reserveB > 0n);
  }
  const r = bestRoute(afp, KOIN, VUSDT, 100n * 100000000n);
  assert.ok(r.exact && r.amountOut > 0n);
  assert.equal(r.routes[0].legs[0].venue.venue, 'afp');
});

test('readAfpPool: the pair is asked for in address order, no pool is null, other tokens are refused', async () => {
  const contract = MAINNET.afp.contract;
  const node = fixtureNode({ afp: true });
  const one = await readAfpPool(node, { contract, tokenA: KOIN, tokenB: VUSDT });
  assert.deepEqual(await readAfpPool(node, { contract, tokenA: VUSDT, tokenB: KOIN }), one);
  assert.equal(new Set(node.calls.map(([, p]) => p.args)).size, 1);
  assert.equal(await readAfpPool(fixtureNode(), { contract, tokenA: KOIN, tokenB: VUSDT }), null);
  const other = async () => node('chain.read_contract', node.calls[0][1]);
  await assert.rejects(readAfpPool(other, { contract, tokenA: KOIN, tokenB: VHP }), /different tokens/);
});

test('a live-shaped quote on the 2026-12-05 mainnet pools: 100 KOIN to vUSDT', async () => {
  const { venues, tokens } = await loadVenues(fixtureNode(), MAINNET, MAINNET.tokens.map((t) => t.address));
  const r = bestRoute(venues, KOIN, VUSDT, 100n * 100000000n);
  assert.ok(r.exact, 'only exact venues by default');
  const direct = venues.find((v) => v.address === '1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN');
  const directOut = amountOut('uniswap-v2', 100n * 100000000n, direct.reserveA, direct.reserveB, 25);
  assert.ok(r.amountOut >= directOut, 'never worse than the direct pool');
  const q = buildQuote(r, { tokenIn: tokens[KOIN], tokenOut: tokens[VUSDT], network: 'mainnet', blockHeight: FIX.height, readAt: '2026-12-05T06:30:00Z' });
  assert.deepEqual(validateQuote(q), []);
  assert.equal(q.basis.blockHeight, FIX.height);
});

test('koindxAmountOut reads KoinDX\'s own answer', async () => {
  const v = FIX.koindx.math[0];
  const call = async (method, params) => {
    assert.equal(params.entry_point, ENTRY.getAmountOut);
    assert.equal(params.args, encode(uintField(1, BigInt(v.x)), uintField(2, BigInt(v.rA)), uintField(3, BigInt(v.rB))));
    return { result: v.getAmountOut };
  };
  assert.equal(await koindxAmountOut(call, MAINNET.koindx.periphery, BigInt(v.x), BigInt(v.rA), BigInt(v.rB)), 498745n);
  const zero = async () => ({});
  assert.equal(await koindxAmountOut(zero, MAINNET.koindx.periphery, 1n, 2n, 3n), 0n);
  const bal = async () => ({ result: encode(uintField(1, 42n)) });
  assert.equal(await balanceOf(bal, KOIN, VUSDT), 42n);
});

// ---------- node calls ----------

test('rpc: a slow or broken node fails over; a chain refusal does not', async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push(url);
    if (url === 'https://slow') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    if (url === 'https://http500') return { ok: false, status: 500 };
    if (url === 'https://html') return { ok: true, json: async () => ({ hello: 1 }) };
    if (url === 'https://refuses') return { ok: true, json: async () => ({ error: { message: 'unknown entry point' } }) };
    return { ok: true, json: async () => ({ result: { ok: url } }) };
  };
  const call = rpc(['https://slow', 'https://http500', 'https://html', 'https://good'], { timeoutMs: 50, fetchFn });
  assert.deepEqual(await call('chain.get_head_info', {}), { ok: 'https://good' });
  assert.deepEqual(seen, ['https://slow', 'https://http500', 'https://html', 'https://good']);
  const refuse = rpc(['https://refuses', 'https://good'], { fetchFn });
  await assert.rejects(refuse('chain.read_contract', {}), (e) => e.chain === true && /unknown entry point/.test(e.message));
  const none = rpc(['https://slow'], { timeoutMs: 20, fetchFn });
  await assert.rejects(none('chain.get_head_info', {}), /did not answer within/);
  assert.throws(() => rpc([]), /no node/);
});

test('rpc: sends read calls only, and never a transaction', async () => {
  let sent = 0;
  const call = rpc(['https://good'], { fetchFn: async () => { sent += 1; return { ok: true, json: async () => ({ result: {} }) }; } });
  await assert.rejects(call('chain.submit_transaction', {}), /not a read call/);
  await assert.rejects(call('chain.submit_block', {}), /not a read call/);
  assert.equal(sent, 0);
});

// ---------- router ----------

const [DK, DU, DE, DV] = DEMO_TOKENS.map((t) => t.address);
const E8 = 100000000n;

test('findPaths: every route up to the hop limit, no pool or token used twice', () => {
  const venues = demoVenues();
  const paths = findPaths(venues, DV, DE, 3);
  const keys = paths.map((p) => p.map((s) => s.id).join('>')).sort();
  assert.deepEqual(keys, ['demo-pool-5>demo-book-6>demo-pool-4', 'demo-pool-5>demo-pool-1>demo-pool-4', 'demo-pool-5>demo-pool-2>demo-pool-4', 'demo-pool-5>demo-pool-3']);
  for (const p of paths) {
    assert.equal(new Set(p.map((s) => s.id)).size, p.length);
    assert.equal(new Set(p.map((s) => s.tokenOut)).size, p.length);
  }
  assert.equal(findPaths(venues, DV, DE, 1).length, 0);
  assert.deepEqual(findPaths(venues, DK, DK, 3), []);
});

test('router: best single route for a small trade, a split for a big one, never worse than any single route', () => {
  const venues = demoVenues();
  const small = bestRoute(venues, DK, DU, 100n * E8);
  assert.equal(small.routes.length, 1);
  assert.ok(small.exact);
  const big = bestRoute(venues, DK, DU, 100000n * E8);
  assert.ok(big.routes.length > 1, 'a big trade is spread out');
  for (const path of findPaths(venues.filter((v) => v.kind === 'cpmm'), DK, DU, 3)) {
    const single = bestRoute(venues, DK, DU, 100000n * E8, { maxSplits: 1, candidates: 64 });
    assert.ok(big.amountOut >= single.amountOut, path.map((s) => s.id).join('>'));
  }
  assert.equal(big.routes.reduce((s, r) => s + r.amountIn, 0n), 100000n * E8);
  assert.ok(big.priceImpactBps > small.priceImpactBps);
  assert.ok(small.priceImpactBps >= 25, 'impact includes the 0.25% fee');
});

test('router: order books only with includeEstimates, and then the quote says it is an estimate', () => {
  const venues = demoVenues();
  const without = bestRoute(venues, DK, DU, 20000n * E8);
  assert.ok(without.routes.every((r) => r.legs.every((l) => l.venue.kind === 'cpmm')));
  const withBook = bestRoute(venues, DK, DU, 20000n * E8, { includeEstimates: true });
  assert.ok(withBook.routes.some((r) => r.legs.some((l) => l.venue.kind === 'orderbook')));
  assert.equal(withBook.exact, false);
  assert.ok(withBook.amountOut >= without.amountOut);
});

test('router: routes through the same pool are priced one after another, as the chain would run them', () => {
  const venues = demoVenues();
  const r = bestRoute(venues, DV, DE, 50000n * E8);
  const state = new Map(venues.map((v) => [v.id, v]));
  for (const route of r.routes) {
    let x = route.amountIn;
    for (const leg of route.legs) {
      const v = state.get(leg.venue.id);
      const q = cpmmQuote(v, leg.tokenIn, x);
      assert.equal(q.amountOut, leg.amountOut);
      state.set(v.id, leg.venue.model ? { ...v, ...(leg.tokenIn === v.tokenA ? { reserveA: v.reserveA + x, reserveB: v.reserveB - q.amountOut } : { reserveB: v.reserveB + x, reserveA: v.reserveA - q.amountOut }) } : v);
      x = q.amountOut;
    }
    assert.equal(x, route.amountOut);
  }
});

test('router: nothing to fill, bad amounts and duplicate venue ids', () => {
  const venues = demoVenues();
  assert.equal(bestRoute(venues, DK, DEMO_TOKENS[0].address.replace(/.$/, 'z'), E8), null);
  const books = venues.filter((v) => v.kind === 'orderbook');
  assert.equal(bestRoute(books, DK, DU, 10n ** 18n, { includeEstimates: true }), null, 'more than the book holds');
  const huge = bestRoute(venues, DE, DU, 10n ** 18n);
  assert.ok(huge.priceImpactBps > 9900, 'a pool always pays something, at a terrible price, and the impact says so');
  assert.throws(() => bestRoute(venues, DK, DU, 0n), /above 0/);
  assert.throws(() => bestRoute(venues, DK, DU, 5), /BigInt/);
  assert.throws(() => bestRoute([...venues, venues[0]], DK, DU, E8), /used twice/);
});

// ---------- quotes ----------

const goodQuote = () => {
  const r = bestRoute(demoVenues(), DK, DU, 100000n * E8, { includeEstimates: true });
  return buildQuote(r, { tokenIn: DEMO_TOKENS[0], tokenOut: DEMO_TOKENS[1], network: 'demo', slippageBps: 100, blockHeight: 5, readAt: '2026-12-05T06:00:00Z' });
};

test('quotes: built quotes pass the standard\'s checks; the minimum is amountOut less slippage, per route', () => {
  const q = goodQuote();
  assert.deepEqual(validateQuote(q), []);
  assert.deepEqual(validateQuote(JSON.parse(JSON.stringify(q))), [], 'survives JSON');
  for (const r of q.routes) assert.equal(BigInt(r.minAmountOut), (BigInt(r.amountOut) * 9900n) / 10000n);
  assert.equal(q.expiresAt, '2026-12-05T06:00:30.000Z');
  assert.match(validateQuote(q, { now: '2026-12-05T06:01:00Z' }).join(), /expired/);
  assert.deepEqual(validateQuote(q, { now: '2026-12-05T06:00:10Z' }), []);
  assert.equal(minimumOut(10000n, 0), 10000n);
  assert.equal(minimumOut(10001n, 50), 9950n); // 9950.995, rounded down
  assert.throws(() => minimumOut(1n, 5001), RangeError);
  assert.throws(() => minimumOut(1n, 0.5), RangeError);
});

test('quotes: every kind of broken or tampered quote is caught', () => {
  const cases = [
    [(q) => { q.standard = 'x'; }, /standard/],
    [(q) => { q.version = 2; }, /version/],
    [(q) => { q.network = '<script>'; }, /network/],
    [(q) => { q.amountIn = '1.5'; }, /amountIn must be a whole number/],
    [(q) => { q.amountOut = String(2n ** 64n); }, /amountOut must be a whole number/],
    [(q) => { q.amountOut = String(BigInt(q.amountOut) + 1n); }, /add up to amountOut/],
    [(q) => { q.minAmountOut = q.amountOut; }, /add up to minAmountOut/],
    [(q) => { q.routes[0].minAmountOut = q.routes[0].amountOut; q.minAmountOut = String(q.routes.reduce((s, r) => s + BigInt(r.minAmountOut), 0n)); }, /less slippageBps/],
    [(q) => { q.slippageBps = 9000; }, /slippageBps/],
    [(q) => { q.priceImpactBps = -1; }, /priceImpactBps/],
    [(q) => { q.tokenOut.address = q.tokenIn.address; }, /must differ/],
    [(q) => { q.tokenIn.decimals = 40; }, /decimals/],
    [(q) => { q.routes = []; }, /1 to 8 routes/],
    [(q) => { q.routes[0].legs[0].tokenIn = q.tokenOut.address; }, /token the route holds/],
    [(q) => { q.routes[0].legs[0].amountIn = '1'; }, /what the route holds/],
    [(q) => { q.routes[0].legs[0].contract = 'x'; }, /contract must be a Koinos address/],
    [(q) => { q.routes[0].legs[0].venue = 'Bad Venue'; }, /venue/],
    [(q) => { q.routes[0].legs[0].kind = 'magic'; }, /kind/],
    [(q) => { const l = q.routes.flatMap((r) => r.legs).find((x) => x.kind === 'orderbook'); l.exact = true; q.exact = true; }, /order book quotes are estimates/],
    [(q) => { q.exact = true; }, /exact must be false/],
    [(q) => { const l = q.routes.flatMap((r) => r.legs).find((x) => x.kind === 'cpmm'); l.model = 'magic'; }, /model/],
    [(q) => { const l = q.routes.flatMap((r) => r.legs).find((x) => x.kind === 'cpmm'); l.feeBps = 1.5; }, /feeBps/],
    [(q) => { q.expiresAt = 'soon'; }, /expiresAt/],
    [(q) => { q.expiresAt = '2026-12-05T07:00:00Z'; }, /at most 10 minutes/],
    [(q) => { q.basis.blockHeight = 5; }, /blockHeight/],
  ];
  for (const [change, expected] of cases) {
    const q = goodQuote();
    change(q);
    const problems = validateQuote(q);
    assert.ok(problems.some((p) => expected.test(p)), `${expected}: ${problems.join(' | ')}`);
  }
  assert.deepEqual(validateQuote(null), ['a quote must be an object']);
  assert.deepEqual(validateQuote([]), ['a quote must be an object']);
});

test('review fixes: future readAt, loose dates, zero amounts, ttl and router limits', () => {
  const q = goodQuote();
  q.basis.readAt = '2099-01-01T00:00:00Z';
  q.expiresAt = '2099-01-01T00:10:00Z';
  assert.ok(validateQuote(q, { now: '2026-12-05T06:00:00Z' }).some((p) => /in the future/.test(p)));
  const loose = goodQuote();
  loose.expiresAt = '2026';
  assert.ok(validateQuote(loose).some((p) => /expiresAt must be a date/.test(p)));
  const zero = goodQuote();
  const r0 = zero.routes[0];
  r0.legs = [{ ...r0.legs[0] }];
  r0.amountIn = '0';
  r0.legs[0].amountIn = '0';
  zero.amountIn = String(zero.routes.reduce((s, r) => s + BigInt(r.amountIn), 0n));
  const zp = validateQuote(zero);
  assert.ok(zp.some((p) => /routes\[0\]\.amountIn must be more than 0/.test(p)), zp.join('|'));
  assert.ok(zp.some((p) => /legs\[0\]\.amountIn must be more than 0/.test(p)));
  const r = bestRoute(demoVenues(), DK, DU, E8);
  assert.throws(() => buildQuote(r, { tokenIn: DEMO_TOKENS[0], tokenOut: DEMO_TOKENS[1], network: 'demo', ttlSeconds: 601 }), /ttlSeconds/);
  assert.throws(() => bestRoute(demoVenues(), DK, DU, E8, { maxHops: 5 }), /maxHops must be 1 to 4/);
  assert.throws(() => bestRoute(demoVenues(), DK, DU, E8, { maxSplits: 9 }), /maxSplits must be 1 to 8/);
  assert.throws(() => bestRoute(demoVenues(), DK, DU, E8, { maxSplits: 0 }), /maxSplits/);
});

test('review fixes: a venue with a fractional fee is skipped, not fatal', () => {
  const venues = demoVenues();
  venues[0] = { ...venues[0], feeBps: 25.5 };
  assert.throws(() => amountOut('uniswap-v2', 5n, 10n, 10n, 25.5), (e) => e instanceof AmmError && e.code === 'fee');
  const r = bestRoute(venues, DK, DU, 100n * E8);
  assert.ok(r && r.routes.every((x) => x.legs.every((l) => l.venue.id !== venues[0].id)));
});

test('review fixes: an order book bid that pays nothing is not taken', () => {
  const b = { ...book(), bids: [{ id: 'x', price: 1n, remaining: 1000n }, { id: 'y', price: 100000000n, remaining: 5n }] };
  assert.throws(() => bookQuote(b, KOIN, 200n), /not enough buy orders/);
  assert.equal(bookQuote(b, KOIN, 5n).amountOut, 5n);
});

test('review fixes: node answers with numbers above 64 bits or repeated order ids are cleaned', () => {
  assert.throws(() => decodeFields(Uint8Array.from([0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f])), /too large/);
  const order = (id, price) => bytesField(2, [...uintField(1, id), ...uintField(4, price), ...uintField(6, 10n)]);
  const decoded = decodeOrderbook(Uint8Array.from([...order(1n, 5n), ...order(1n, 7n), ...order(2n, 9n)]));
  assert.deepEqual(decoded.asks.map((o) => [o.id, o.price]), [['1', 5n], ['2', 9n]]);
});

test('quotes: a route that loops back to a token it already held is refused', () => {
  const q = goodQuote();
  const route = q.routes.find((r) => r.legs.length === 1);
  route.legs.push({ ...route.legs[0], tokenIn: route.legs[0].tokenOut, tokenOut: q.tokenIn.address });
  assert.ok(validateQuote(q).some((p) => /already held|end in tokenOut/.test(p)));
});
