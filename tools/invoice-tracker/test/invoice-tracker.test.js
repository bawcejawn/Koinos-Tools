// Invoice tracker: unit tests (no network). Payments come from a pretend history in the real layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_WORDS, checkPayments, invoiceText, invoiceTotal, invoicesCsv, lineTotal, listFile, makeInvoice, markPaid, markUnpaid,
  moneyText, nextNumber, parseNumber, readList, statusOf, today,
} from '../src/invoice-tracker.js';
import { KOIN, memoFor, readRequestLink } from '../../pay-links/src/request.js';
import { payEntry } from '../../pay-links/test/helpers.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const JO = addressFrom('invoice-jo');
const SHOP = addressFrom('invoice-shop');
const E8 = 100000000n;
const NOW = new Date('2026-12-11T12:00:00Z');
const ids = ['AAAAAAAAAAA1', 'AAAAAAAAAAA2', 'AAAAAAAAAAA3'];

function historyNode(history) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push([method, params.address]);
    if (method !== 'account_history.get_account_history') throw new Error(`unexpected ${method}`);
    const list = [...(history[params.address] ?? [])].sort((a, b) => Number(b.seq_num) - Number(a.seq_num));
    const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    const result = { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { headers: { 'content-type': 'application/json' } });
  };
  return { fetchFn, calls };
}

const design = (extra = {}, id = ids[0]) => makeInvoice({
  number: '2026-001', from: 'Jo Designs', billTo: 'Sam\'s Bakery', currency: 'USD', due: '2026-12-20',
  items: [{ what: 'Logo', qty: '1', price: '250' }, { what: 'Flyers', qty: '2.5', price: '40.10' }, { what: '', price: '' }],
  ...extra,
}, { id, now: NOW });

test('numbers: exact totals, plain-word errors', async () => {
  assert.equal(parseNumber('12.5', 2), 1250n);
  assert.throws(() => parseNumber('1,000', 2), /leave out commas/);
  assert.throws(() => parseNumber('abc', 2), /plain number/);
  assert.throws(() => parseNumber('1.123', 2), /more than 2 decimal/);
  assert.equal(lineTotal({ qty: '3', price: '0.1' }), 30000000n, 'no floating point drift');
  assert.equal(moneyText(123456789012n), '1,234.56789012');
  assert.equal(moneyText(100n * E8), '100.00');
  const inv = await design();
  assert.equal(inv.items.length, 2, 'empty lines dropped');
  assert.equal(moneyText(invoiceTotal(inv)), '350.25');
});

test('makeInvoice checks what was typed', async () => {
  await assert.rejects(design({ number: '' }), /number/);
  await assert.rejects(design({ billTo: ' ' }), /who the invoice is for/);
  await assert.rejects(design({ due: '20/12/2026' }), /Dates/);
  await assert.rejects(design({ due: '2026-12-01' }), /before the invoice date/);
  await assert.rejects(design({ items: [] }), /at least one line/);
  await assert.rejects(design({ items: [{ what: 'x', price: '0' }] }), /total is 0/);
  await assert.rejects(design({ items: [{ what: '', price: '5' }] }), /description/);
  await assert.rejects(design({ items: Array.from({ length: 31 }, () => ({ what: 'x', price: '1' })) }), /at most 30/);
  await assert.rejects(design({ payTo: '1bad', payAmount: '5' }), /not a Koinos address/);
  const odd = await design({ billTo: 'Sam‮ <b>', note: 'a\nb' });
  assert.equal(odd.billTo, 'Sam <b>', 'invisible characters removed; the page shows text only');
  assert.equal(odd.note, 'a b');
});

test('a Koinos address adds a Pay me link in KOIN with the invoice id as its request id', async () => {
  const inv = await design({ payTo: JO, payAmount: '1400' });
  assert.equal(inv.pay.to, JO);
  const req = await readRequestLink(new URL(inv.pay.link).search);
  assert.deepEqual([req.to, req.token, req.amount, req.id, req.note], [JO, KOIN, '1400', ids[0], 'Invoice 2026-001']);
  const local = await makeInvoice({ ...inv, payTo: JO, payAmount: '1400' }, { id: ids[0], base: 'http://127.0.0.1:9/pay-links/' });
  assert.ok(local.pay.link.startsWith('http://127.0.0.1:9/pay-links/?'));
});

