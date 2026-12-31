// Portfolio: real mainnet KoinDX pools (the swap and quote tool's fixture, read only on 2026-12-05),
// a pretend node for balances and history. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixtureNode, VETH, VUSDC, VUSDT } from '../../swap-quote/test/fixtures/fixture-node.js';
import { addr, fakeNode } from '../../wallet-scanner/test/fake-node.js';
import { mainnetNode } from './helpers.js';
import { REAL as AFP_REAL } from '../../koin-usd-price/test/fixtures.js';
import { bytesToBase64url, base58Decode } from '../../upgrade-transparency/src/upgrades.js';
import { buildKnowledge, encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';
import {
  KOIN, LIMITS, MAINNET, MAINNET_CHAIN_ID, THIN_KOIN, VHP, checkInput, findTokens, formatKoin, formatKoinShort, portfolioSays, formatUsdShort, withCommas, formatUsd, formatUsdPrice,
  readHoldings, readPortfolio, readPrices, revalue, valueHoldings,
} from '../src/portfolio.js';

const root = new URL('../../../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const tokenList = json('site/token-list/mainnet.json');
const E8 = 100000000n;

const ME = addr('me');
const TWO = addr('two');
const ODD = addr('odd-token');

test('mainnet facts come from the swap and quote tool, and the dollar tokens are the bridged ones', () => {
  assert.deepEqual(MAINNET.dollarTokens, [VUSDT, VUSDC]);
  assert.ok(MAINNET.baseTokens.includes(KOIN) && MAINNET.baseTokens.includes(VHP) && MAINNET.baseTokens.includes(VETH));
  for (const t of MAINNET.dollarTokens) assert.match(tokenList.tokens.find((x) => x.address === t).note, /to stand for USD[TC] on Ethereum/);
});

test('prices: real KoinDX pools; KOIN in dollars from the two dollar pools, by the money in them', async () => {
  const p = await readPrices(fixtureNode(), [KOIN, VHP, VETH]);
  assert.deepEqual(p.problems, []);
  assert.deepEqual(Object.keys(p.pools).sort(), [VHP, VETH, VUSDT, VUSDC].sort());
  assert.ok(p.koinUsd.price > 0.0153 && p.koinUsd.price < 0.0155, String(p.koinUsd.price));
  assert.equal(p.koinUsd.thin, true, 'under $500 in the dollar pools on 2026-12-05');
  assert.deepEqual(p.koinUsd.sources.map((s) => [s.label, s.used]), [['KoinDX KOIN/vUSDT', false], ['KoinDX KOIN/vUSDC', true]]);
});

test('prices: a pool that cannot be read is named, the others still count', async () => {
  const pool = (await readPrices(fixtureNode(), [VETH])).pools[VETH].address;
  const p = await readPrices(fixtureNode({ fail: new Set([pool]) }), [VETH]);
  assert.equal(p.pools[VETH], undefined);
  assert.match(p.problems[0], new RegExp(`^The KoinDX pool of ${VETH} could not be read, so its price may be missing\\.`));
  assert.ok(p.koinUsd);
});

test('prices: with A Few Pools, the deeper pool sets the price and the KOIN dollar price counts A Few Pools too', async (t) => {
  skipWaits(t);
  // Real mainnet answers: KoinDX from the swap and quote fixture, A Few Pools' KOIN/vUSDT and KOIN/vUSDC pools
  // from the KOIN price fixture. Live on 2026-12-16 the portfolio said "the dollar value could not be read"
  // while the KOIN price page read $0.0176 from A Few Pools: the portfolio only looked at KoinDX.
  const norm = (a) => String(a ?? '').replace(/=+$/, '');
  const fetchFn = async (url, init) => {
    const { params } = JSON.parse(init.body);
    const hit = AFP_REAL.find(([c, e, a]) => c === params.contract_id && e === params.entry_point && norm(a) === norm(params.args));
    const body = hit ? { result: { result: hit[3] } } : { error: { message: 'no pool' } };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, ...body }) };
  };
  const p = await readPrices(fixtureNode(), [KOIN, VHP, VETH], { afp: { url: 'https://api.koinos.io', options: { fetchFn } } });
  assert.deepEqual(p.problems, []);
  assert.equal(p.pools[VUSDT].venue, 'afp', 'A Few Pools holds more KOIN in KOIN/vUSDT than KoinDX');
  assert.equal(p.pools[VHP].venue, 'koindx', 'no A Few Pools KOIN/VHP pool in the fixture');
  assert.ok(p.koinUsd.price > 0.0153 && p.koinUsd.price < 0.0156, String(p.koinUsd.price));
  assert.equal(p.koinUsd.thin, false, "with A Few Pools there is enough money in the dollar pools (2026-12-06)");
  assert.ok(p.koinUsd.sources.some((s) => /A Few Pools/.test(s.label)));
  const { rows } = valueHoldings([holding(VUSDT, 'vUSDT', 10n * E8)], p);
  assert.ok(rows[0].koinValue > 0n);
  // A Few Pools down: KoinDX still prices everything and nothing is reported missing.
  const down = await readPrices(fixtureNode(), [VETH], { afp: { url: 'https://api.koinos.io', options: { fetchFn: async () => { throw new Error('down'); } } } });
  assert.deepEqual(down.problems, []);
  assert.equal(down.pools[VETH].venue, 'koindx');
  assert.ok(down.koinUsd.price > 0.0153 && down.koinUsd.price < 0.0155);
});

