// The fair sale library: the curve math (the same as the contract), forms, plain words, building and the checks
// before the wallet opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOKEN_APPROVE_ABI } from '../../escrow/src/escrow.js';
import {
  ENTRY, buildBuyOperations, buildDeployOperations, buildFinishOperations, buildFundOperations, buildSellOperations, checkDecimals, checkSaleAction,
  curveSteps, describeSale, normalizeInfo, priceLimit, readSetupForm, setupSummary, span, stepPrice,
} from '../src/sale.js';

const A = '1K7BPMXh4syFdHfD7MFfTx2iFKjT7r7Tht';
const TKN = '1a4MainUA1QWR7UKvTcz39D2qpF9hfucp';
const KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';
const SALE = '1AtomicxFzn5XbFpSbsW2D1xj4Vo291vE2';
const metas = { sale: { symbol: 'TKN', decimals: 8, approve: true }, pay: { symbol: 'KOIN', decimals: 8, approve: false } };
const NOW = 1_800_000_000_000;
const E8 = 10n ** 8n;
// 10,000 TKN in 10 steps, 0.001 KOIN rising to 0.01 KOIN per TKN
const info = normalizeInfo({
  name: 'Fair', creator: A, sale_token: TKN, pay_token: KOIN, supply: String(10_000n * E8), steps: 10, start_price: '100000', end_price: '1000000',
  start: String(NOW - 1000), end: String(NOW + 86_400_000), decimals: 8, template: 'koinos-tools-fair-sale/1', state: 1, sold: '0', reserve: '0', raise_if_sold_out: '5500000000',
});

test('curve: step prices rise evenly from the start to the end price', () => {
  assert.deepEqual(curveSteps(info).map((s) => s.price), [100000n, 200000n, 300000n, 400000n, 500000n, 600000n, 700000n, 800000n, 900000n, 1000000n]);
  assert.equal(span(info, 0n, info.supply), 5500000000n, 'selling out raises 55 KOIN');
  assert.equal(span(info, 0n, 1000n * E8), 100000000n, 'the first step: 1,000 TKN for 1 KOIN');
  assert.equal(span(info, 500n * E8, 1500n * E8), 50000000n + 100000000n, 'half of step 1 and half of step 2');
  const one = normalizeInfo({ ...info, supply: '7', steps: 1, start_price: '3', end_price: '3', decimals: 0 });
  assert.equal(stepPrice(one, 0), 3n);
  assert.equal(span(one, 0n, 7n), 21n);
  assert.throws(() => span(info, 2n, 1n), RangeError);
  assert.throws(() => span(info, 0n, info.supply + 1n), RangeError);
});

test('curve: splitting or reordering trades never gains or loses a single base unit', () => {
  // awkward numbers, so rounding happens all the time
  const odd = normalizeInfo({ ...info, supply: String(7n * 3_333_333n), steps: 7, start_price: '1', end_price: '997', decimals: 6 });
  let seed = 42;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return BigInt(seed % Number(n)); };
  for (let run = 0; run < 200; run++) {
    const a = rand(odd.supply);
    const b = a + rand(odd.supply - a + 1n);
    // one trade vs. many small ones: the totals telescope exactly
    let parts = 0n;
    let at = a;
    while (at < b) {
      const next = at + 1n + rand(b - at);
      parts += span(odd, at, next);
      at = next;
    }
    assert.equal(parts, span(odd, a, b), `${a}..${b}`);
    // what the sale holds at any point is exactly the value of the curve up to there
    assert.equal(span(odd, 0n, a) + span(odd, a, b), span(odd, 0n, b));
  }
});