test('status: paid by hand, overdue, part paid from the chain', async () => {
  const inv = await design();
  assert.equal(statusOf(inv, null, NOW), 'unpaid');
  assert.equal(statusOf(inv, null, new Date('2026-12-21T12:00:00Z')), 'overdue');
  assert.equal(statusOf(inv, { status: 'part' }, NOW), 'part');
  const paid = markPaid(inv, { now: NOW });
  assert.deepEqual(paid.paid, { on: '2026-12-11', how: 'hand', txId: null });
  assert.equal(statusOf(paid, null, new Date('2027-01-01T00:00:00Z')), 'paid');
  assert.equal(markUnpaid(paid).paid, null);
  assert.equal(STATUS_WORDS.overdue, 'Overdue');
});

test('checkPayments: one history read per payee; part, paid, failed and wrong memos', async () => {
  const a = await design({ payTo: JO, payAmount: '100' }, ids[0]);
  const b = await design({ number: '2026-002', payTo: JO, payAmount: '50' }, ids[1]);
  const c = await design({ number: '2026-003', payTo: SHOP, payAmount: '10' }, ids[2]);
  const byHand = markPaid(await design({ number: 'cash' }, 'AAAAAAAAAAA4'), { now: NOW });
  const history = {
    [JO]: [
      await payEntry(1, { from: SHOP, to: JO, value: 100n * E8, memo: memoFor(ids[0]) }),
      await payEntry(2, { from: SHOP, to: JO, value: 20n * E8, memo: memoFor(ids[1]) }),
      await payEntry(3, { from: SHOP, to: JO, value: 30n * E8, memo: memoFor(ids[1]), reverted: true }),
      await payEntry(4, { from: SHOP, to: JO, value: 30n * E8, memo: 'pay:Someone12345' }),
    ],
    [SHOP]: [],
  };
  const node = historyNode(history);
  const r = await checkPayments('https://api.koinos.io', [a, b, c, byHand], { fetchFn: node.fetchFn });
  assert.equal(r.get(ids[0]).status, 'paid');
  assert.equal(r.get(ids[1]).status, 'part');
  assert.equal(r.get(ids[1]).paid, 20n * E8);
  assert.equal(r.get(ids[2]).status, 'unpaid');
  assert.equal(r.has('AAAAAAAAAAA4'), false, 'invoices paid by hand are not read');
  assert.deepEqual(node.calls.map((x) => x[1]).sort(), [JO, SHOP].sort(), 'one read per payee');
  assert.equal(r.get(ids[0]).payments[0].txId.startsWith('0x'), true);
});

test('text, CSV (no spreadsheet formulas) and the saved file round trip', async () => {
  const inv = await design({ payTo: JO, payAmount: '1400', billTo: '=HYPERLINK("x")' });
  const text = invoiceText(inv);
  assert.match(text, /Invoice 2026-001/);
  assert.match(text, /Flyers: 2\.5 x 40\.10 = 100\.25 USD/);
  assert.match(text, /Total: 350\.25 USD/);
  assert.match(text, /Pay 1400 KOIN with this link: https:\/\/koinos-tools\.pages\.dev\/pay-links\/\?/);
  const csv = invoicesCsv([inv], new Map(), NOW);
  assert.match(csv.split('\n')[1], /^2026-001,"'=HYPERLINK\(""x""\)",2026-12-11,2026-12-20,350\.25,USD,Not paid yet,1400,$/);
  const file = listFile([inv, markPaid(await design({ number: '2' }, ids[1]), { now: NOW })], NOW);
  const back = await readList(file);
  assert.equal(back.dropped, 0);
  assert.deepEqual(back.invoices[0], inv);
  assert.equal(back.invoices[1].paid.how, 'hand');
});