const holding = (address, symbol, total, status = 'verified', extra = {}) => ({ address, symbol, decimals: 8, total, balances: { [ME]: total }, check: { status }, ...extra });

test('values: pool price, what selling really pays, thin pools, dollars, totals', async () => {
  const prices = await readPrices(fixtureNode(), [KOIN, VHP, VETH]);
  const { rows, totals } = valueHoldings([
    holding(KOIN, 'KOIN', 1000n * E8),
    holding(VHP, 'VHP', 50n * E8),
    holding(VETH, 'vETH', E8),
    holding(VUSDT, 'vUSDT', 25n * E8),
  ], prices);
  const by = Object.fromEntries(rows.map((r) => [r.symbol, r]));
  assert.equal(by.KOIN.koinValue, 1000n * E8);
  assert.equal(by.KOIN.sellKoin, 1000n * E8);
  assert.equal(by.KOIN.notes.length, 0);
  assert.equal(by.vUSDT.usd, 25, 'a bridged dollar is one dollar');
  assert.ok(Math.abs(by.KOIN.usd - 1000 * prices.koinUsd.price) < 1e-9);
  // vETH: the pool price says ~122,733 KOIN, but the pool is small: selling pays ~74% less.
  assert.equal(formatKoin(by.vETH.koinValue), '122,733.4333 KOIN');
  assert.ok(by.vETH.impactPct > 70);
  assert.match(by.vETH.notes.map((n) => n.text).join(' '), /Selling all of it there would pay about 31,531\.\d{1,4} KOIN \(74\.3% less/);
  assert.ok(by.VHP.impactPct < 1);
  assert.ok(by.VHP.notes.every((n) => !/Selling/.test(n.text)));
  assert.equal(totals.koin, rows.reduce((a, r) => a + r.koinValue, 0n));
  assert.equal(totals.sellKoin, rows.reduce((a, r) => a + r.sellKoin, 0n));
  assert.ok(totals.sellKoin < totals.koin);
  assert.ok(Math.abs(totals.usd - rows.reduce((a, r) => a + r.usd, 0)) < 1e-9);
  assert.equal(totals.uncounted, 0);
  assert.deepEqual(rows.map((r) => r.symbol), ['vETH', 'vUSDT', 'KOIN', 'VHP'], 'largest dollar value first');
});

test('values: a pool with little KOIN in it is called out', () => {
  const pool = { tokenA: KOIN, tokenB: ODD, reserveA: THIN_KOIN - 1n, reserveB: 1000n * E8, model: 'uniswap-v2', feeBps: 25, address: addr('pool') };
  const { rows } = valueHoldings([holding(ODD, 'ODD', E8, 'listed')], { pools: { [ODD]: pool }, koinUsd: null });
  assert.match(rows[0].notes.map((n) => n.text).join(' '), /holds only 9999\.99999999 KOIN: one small trade can move this price a lot/);
  assert.match(rows[0].notes.map((n) => n.text).join(' '), /Not a verified token/);
  assert.equal(rows[0].usd, null, 'no dollar price without the KOIN price');
  assert.equal(rows[0].counted, true);
});

test('values: a made-up price in a tiny pool never inflates the total', () => {
  // 1 KOIN against 0.001 of the token: the pool price says a wallet with a million of them holds a billion KOIN.
  const pool = { tokenA: KOIN, tokenB: ODD, reserveA: E8, reserveB: 100_000n, model: 'uniswap-v2', feeBps: 25, address: addr('pool') };
  const { rows, totals } = valueHoldings([holding(ODD, 'ODD', 1_000_000n * E8, 'unknown')], { pools: { [ODD]: pool }, koinUsd: { price: 0.02 } });
  assert.ok(totals.koin < E8, 'never more than the pool can pay');
  assert.equal(rows[0].koinValue, rows[0].sellKoin);
  assert.ok(totals.usd < 0.02);
});

test('values: junk is not counted, until the person says it is not junk', () => {
  const pool = { tokenA: KOIN, tokenB: ODD, reserveA: THIN_KOIN * 2n, reserveB: 1000n * E8, model: 'uniswap-v2', feeBps: 25, address: addr('pool') };
  const junk = holding(ODD, 'claim.top', E8, 'unknown');
  const prices = { pools: { [ODD]: pool }, koinUsd: { price: 0.02 } };
  const out = valueHoldings([junk], prices);
  assert.equal(out.totals.koin, 0n);
  assert.equal(out.totals.uncounted, 1);
  assert.equal(out.rows[0].counted, false);
  const base = { holdings: [junk], prices, reports: new Map() };
  assert.ok(revalue(base, new Set([ODD])).totals.koin > 0n);
  assert.equal(revalue(base).totals.koin, 0n);
});

test('values: copies are never counted, unread tokens and tokens with no pool are left out of the total', () => {
  const copy = holding(addr('copy'), 'KOlN', 1000n * E8, 'lookalike', { check: { status: 'lookalike', real: { symbol: 'KOIN' } } });
  const pool = { tokenA: copy.address, tokenB: KOIN, reserveA: E8, reserveB: 10n ** 15n, model: 'uniswap-v2', feeBps: 25, address: addr('pool') };
  const { rows, totals } = valueHoldings([
    copy,
    holding(ODD, 'ODD', E8, 'unknown'),
    { address: addr('broken'), balances: {}, total: 0n, error: 'no answer from the node' },
  ], { pools: { [copy.address]: pool }, koinUsd: { price: 0.02 } });
  assert.equal(totals.koin, 0n);
  assert.equal(totals.uncounted, 3);
  const text = rows.map((r) => r.notes.map((n) => `${n.level}:${n.text}`).join()).join('|');
  assert.match(text, /danger:A copy of KOIN, not the real one\. Likely worthless: not counted\./);
  assert.match(text, /info:No pool with KOIN on A Few Pools or KoinDX, so no price\./);
  assert.match(text, /warning:Could not read this token \(no answer from the node\)/);
});

test('values: with no prices (a test chain) amounts still show and nothing is counted', () => {
  const { rows, totals } = valueHoldings([holding(ODD, 'TKN', 5n * E8)], null);
  assert.equal(rows[0].notes[0].text, 'No prices on this network.');
  assert.equal(totals.usd, null);
  assert.equal(totals.uncounted, 1);
});

test('values: with no KOIN price the dollar total is unknown, not $0; dollar coins without a pool still count', () => {
  const koin = { address: KOIN, symbol: 'KOIN', decimals: 8, total: 10_000n * E8, check: { status: 'verified' } };
  const usdt = { address: VUSDT, symbol: 'vUSDT', decimals: 8, total: 5n * E8, check: { status: 'verified' } };
  const noKoinPrice = valueHoldings([koin, usdt], { pools: {}, koinUsd: null });
  assert.equal(noKoinPrice.totals.usd, null, 'KOIN has no dollar value, so the total is not known');
  assert.equal(noKoinPrice.totals.koin, 10_000n * E8);
  const onlyDollars = valueHoldings([usdt], { pools: {}, koinUsd: null });
  assert.equal(onlyDollars.totals.usd, 5);
  assert.equal(onlyDollars.totals.uncounted, 0);
  assert.match(onlyDollars.rows[0].notes[0].text, /Counted in dollars only/);
});

test('input: wallets and tokens are checked, de-duplicated and limited', async () => {
  assert.deepEqual(await checkInput(`${ME}\n${TWO}, ${ME}`, `${ODD};${ODD}`), { owners: [ME, TWO], tokens: [ODD] });
  await assert.rejects(checkInput(''), /at least one wallet/);
  await assert.rejects(checkInput(`${ME.slice(0, -1)}x`), /not a valid Koinos address/);
  await assert.rejects(checkInput(Array.from({ length: LIMITS.owners + 1 }, (_, i) => addr(`w${i}`)).join(' ')), /At most 10 wallets/);
  await assert.rejects(checkInput(ME, 'nope'), /"nope" is not a token address/);
});

// A pretend node for balances and history (the wallet scanner's), plus a token event in history.
function chainWith() {
  const ev = (to, value) => ({
    source: ODD, name: 'token.transfer_event', impacted: [to],
    data: bytesToBase64url(encodeMessage([[1, base58Decode(addr('x'))], [2, base58Decode(to)], [3, value]])),
  });
  return {
    history: {
      [ME]: [{ seq_num: '1', trx: { transaction: { id: '0x1', header: { payer: addr('x') }, operations: [] }, receipt: { events: [ev(ME, 5n)] } } }],
      [TWO]: [],
    },
    tokens: {
      [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [ME]: 10n * E8, [TWO]: 5n * E8 } },
      [VHP]: { symbol: 'VHP', decimals: 8, balances: {} },
      [ODD]: { symbol: '<b>ODD</b>', name: 'Odd', decimals: 2, balances: { [ME]: 500n } },
    },
  };
}