test('curve: span equals a brute-force V(x) computed straight from the definition', () => {
  // V(x): each full part below x at its price, plus x's own partial part, each rounded down
  const V = (inf, x) => {
    const step = inf.supply / BigInt(inf.steps);
    const unit = 10n ** BigInt(inf.decimals);
    let total = 0n;
    for (let k = 0; k < inf.steps; k++) {
      const lo = step * BigInt(k);
      if (x <= lo) break;
      const n = (x < lo + step ? x : lo + step) - lo;
      total += (n * stepPrice(inf, k)) / unit;
    }
    return total;
  };
  const cases = [info, normalizeInfo({ ...info, supply: String(7n * 3_333_333n), steps: 7, start_price: '1', end_price: '997', decimals: 6 }),
    normalizeInfo({ ...info, supply: '9', steps: 1, start_price: '5', end_price: '5', decimals: 1 }),
    normalizeInfo({ ...info, supply: String(100n * 99_999n), steps: 100, start_price: '3', end_price: '1000003', decimals: 4 })];
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return n === 0n ? 0n : BigInt(seed) % n; };
  for (const inf of cases) {
    const points = [0n, 1n, inf.supply - 1n, inf.supply, inf.supply / BigInt(inf.steps), inf.supply / BigInt(inf.steps) + 1n];
    for (let i = 0; i < 60; i++) points.push(rand(inf.supply + 1n));
    const inside = points.filter((p) => p <= inf.supply);
    for (const a of inside) for (const b of inside.slice(0, 12)) {
      if (a <= b) assert.equal(span(inf, a, b), V(inf, b) - V(inf, a), `${a}..${b}`);
    }
    assert.equal(span(inf, 0n, inf.supply), V(inf, inf.supply));
  }
});

test('set-up form: good input becomes the contract arguments, with a summary', () => {
  const { args, problems } = readSetupForm({ name: ' Fair ', creator: A, saleToken: TKN, payToken: KOIN, amount: '10,000', steps: '10', startPrice: '0.001', endPrice: '0.01', days: '7', startDelayHours: '' }, metas);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, { name: 'Fair', creator: A, sale_token: TKN, pay_token: KOIN, supply: String(10_000n * E8), steps: 10, start_price: '100000', end_price: '1000000', start_delay_hours: 0, days: 7 });
  const words = setupSummary(args, metas).join(' ');
  assert.match(words, /10,000 TKN for sale in 10 steps/);
  assert.match(words, /0\.001 KOIN at first, rising step by step to 0\.01 KOIN/);
  assert.match(words, /Selling out raises 55 KOIN/);
  assert.match(words, /can never change/);
  assert.equal(readSetupForm({ name: 'X', creator: A, saleToken: TKN, payToken: KOIN, amount: '5', steps: '1', startPrice: '2', endPrice: '', days: '1' }, metas).args.end_price, String(2n * E8));
});

test('set-up form: every mistake is named before the wallet opens', () => {
  const bad = readSetupForm({ name: '', creator: '', saleToken: 'x', payToken: 'y', steps: '101', days: '0', startDelayHours: '200' }, {}).problems.join(' ');
  for (const w of ['Name', 'Connect Kondor', 'Token for sale', 'Paid in', 'Steps', 'Sale lasts', 'Starts in']) assert.match(bad, new RegExp(w));
  const base = { name: 'X', creator: A, saleToken: TKN, payToken: KOIN, amount: '10', steps: '3', startPrice: '1', endPrice: '2', days: '1' };
  assert.match(readSetupForm({ ...base, amount: '0.00000001' }, metas).problems.join(' '), /split evenly/);
  assert.match(readSetupForm({ ...base, endPrice: '0.5' }, metas).problems.join(' '), /at least the start price/);
  assert.match(readSetupForm({ ...base, steps: '1' }, metas).problems.join(' '), /one price/);
  assert.match(readSetupForm({ ...base, payToken: TKN }, metas).problems.join(' '), /must differ/);
  assert.match(readSetupForm({ ...base, amount: '0.00000003', startPrice: '0.00000001', endPrice: '0.00000001' }, metas).problems.join(' '), /raise nothing/);
  assert.match(readSetupForm({ ...base, amount: '180000000000', steps: '1', startPrice: '180000000000', endPrice: '' }, metas).problems.join(' '), /too large/);
  assert.match(readSetupForm({ ...base }, { sale: metas.sale }).problems.join(' '), /could not be read/);
});

test('plain words: waiting, opening, open with the price now, ended, finished', () => {
  const at = (o, now = NOW) => describeSale({ ...info, ...o }, metas, now).status;
  assert.match(at({ state: 'waiting' }), /Waiting for the creator/);
  assert.match(at({ start: NOW + 3_600_000 }), /Opens in 1 hour/);
  assert.match(at({ sold: 1500n * E8 }), /Price now: 0\.002 KOIN per whole token/);
  assert.match(at({}, NOW + 86_400_000), /anyone can press Finish/);
  assert.match(at({ state: 'waiting' }, NOW + 86_400_000), /never put in/);
  assert.match(at({ state: 'finished' }), /Finished/);
  const lines = describeSale({ ...info, name: '<b>x</b>‮' }, metas, NOW).lines.join(' ');
  assert.match(lines, /<b>x<\/b>\?/, 'non-plain characters are replaced; the page shows text, never HTML');
  assert.match(lines, /Selling out would raise 55 KOIN/);
});