test('readList: damaged files refused, bad entries and doubles dropped, links made again', async () => {
  await assert.rejects(readList('nope'), /not an invoice list/);
  await assert.rejects(readList('{"format":"other","invoices":[]}'), /not an invoice list/);
  assert.deepEqual(await readList(''), { invoices: [], dropped: 0 });
  const inv = await design({ payTo: JO, payAmount: '5' });
  const evil = { ...inv, pay: { ...inv.pay, link: 'https://evil.example/pay?to=1x' } };
  const r = await readList(JSON.stringify({ format: 'koinos-invoices/1', invoices: [evil, inv, { id: 'bad' }, { ...inv, id: ids[1], items: [] }] }));
  assert.equal(r.invoices.length, 1);
  assert.equal(r.dropped, 3);
  assert.ok(r.invoices[0].pay.link.startsWith('https://koinos-tools.pages.dev/pay-links/?'), 'never the link from the file');
});

test('nextNumber follows the newest invoice', () => {
  assert.equal(nextNumber([], NOW), '2026-001');
  assert.equal(nextNumber([{ number: '2026-009' }], NOW), '2026-010');
  assert.equal(nextNumber([{ number: 'INV7' }], NOW), 'INV8');
  assert.equal(nextNumber([{ number: 'cash' }], NOW), '2026-001');
  assert.equal(nextNumber([{ number: '2026-001' }, { number: '2026-003' }, { number: '2026-002' }], NOW), '2026-004', 'never a number already used');
  assert.equal(nextNumber([{ number: 'cash' }, { number: '2026-001' }], NOW), '2026-002');
});

test('upgrades: money still waiting per currency, a reminder to copy, copy an old invoice', async () => {
  const { copyOf, reminderText, waitingTotals } = await import('../src/invoice-tracker.js');
  const a = await design({ payTo: JO, payAmount: '10' }, ids[0]);
  const b = await design({ number: '2026-002', currency: 'EUR', items: [{ what: 'x', price: '5' }] }, ids[1]);
  const c = markPaid(await design({ number: '2026-003' }, ids[2]), { now: NOW });
  assert.deepEqual(waitingTotals([a, b, c], new Map(), NOW).map((w) => [w.currency, moneyText(w.raw)]), [['USD', '350.25'], ['EUR', '5.00']]);
  assert.deepEqual(waitingTotals([a], new Map([[ids[0], { status: 'paid' }]]), NOW), []);
  const late = reminderText(a, new Date('2026-12-25T00:00:00Z'));
  assert.match(late, /^Hi Sam's Bakery,\n\nA friendly reminder about invoice 2026-001 for 350\.25 USD, which was due on 2026-12-20\./);
  assert.match(late, /You can pay 10 KOIN with this link: https:\/\/koinos-tools\.pages\.dev\/pay-links\/\?/);
  assert.match(late, /Thank you!\nJo Designs$/);
  assert.match(reminderText(b, NOW), /due on 2026-12-20\./);
  const copy = copyOf(a, [b, a], NOW);
  assert.deepEqual([copy.number, copy.issued, copy.due, copy.billTo, copy.items.length, copy.payTo], ['2026-003', '2026-12-11', '', 'Sam\'s Bakery', 2, JO]);
  const koin = await design({ currency: 'KOIN', payTo: JO, items: [{ what: 'x', price: '100' }] }, ids[1]);
  assert.equal(koin.pay.amount, '100');
  const again = copyOf(koin, [koin], NOW);
  again.items[0].price = '50';
  assert.equal((await design(again, ids[2])).pay.amount, '50', 'a copied KOIN invoice asks for its own total, not the old one');
  copy.items[0].what = 'changed';
  assert.equal(a.items[0].what, 'Logo', 'the old invoice is untouched');
});

test('dates are the person\'s own day, not the UTC day (an evening in New York is not tomorrow)', () => {
  const evening = new Date(2026, 11, 31, 23, 30); // 11:30 PM local, wherever the test runs
  assert.equal(today(evening), '2026-12-31');
  assert.equal(nextNumber([], evening), '2026-001');
});

test('the KOIN part: clear words when half of it is missing; a KOIN invoice asks for its own total', async () => {
  await assert.rejects(design({ payTo: JO, payAmount: '' }), /Type the amount in KOIN/);
  await assert.rejects(design({ payAmount: '5' }), /Add your Koinos address/);
  await assert.rejects(design({ payTo: JO, payAmount: '0,5' }), /use a dot for decimals/);
  assert.equal((await design({ currency: 'KOIN', payTo: JO })).pay.amount, '350.25');
});