test('tokens: base tokens on mainnet, tokens from each wallet\'s history, and typed ones', async () => {
  const chain = chainWith();
  const f = await findTokens('http://node', [ME, TWO], { extraTokens: [addr('typed')], fetchFn: fakeNode(chain) });
  for (const t of [...MAINNET.baseTokens, ODD, addr('typed')]) assert.ok(f.tokens.includes(t), t);
  assert.deepEqual(f.coverage.map((c) => [c.owner, c.complete, c.available]), [[ME, true, true], [TWO, true, true]]);
  const test = await findTokens('http://node', [ME], { onMainnet: false, fetchFn: fakeNode(chainWith()) });
  assert.deepEqual(test.tokens, [ODD]);
});

test('holdings: added up over wallets, zero balances left out, symbols from the chain kept as text', async () => {
  const chain = chainWith();
  const knowledge = buildKnowledge({ chainId: MAINNET_CHAIN_ID, tokenList });
  const rows = await readHoldings('http://node', [ME, TWO], [KOIN, VHP, ODD, addr('not-a-token')], knowledge, { fetchFn: fakeNode(chain) });
  const by = Object.fromEntries(rows.map((r) => [r.address, r]));
  assert.equal(by[KOIN].total, 15n * E8);
  assert.deepEqual(by[KOIN].balances, { [ME]: 10n * E8, [TWO]: 5n * E8 });
  assert.equal(by[KOIN].check.status, 'verified');
  assert.equal(by[VHP], undefined, 'nothing held');
  assert.equal(by[ODD].symbol, '<b>ODD</b>', 'kept as plain text; pages show it with textContent');
  assert.equal(by[ODD].decimals, 2);
  assert.match(by[addr('not-a-token')].error, /the node said/);
});