test('price limits: 1% by default, rounded in the person\'s favour', () => {
  assert.equal(priceLimit(1000n, 'buy'), 1010n);
  assert.equal(priceLimit(1001n, 'buy'), 1012n);
  assert.equal(priceLimit(1000n, 'sell'), 990n);
  assert.equal(priceLimit(1000n, 'buy', 0), 1000n);
  assert.throws(() => priceLimit(1n, 'buy', 6000), /slippage/);
});

test('building: approve only for tokens that have it, for the exact amount or limit', async () => {
  const deploy = await buildDeployOperations(SALE, new Uint8Array([0, 97, 115, 109]), readSetupForm({ name: 'X', creator: A, saleToken: TKN, payToken: KOIN, amount: '10', steps: '1', startPrice: '1', days: '1' }, metas).args);
  assert.equal(deploy.length, 2);
  assert.ok(deploy[0].upload_contract.authorizes_call_contract && deploy[0].upload_contract.authorizes_transaction_application && deploy[0].upload_contract.authorizes_upload_contract);
  assert.equal(deploy[1].call_contract.entry_point, ENTRY.initialize);
  const fund = await buildFundOperations(SALE, { creator: A, saleToken: TKN, supply: 5n, approve: true });
  assert.equal(fund[0].call_contract.contract_id, TKN);
  assert.equal(fund[0].call_contract.entry_point, TOKEN_APPROVE_ABI.methods.approve.entry_point);
  assert.equal(fund[1].call_contract.entry_point, ENTRY.fund);
  assert.equal((await buildBuyOperations(SALE, { buyer: A, amount: 5n, maxCost: 9n, payToken: KOIN, approve: false })).length, 1);
  const buy = await buildBuyOperations(SALE, { buyer: A, amount: 5n, maxCost: 9n, payToken: TKN, approve: true });
  assert.equal(buy[0].call_contract.contract_id, TKN);
  assert.equal(buy[1].call_contract.entry_point, ENTRY.buy);
  const sell = await buildSellOperations(SALE, { seller: A, amount: 5n, minRefund: 3n, saleToken: TKN, approve: true });
  assert.equal(sell[0].call_contract.contract_id, TKN);
  assert.equal(sell[1].call_contract.entry_point, ENTRY.sell);
  assert.equal((await buildFinishOperations(SALE))[0].call_contract.entry_point, ENTRY.finish);
});

