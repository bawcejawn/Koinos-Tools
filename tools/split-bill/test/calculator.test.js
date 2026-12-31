// Split the bill, plain calculator (item 166): fair sums in cents, any money, no wallet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { koinPriceLine, priceBothWays, typedPrice, sharesInKoin, splitPlain, peopleFrom, tipBasisPoints, money } from '../src/calculator.js';

const cents = (text) => BigInt(text.replace(/[,.]/g, ''));
const sum = (r) => r.shares.reduce((a, s) => a + cents(s.amount), 0n);

test('an even split with a tip: shares differ by at most a cent and add up exactly', () => {
  const r = splitPlain({ total: '100', tip: '15', people: '3' });
  assert.deepEqual(r.shares.map((s) => s.amount), ['38.34', '38.33', '38.33']);
  assert.deepEqual([r.subtotal, r.tip, r.total], ['100.00', '15.00', '115.00']);
  assert.equal(sum(r), cents(r.total));
});

test('Ana had more: she pays her amount plus the same tip rate', () => {
  const r = splitPlain({ total: '120', tip: '18', people: 'Sam\nLee\nAna: 50' });
  assert.deepEqual(r.shares, [{ who: 'Sam', amount: '41.30' }, { who: 'Lee', amount: '41.30' }, { who: 'Ana', amount: '59.00' }]);
  assert.equal(sum(r), cents(r.total));
});

test('no total: the amounts after the names are the bill', () => {
  const r = splitPlain({ total: '', tip: '10', people: 'A: 10\nB: 20.01' });
  assert.equal(r.subtotal, '30.01');
  assert.equal(sum(r), cents(r.total));
});

test('many random bills always add up exactly', () => {
  for (let i = 0; i < 500; i += 1) {
    const total = (Math.floor(Math.random() * 10_000_000) + 1) / 100;
    const n = Math.floor(Math.random() * 20) + 1;
    const tip = String(Math.floor(Math.random() * 3000) / 100);
    if (Math.round(total * 100) < n) continue;
    const r = splitPlain({ total: total.toFixed(2), tip, people: String(n) });
    assert.equal(sum(r), cents(r.total), `${total} ${tip} ${n}`);
    const amounts = r.shares.map((s) => cents(s.amount));
    assert.ok(amounts.every((a) => a - amounts[amounts.length - 1] <= 1n), 'even shares differ by at most a cent');
  }
});

test('people: a count, or names; mistakes get plain words', () => {
  assert.deepEqual(peopleFrom('2').map((p) => p.who), ['Person 1', 'Person 2']);
  assert.throws(() => peopleFrom('0'), /between 1 and 20/);
  assert.throws(() => peopleFrom('21'), /between 1 and 20/);
  assert.throws(() => peopleFrom(''), /Add the people/);
  assert.throws(() => splitPlain({ total: '0.01', people: '3' }), /too small/);
  assert.throws(() => splitPlain({ total: '12,50', people: '2' }), /dot for decimals|not an amount|amount/i);
});

test('tip: blank, a percent with a sign, or plain words', () => {
  assert.equal(tipBasisPoints(''), 0n);
  assert.equal(tipBasisPoints('15%'), 1500n);
  assert.equal(tipBasisPoints('12.5'), 1250n);
  for (const t of ['-5', '101', 'ten', '1.234']) assert.throws(() => tipBasisPoints(t), /Tip: a number/);
});

test('money formats cents with two decimals and thousands', () => {
  assert.equal(money(5n), '0.05');
  assert.equal(money(1234567n), '12,345.67');
});

test('the page part shows text only, reads and stores nothing', () => {
  const part = readFileSync(new URL('../../../site/split-bill/calculator.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(part, /innerHTML|insertAdjacentHTML|fetch\(|localStorage|kondor|walletSigner/);
});

test('dollar shares become KOIN at the price, never one for one', () => {
  const split = splitPlain({ total: '86.40', people: 'Sam\nLee' });
  const k = sharesInKoin(split, 0.015);
  assert.deepEqual(k.shares, [{ who: 'Sam', amount: '2880.00' }, { who: 'Lee', amount: '2880.00' }]);
  assert.equal(k.total, '5760.00', 'the total is the sum of the shares, with no thousands commas');
  assert.equal(sharesInKoin(splitPlain({ total: '0.01', people: '1' }), 100).shares[0].amount, '0.01', 'never rounded down to nothing');
  for (const bad of [null, 0, NaN, -1]) assert.throws(() => sharesInKoin(split, bad), /price could not be read/);
});

test('the KOIN price line warns when little money sets the price', () => {
  const split = { total: '110.00' };
  assert.match(koinPriceLine(split, { total: '7115.13' }, 0.015461), /^\$110\.00 is about 7115\.13 KOIN at \$0\.0155 per KOIN, right now\. .*press Split it\.$/);
  assert.match(koinPriceLine(split, { total: '7115.13' }, 0.015461, { thin: true }), /Check this price first: little money is in the pools/);
});

test('a KOIN price people agree on: read exactly, never guessed', () => {
  for (const [text, n] of [['0.015', 0.015], [' $0.015 ', 0.015], ['.02', 0.02], ['2', 2]]) assert.equal(typedPrice(text), n, text);
  for (const bad of ['', '0', '0.0', '-1', '1e3', 'abc', null, undefined, '1.2.3', 'Infinity']) assert.throws(() => typedPrice(bad), /dollars for 1 KOIN as a number above zero/, String(bad));
  assert.throws(() => typedPrice('0,015'), /dot in the KOIN price, not a comma/);
  assert.match(koinPriceLine({ total: '110.00' }, { total: '7333.34' }, 0.015, { typed: true }), /^\$110\.00 is about 7333\.34 KOIN at \$0\.015 per KOIN, the price you typed\. The shares/);
  const at = (price) => koinPriceLine({ total: '1.00' }, { total: '1' }, price, { typed: true });
  assert.match(at(0.01546), /at \$0\.01546 per KOIN/, 'said exactly as typed, not rounded');
  assert.match(at(0.0000001), /at \$0\.0000001 per/);
  assert.match(at(120), /at \$120 per/);
  assert.equal(priceBothWays(0.01546), 'So $1 is about 64.68 KOIN.');
  assert.equal(priceBothWays(65), 'So $1 is about 0.02 KOIN.', 'an upside-down price is easy to see');
  assert.equal(priceBothWays(123456), 'So $1 is under 0.01 KOIN.');
});