test('the whole portfolio on a test chain: balances only, with a note', async () => {
  const chain = chainWith();
  const p = await readPortfolio({ url: 'http://node', chainId: 'a test chain', owners: [ME], files: { tokenList }, fetchFn: fakeNode(chain) });
  assert.deepEqual(p.rows.map((r) => [r.symbol, r.total]), [['<b>ODD</b>', 500n]]);
  assert.ok(p.notes.includes('This is not Koinos mainnet, so there are no prices: balances only.'));
  assert.ok(chain.calls.every((c) => ['account_history.get_account_history', 'chain.read_contract'].includes(c.method)), 'reads only');
  await assert.rejects(readPortfolio({ url: 'http://node', owners: [] }), /Give 1 to 10 wallets/);
});

test('the whole portfolio on mainnet: balances from the node, prices from the real pools', async () => {
  const chain = chainWith();
  const fetchFn = mainnetNode(chain);
  const steps = [];
  const p = await readPortfolio({ url: 'http://node', chainId: MAINNET_CHAIN_ID, owners: [ME, TWO], files: { tokenList }, fetchFn, dollarsOk: true, onProgress: (s) => steps.push(s.step) });
  assert.deepEqual(steps, ['history', 'balances', 'prices']);
  const koin = p.rows.find((r) => r.symbol === 'KOIN');
  assert.equal(koin.total, 15n * E8);
  assert.ok(koin.usd > 0.2 && koin.usd < 0.25);
  assert.equal(p.totals.koin, 15n * E8, 'ODD has no pool: not counted');
  assert.ok(p.notes.some((n) => /little money in the pools/.test(n)));
});

