// Pay me links: links, amounts, notes, and finding a payment in the payee's history (pretend node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { argsBase64, encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addressBytes } from '../../upgrade-transparency/src/upgrades.js';
import {
  KOIN, LIMITS, checkPayee, checkRequest, cleanNote, findPayment, formatAmount, memoFor, newRequestId, parseAmount, paymentsIn,
  readRequestLink, readRequestToken, readTransferArgs, requestLink,
} from '../src/request.js';
import { readEntry } from '../../wallet-history/src/history.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const SAM = addressFrom('pay-sam');
const JO = addressFrom('pay-jo');
const MIA = addressFrom('pay-mia');
const OTHER_TOKEN = addressFrom('pay-token');
const ID = 'AbCdEfGh1234';
const E8 = 100000000n;
const enc = (t) => new TextEncoder().encode(t);
import { payEntry, transferArgs, txEntry } from './helpers.js';

function historyNode(history, { chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', names = {}, token = { symbol: 'KOIN', name: 'Koin', decimals: 8 } } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'chain.get_chain_id') result = { chain_id: chainId };
    else if (method === 'account_history.get_account_history') {
      const list = [...(history[params.address] ?? [])].sort((a, b) => Number(b.seq_num) - Number(a.seq_num));
      const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
      result = { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
    } else if (method === 'chain.read_contract') {
      const e = params.entry_point;
      if (e === 0xb76a7ca1) result = { result: argsBase64(encodeMessage([[1, enc(token.symbol)]])) };
      else if (e === 0x82a3537f) result = { result: argsBase64(encodeMessage([[1, enc(token.name)]])) };
      else if (e === 0xee80fd2f) result = { result: argsBase64(encodeMessage([[1, BigInt(token.decimals)]])) };
      else {
        // Nicknames get_address: answer from `names`.
        const name = Object.keys(names).find((n) => Buffer.from(params.args, 'base64').toString('latin1').includes(n));
        result = name ? { result: argsBase64(encodeMessage([[1, await addressBytes(names[name])]])) } : {};
      }
    } else throw new Error(method);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  return { fetchFn, calls };
}

test('request ids are 12 base58 letters from the random source', () => {
  // Bytes 232-255 are skipped, so each letter is equally likely: 232 is skipped, 57 is the last letter.
  assert.equal(newRequestId((n) => new Uint8Array(n).fill(232).map((b, i) => (i % 2 ? 57 : b))), 'z'.repeat(12));
  const id = newRequestId();
  assert.match(id, /^[1-9A-HJ-NP-Za-km-z]{12}$/);
  assert.notEqual(newRequestId(), id);
  assert.equal(newRequestId((n) => new Uint8Array(n)), '111111111111');
  assert.equal(memoFor(ID), 'pay:AbCdEfGh1234');
});

test('amounts: typed text to raw units and back, with plain errors', () => {
  assert.equal(parseAmount('50', 8), 50n * E8);
  assert.equal(parseAmount('12.5', 8), 1_250_000_000n);
  assert.equal(parseAmount('1,000.00000001', 8), 100_000_000_001n);
  assert.equal(parseAmount('7', 0), 7n);
  assert.throws(() => parseAmount('0', 8), /more than 0/);
  assert.throws(() => parseAmount('0.000000001', 8), /8 decimal places/);
  assert.throws(() => parseAmount('-1', 8), /as a number/);
  assert.throws(() => parseAmount('1e5', 8), /as a number/);
  assert.throws(() => parseAmount('184467440737.09551616', 8), /too big/);
  assert.equal(formatAmount(1_250_000_000n, 8), '12.5');
  assert.equal(formatAmount(50n * E8, 8), '50');
  assert.equal(formatAmount(1n, 8), '0.00000001');
  assert.equal(formatAmount(7n, 0), '7');
});

test('an amount is checked before a link is made: blank, zero and decimal commas in plain words', async () => {
  const { typedAmount } = await import('../src/request.js');
  assert.equal(typedAmount(' 1,000.5 '), '1000.5');
  assert.equal(typedAmount('0.5'), '0.5');
  for (const bad of ['0', '0.00']) assert.throws(() => typedAmount(bad), /more than 0/, bad);
  for (const bad of ['', 'abc', '-5']) assert.throws(() => typedAmount(bad), /Type the amount as a number/, bad);
  for (const bad of ['0,5', '1,500']) assert.throws(() => typedAmount(bad), /Use a dot for decimals/, bad);
});

test('notes are one line of plain text, capped', () => {
  assert.equal(cleanNote('  Bread\n and\tbuns  '), 'Bread and buns');
  assert.equal(cleanNote('a‮b​c'), 'a b c');
  assert.equal(cleanNote('x'.repeat(500)).length, LIMITS.note);
  assert.equal(cleanNote('<img src=x>'), '<img src=x>', 'kept as text: the page shows it with textContent');
});

test('links round-trip, and damaged links are refused in plain words', async () => {
  const req = await checkRequest({ to: SAM, name: '@Sam-Bakery', amount: '50', note: 'Bread for Friday', id: ID });
  assert.equal(req.token, KOIN);
  assert.equal(req.name, 'sam-bakery');
  const link = requestLink(req);
  assert.equal(link, `https://koinos-tools.pages.dev/pay-links/?to=${SAM}&name=sam-bakery&amount=50&note=Bread+for+Friday&id=${ID}`);
  assert.deepEqual(await readRequestLink(new URL(link).search), req);
  const other = await checkRequest({ to: SAM, token: OTHER_TOKEN, amount: '1.5', id: ID });
  assert.match(requestLink(other, 'http://127.0.0.1:8080/pay-links/#x'), new RegExp(`^http://127\\.0\\.0\\.1:8080/pay-links/\\?to=${SAM}&token=${OTHER_TOKEN}&amount=1\\.5&id=${ID}$`));
  assert.equal(await readRequestLink(''), null, 'no request in the link: the page opens on "make a link"');
  await assert.rejects(readRequestLink(`to=${SAM}&amount=5&id=short`), /request number/);
  await assert.rejects(readRequestLink(`to=${SAM.slice(0, -1)}X&amount=5&id=${ID}`), /typo/);
  await assert.rejects(readRequestLink(`to=hello&amount=5&id=${ID}`), /not a Koinos address/);
  await assert.rejects(readRequestLink(`to=${SAM}&amount=5e3&id=${ID}`), /not a plain number/);
  await assert.rejects(readRequestLink(`to=${SAM}&to=${JO}&amount=5&id=${ID}`), /appears twice/);
  await assert.rejects(readRequestLink(`to=${SAM}&amount=5&id=${ID}&name=a`), /not a valid name/);
  await assert.rejects(readRequestLink(`to=${SAM}&amount=5&id=${ID}&note=${'x'.repeat(400)}`), /too long/);
});

test('transfer arguments are read by hand, memo included', async () => {
  assert.deepEqual(readTransferArgs(await transferArgs(JO, SAM, 5n, 'pay:x')), { from: JO, to: SAM, value: 5n, memo: 'pay:x' });
  assert.equal(readTransferArgs(await transferArgs(JO, SAM, 5n)).memo, '');
  assert.equal(readTransferArgs('!!!'), null);
  assert.equal(readTransferArgs(argsBase64(encodeMessage([[3, 5n]]))), null, 'no addresses');
  const badUtf8 = argsBase64(encodeMessage([[1, await addressBytes(JO)], [2, await addressBytes(SAM)], [3, 5n], [4, Uint8Array.from([0xff, 0xfe])]]));
  assert.equal(readTransferArgs(badUtf8).memo, '');
});

test('a payment is found only with the right token, payee, memo, and a transaction that did not fail', async () => {
  const want = { token: KOIN, payee: SAM, memo: memoFor(ID) };
  const read = async (opts) => paymentsIn(readEntry(await payEntry(1, opts)), want);
  assert.deepEqual(await read({}), [{ from: JO, sent: 50n * E8, arrived: 50n * E8, txId: `0x1220${'1'.padStart(64, '0')}` }]);
  assert.deepEqual(await read({ memo: 'pay:Other1234567' }), []);
  assert.deepEqual(await read({ memo: null }), [], 'no memo');
  assert.deepEqual(await read({ to: MIA }), []);
  assert.deepEqual(await read({ token: OTHER_TOKEN }), []);
  assert.deepEqual(await read({ reverted: true }), []);
  assert.equal((await read({ arrived: 45n * E8 }))[0].arrived, 45n * E8, 'a taxed token: what arrived counts');
  assert.equal((await read({ eventName: 'token.transfer' }))[0].arrived, 50n * E8, 'older event name');
});

test('findPayment: unpaid, part paid, paid; pages through the history; read calls only', async () => {
  const req = await checkRequest({ to: SAM, amount: '50', id: ID });
  const other = await Promise.all(Array.from({ length: 150 }, (_, i) => payEntry(i + 10, { memo: 'pay:Someone12345', value: 1n })));
  let node = historyNode({ [SAM]: other });
  let r = await findPayment('https://api.koinos.io', req, 50n * E8, { fetchFn: node.fetchFn });
  assert.deepEqual([r.status, r.paid, r.searched, r.complete], ['unpaid', 0n, 150, true]);
  assert.ok(node.calls.every((c) => c.method === 'account_history.get_account_history'));
  node = historyNode({ [SAM]: [await payEntry(1, { value: 20n * E8 }), ...other] });
  r = await findPayment('https://api.koinos.io', req, 50n * E8, { fetchFn: node.fetchFn });
  assert.deepEqual([r.status, r.paid], ['part', 20n * E8], 'the oldest entry is found on the second page');
  node = historyNode({ [SAM]: [await payEntry(1, { value: 20n * E8 }), await payEntry(500, { from: MIA, value: 30n * E8 }), ...other] });
  r = await findPayment('https://api.koinos.io', req, 50n * E8, { fetchFn: node.fetchFn });
  assert.equal(r.status, 'paid');
  assert.deepEqual(r.payments.map((p) => p.from), [MIA, JO]);
  r = await findPayment('https://api.koinos.io', req, 50n * E8, { fetchFn: node.fetchFn, maxEntries: 50 });
  assert.deepEqual([r.status, r.searched, r.complete], ['part', 50, false], 'only the newest entries when limited');
});

test('payee: a moved @name is caught, the link address is kept', async () => {
  const req = await checkRequest({ to: SAM, name: 'sam-bakery', amount: '5', id: ID });
  let node = historyNode({}, { names: { 'sam-bakery': SAM } });
  assert.deepEqual(await checkPayee('https://api.koinos.io', req, { fetchFn: node.fetchFn }), { address: SAM, name: 'sam-bakery', nameNow: SAM, nameMoved: false });
  node = historyNode({}, { names: { 'sam-bakery': MIA } });
  const moved = await checkPayee('https://api.koinos.io', req, { fetchFn: node.fetchFn });
  assert.equal(moved.nameMoved, true);
  assert.equal(moved.address, SAM);
  const local = await checkPayee('http://127.0.0.1:8280', req, { chainId: 'local', fetchFn: node.fetchFn });
  assert.equal(local.nameNow, null, 'names are looked up on mainnet only');
});

test('the token is read from the chain, and the amount checked against its decimals', async () => {
  const req = await checkRequest({ to: SAM, amount: '12.5', id: ID });
  const node = historyNode({});
  const t = await readRequestToken('https://api.koinos.io', req, { fetchFn: node.fetchFn });
  assert.deepEqual([t.symbol, t.decimals, t.raw], ['KOIN', 8, 1_250_000_000n]);
  const zero = historyNode({}, { token: { symbol: 'PTS', name: 'Points', decimals: 0 } });
  await assert.rejects(readRequestToken('https://api.koinos.io', req, { fetchFn: zero.fetchFn }), /0 decimal places/);
});

test('review fixes: one delivery never counts twice, repeated fields are refused, the payee cannot pay itself', async () => {
  const want = { token: KOIN, payee: SAM, memo: memoFor(ID) };
  const B = addressFrom('pay-b');
  const read = async (opts, w = want) => paymentsIn(readEntry(await txEntry(1, opts)), w);
  const memo = memoFor(ID);
  // A real 100 to the payee, plus a call that names the payee first and B last (the token pays B).
  const twoTo = argsBase64(encodeMessage([[1, await addressBytes(JO)], [2, await addressBytes(SAM)], [2, await addressBytes(B)], [3, 100n], [4, enc(memo)]]));
  assert.equal(readTransferArgs(twoTo), null, 'a repeated field is refused');
  let found = await read({ calls: [{ from: JO, to: SAM, value: 100n, memo }, { args: twoTo }], events: [{ from: JO, to: SAM, value: 100n }, { from: JO, to: B, value: 100n }] });
  assert.deepEqual(found.map((p) => p.arrived), [100n]);
  // Two honest-looking calls with the same memo but only one delivery: the second gets nothing.
  found = await read({ calls: [{ from: JO, to: SAM, value: 100n, memo }, { from: JO, to: SAM, value: 100n, memo }], events: [{ from: JO, to: SAM, value: 100n }] });
  assert.deepEqual(found.map((p) => p.arrived), [100n, 0n]);
  // One delivery, two requests: the first call in the transaction takes it.
  const otherMemo = memoFor('Zz9Zz9Zz9Zz9');
  const both = { calls: [{ from: JO, to: SAM, value: 100n, memo: otherMemo }, { from: JO, to: SAM, value: 100n, memo }], events: [{ from: JO, to: SAM, value: 100n }] };
  assert.deepEqual((await read(both)).map((p) => p.arrived), [0n]);
  assert.deepEqual((await read(both, { ...want, memo: otherMemo })).map((p) => p.arrived), [100n]);
  // The payee paying itself does not count.
  assert.deepEqual(await read({ calls: [{ from: SAM, to: SAM, value: 100n, memo }], events: [{ from: SAM, to: SAM, value: 100n }] }), []);
  // A tax taken back out of the payee in the same transaction is taken off.
  found = await read({ calls: [{ from: JO, to: SAM, value: 100n, memo }], events: [{ from: JO, to: SAM, value: 100n }, { from: SAM, to: B, value: 5n }] });
  assert.deepEqual(found.map((p) => p.arrived), [95n]);
  // Events from another token are ignored.
  found = await read({ calls: [{ from: JO, to: SAM, value: 100n, memo }], events: [{ from: JO, to: SAM, value: 100n, source: OTHER_TOKEN }] });
  assert.deepEqual(found.map((p) => p.arrived), [0n]);
});

test('review fixes: token names are one short plain line; a token calling itself KOIN is flagged', async () => {
  const req = await checkRequest({ to: SAM, amount: '1', id: ID, token: OTHER_TOKEN });
  const node = historyNode({}, { token: { symbol: '\u202eKOIN\u200b', name: `Real ${'x'.repeat(200)}\nKoin`, decimals: 8 } });
  const t = await readRequestToken('https://api.koinos.io', req, { fetchFn: node.fetchFn });
  assert.equal(t.symbol, 'KOIN');
  assert.ok(t.name.length <= LIMITS.tokenName && !/\n/.test(t.name));
  assert.equal(t.fakeKoin, true);
  const real = await readRequestToken('https://api.koinos.io', await checkRequest({ to: SAM, amount: '1', id: ID }), { fetchFn: historyNode({}).fetchFn });
  assert.equal(real.fakeKoin, false);
});

test('receipts: only for a paid request; amounts, payers, transactions and the check link', async () => {
  const { receiptFor, receiptText } = await import('../src/receipt.js');
  const req = { id: 'AbCdEfGh1234', to: '1Payee', name: 'sam', note: 'Two loaves' };
  const token = { symbol: 'KOIN', decimals: 8 };
  const result = { status: 'paid', paid: 5n * 10n ** 8n, payments: [{ from: '1Jo', arrived: 3n * 10n ** 8n, txId: '0x1220aa' }, { from: '1Jo', arrived: 2n * 10n ** 8n, txId: '0x1220bb' }] };
  assert.throws(() => receiptFor({ req, token, result: { ...result, status: 'part' }, link: 'x' }), /only made once the request is paid/);
  const r = receiptFor({ req, token, result, link: 'https://koinos-tools.pages.dev/pay-links/?to=1Payee', now: new Date('2026-12-11T10:00:00Z') });
  assert.equal(r.amount, '5');
  assert.deepEqual(r.payments.map((p) => [p.amount, p.txId]), [['3', '0x1220aa'], ['2', '0x1220bb']]);
  const text = receiptText(r);
  assert.match(text, /^Receipt AbCdEfGh1234\nPaid: 5 KOIN\nTo: 1Payee \(@sam\)\nFor: Two loaves\n/);
  assert.match(text, /From 1Jo: 3 KOIN, transaction 0x1220aa/);
  const dated = receiptFor({ req, token, result: { ...result, payments: [{ ...result.payments[0], time: Date.UTC(2026, 11, 9, 8, 5) }] }, link: 'x' });
  assert.equal(dated.payments[0].when, '2026-12-09 08:05 UTC', 'the day it was paid, not only the day it was checked');
  assert.match(receiptText(dated), /2026-12-09 08:05 UTC, from 1Jo: 3 KOIN/);
  assert.match(text, /Checked on chain: 2026-12-11\nAnyone can check it again: https:\/\/koinos-tools\.pages\.dev\/pay-links\/\?to=1Payee$/);
});

test('AB-145: a pay link note loses bidi isolates and blank letters', async () => {
  const { cleanNote } = await import('../src/request.js');
  assert.equal(cleanNote('Rent⁦ forㅤ May⁩­'), 'Rent for May');
});