test('before the wallet opens: the right sale, the right time, the price the person saw, verified tokens on mainnet', () => {
  const base = { network: 'test', info, sale: SALE, now: NOW, me: A };
  assert.doesNotThrow(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 10n, limit: 10n }));
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 11n, limit: 10n }), /price went up/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 0n, limit: 10n }), /too small/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: info.supply + 1n, quote: 1n, limit: 10n }), /not that many/i);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 0n }), /more than 0/);
  assert.throws(() => checkSaleAction({ ...base, action: 'sell', amount: 5n, quote: 9n, limit: 10n }), /more than was sold/);
  const sold = { ...base, info: { ...info, sold: 10n }, bought: 5n };
  assert.throws(() => checkSaleAction({ ...sold, action: 'sell', amount: 5n, quote: 9n, limit: 10n }), /price went down/);
  assert.doesNotThrow(() => checkSaleAction({ ...sold, action: 'sell', amount: 5n, quote: 10n, limit: 10n }));
  assert.throws(() => checkSaleAction({ ...sold, action: 'sell', amount: 6n, quote: 10n, limit: 10n }), /Only tokens this wallet bought here/);
  assert.throws(() => checkSaleAction({ ...sold, bought: 0n, action: 'sell', amount: 1n, quote: 10n, limit: 10n }), /Only tokens this wallet bought here/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 1n, limit: 1n, now: NOW + 86_400_000 }), /has ended/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 1n, limit: 1n, now: NOW - 2000 }), /not started/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 1n, limit: 1n, info: { ...info, state: 'waiting' } }), /not put the tokens in/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 1n, limit: 1n, expect: { sale: 'other' } }), /not the one you were shown/);
  assert.throws(() => checkSaleAction({ ...base, action: 'buy', amount: 5n, quote: 1n, limit: 1n, expect: { payToken: TKN } }), /not the one you were shown/);
  // fund: only the creator, once
  const waiting = { ...base, info: { ...info, state: 'waiting' } };
  assert.doesNotThrow(() => checkSaleAction({ ...waiting, action: 'fund' }));
  assert.throws(() => checkSaleAction({ ...waiting, action: 'fund', me: KOIN }), /creator/);
  assert.throws(() => checkSaleAction({ ...base, action: 'fund' }), /already in/);
  // finish: only after the end, once
  assert.throws(() => checkSaleAction({ ...base, action: 'finish' }), /not ended/);
  assert.doesNotThrow(() => checkSaleAction({ ...base, action: 'finish', now: NOW + 86_400_000 }));
  assert.throws(() => checkSaleAction({ ...base, action: 'finish', now: NOW + 86_400_000, info: { ...info, state: 'finished' } }), /already finished/);
  // mainnet: tokens off the verified list need the ticked box; no list = nothing verified
  assert.throws(() => checkSaleAction({ ...base, network: 'mainnet', action: 'buy', amount: 5n, quote: 1n, limit: 1n }), /Not verified/);
  assert.doesNotThrow(() => checkSaleAction({ ...base, network: 'mainnet', action: 'buy', amount: 5n, quote: 1n, limit: 1n, verified: [TKN, KOIN] }));
  assert.doesNotThrow(() => checkSaleAction({ ...base, network: 'mainnet', action: 'buy', amount: 5n, quote: 1n, limit: 1n, allowUnverified: true }));
  assert.throws(() => checkSaleAction({ ...base, action: 'nope' }), /Unknown/);
});

test('sendSaleAction and deploySale run the checks before building or signing', () => {
  const src = readFileSync(new URL('../src/sale.js', import.meta.url), 'utf8');
  const send = src.slice(src.indexOf('export async function sendSaleAction'), src.indexOf('export async function deploySale'));
  const sign = send.indexOf('await signAndSend(');
  for (const build of ['buildFinishOperations', 'buildFundOperations', 'buildBuyOperations', 'buildSellOperations']) {
    const at = send.indexOf(build);
    const check = send.lastIndexOf('checkSaleAction(', at);
    assert.ok(check > 0 && check < at && at < sign, build);
  }
  assert.ok(send.indexOf('checkNetwork(') < send.indexOf('readSale('));
  assert.match(send, /verified = \[\]/, 'fail closed');
  // the most to pay / least to get is the person's limit, never a fresh quote
  assert.match(send, /maxCost: BigInt\(limit\)/);
  assert.match(send, /minRefund: BigInt\(limit\)/);
  const deploy = src.slice(src.indexOf('export async function deploySale'));
  for (const step of ['TEMPLATE_CODE[sha]', 'state.exists', 'unverifiedTokens(']) assert.ok(deploy.indexOf(step) < deploy.indexOf('buildDeployOperations'), step);
});

test('a token whose decimals changed since the sale was made is refused before anything is built', () => {
  const info = { decimals: 8 };
  assert.doesNotThrow(() => checkDecimals({ decimals: 8 }, info));
  assert.throws(() => checkDecimals({ decimals: 6 }, info), /different decimals/);
  assert.throws(() => checkDecimals({ decimals: 18 }, info), /Nothing was sent/);
  assert.throws(() => checkDecimals(undefined, info), /different decimals/);
  const src = readFileSync(new URL('../src/sale.js', import.meta.url), 'utf8');
  const send = src.slice(src.indexOf('export async function sendSaleAction'), src.indexOf('export async function deploySale'));
  const check = send.indexOf('checkDecimals(saleMeta, info)');
  assert.ok(check > 0 && check < send.indexOf('parseAmount(') && check < send.indexOf('buildBuyOperations'), 'checked first');
  const page = readFileSync(new URL('../../../site/fair-sale/app.js', import.meta.url), 'utf8');
  assert.match(page, /checkDecimals\(metas\.sale, r\.info\)/);
});