test('formatting', () => {
  assert.equal(formatUsd(1234.5), '$1,234.50');
  assert.equal(formatUsd(0.001), '< $0.01');
  assert.equal(formatUsd(null), '–');
  assert.equal(formatUsdPrice(0.015423666), '$0.0154');
  assert.equal(formatUsdPrice(2), '$2.00');
  assert.equal(formatKoin(123456789n), '1.2346 KOIN');
  assert.equal(formatKoin(5n), '0.00000005 KOIN');
  assert.equal(withCommas('1234.56789'), '1,234.56789', 'never inside the decimals');
  assert.equal(formatUsdShort(1908.42), '$1,908');
  assert.equal(formatUsdShort(999.4), '$999.40');
  assert.equal(formatUsdShort(0.004), '< $0.01');
  assert.equal(formatKoin(null), '–');
});

test('when the token list did not load, an unknown token counts for what selling it would pay', () => {
  const pool = { venue: 'afp', tokenA: KOIN, tokenB: ODD, reserveA: 50_000n * E8, reserveB: 200_000n * E8, feeBps: 30 };
  const row = (check) => valueHoldings([{ ...holding(ODD, 'ODD', 10_000n * E8), check }], { pools: { [ODD]: pool }, koinUsd: null }).rows[0];
  const lost = row(null);
  assert.ok(lost.koinValue < 2_500n * E8, 'less than the pool price');
  assert.equal(lost.koinValue, lost.sellKoin);
  assert.equal(lost.koinValue, row({ status: 'unknown' }).koinValue);
});

test('the result is explained in a helpful way, never as a scare', () => {
  const top = (symbol, koinValue) => ({ symbol, koinValue });
  const says = (o) => portfolioSays({ onMainnet: true, tokens: 2, koin: 1000n * E8, ...o });
  assert.equal(says({ top: top('KOIN', 999n * E8) }), "This is the estimated value of all the tokens in this wallet, at today's pool prices. Most of it (99.9%) is KOIN.");
  assert.match(says({ top: top(null, 600n * E8), wallets: 2 }), /these 2 wallets.*Most of it \(60%\) is one token\.$/);
  assert.match(says({ top: top('KOIN', 400n * E8) }), /It is spread over several tokens\.$/);
  assert.match(says({ tokens: 1, top: top('KOIN', 1000n * E8) }), /at today's pool prices\.$/);
  assert.match(says({ koin: 0n }), /None of them has a pool price yet/);
  assert.match(says({ tokens: 0 }), /no tokens in this wallet/);
  assert.match(says({ onMainnet: false }), /no prices/);
  for (const o of [{ top: top('KOIN', 999n * E8) }, { koin: 0n }, { tokens: 0 }]) assert.doesNotMatch(says(o), /drop|lose|careful|risk/i);
});

test('big number tiles: KOIN amounts are short enough to read', () => {
  assert.equal(formatKoinShort(12373343330000n), '123,733');
  assert.equal(formatKoinShort(10004990000n), '100.05');
  assert.equal(formatKoinShort(280000n), '0.0028');
  assert.equal(formatKoinShort(0n), '0');
});
