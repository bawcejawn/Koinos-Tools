// Every amount box: a decimal comma ("0,5" on many phone keyboards) is refused, never read as 5 (audit AB-037).
// A comma may only group thousands before a dot ("1,000.5"); "1,500" alone is refused because it could mean 1.5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAmount as escrowParse } from '../tools/escrow/src/escrow.js';
import { parseAmount as payParse } from '../tools/pay-links/src/request.js';
import { parseAmount as manaParse } from '../tools/mana-calculator/src/mana.js';
import { parseAmount as quoteParse } from '../tools/swap-quote/src/format.js';
import { readPeople } from '../tools/split-bill/src/split.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const decimalCommas = ['0,5', '12,50', '1,5', '1.000,5', '1,500', '1,000,000', ',5', '1,,000.5'];

test('escrow, gift links, pay me links, tip jar, Mana calculator and swap quotes refuse a decimal comma', () => {
  const parsers = { escrowParse: (t) => escrowParse(t, 8), payParse: (t) => payParse(t, 8), manaParse, quoteParse: (t) => quoteParse(t, 8) };
  for (const [name, parse] of Object.entries(parsers)) {
    for (const t of decimalCommas) assert.throws(() => parse(t), /dot for decimals/i, `${name}("${t}")`);
    assert.equal(parse('0.5'), 50_000_000n, name);
    assert.equal(parse('1,000.5'), 100_050_000_000n, `${name}: thousands before a dot still work`);
  }
  assert.equal(payParse('1,000.00000001', 8), 100_000_000_001n);
});

test('split the bill: "Ana: 12,50" is refused, not read as 1250', () => {
  assert.throws(() => readPeople('Sam\nAna: 12,50'), /dot for decimals/);
  assert.throws(() => readPeople('Sam\nAna: 1,250'), /dot for decimals/);
  assert.equal(readPeople('Sam\nAna: 1,250.5').find((p) => p.who === 'Ana').amount, '1250.5');
  assert.equal(readPeople('Sam\nAna: 12.5').find((p) => p.who === 'Ana').amount, '12.5');
});

test('the cross-chain swap and escrow pages use the same comma rule', () => {
  const rule = String.raw`/^[1-9]\d{0,2}(,\d{3})+\.\d+$/`;
  for (const file of ['site/cross-chain-swap/app.js', 'site/escrow/app.js']) assert.ok(read(file).includes(rule), file);
  assert.doesNotMatch(read('site/cross-chain-swap/app.js'), /trim\(\)\.replace\(\/\[,_\\s\]\/g, ''\)/);
});

test('gift links: the "Kondor opens" step shows the amount really signed, not the typed text', () => {
  const app = read('site/gift-links/app.js');
  assert.doesNotMatch(app, /It puts \$\{\$\('amount'\)\.value/);
  assert.match(app, /It puts \$\{formatAmount\(args\.amount, meta\?\.decimals \?\? 8\)\}/);
});
