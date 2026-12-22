// The holders reader against a stand-in node: finds every holder, reads a long history a part at
// a time, carries on later, picks up new activity, and does the math exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  READ_METHODS, checkProgress, concentrationWords, entriesRead, formatAmount, formatShare, isComplete, newProgress, oldestReadTime, readMore, readToken, rpc, share, summarize, toFile, touchedAccounts, validateFile,
} from '../src/holders.js';
import { fakeNode, randomAddress } from './fake-node.js';
import { ENTRY_POINTS } from '../src/holders.js';

const URL_ = 'https://node.test';

// A token with `n` holders: holder i got (i + 1) * 100 tokens minted, then some moves.
function setup(n = 30, extraMoves = 0) {
  const token = randomAddress();
  const holders = Array.from({ length: n }, randomAddress);
  const balances = {};
  const history = [];
  holders.forEach((a, i) => {
    balances[a] = BigInt(i + 1) * 100n;
    history.push([null, a]);
  });
  for (let i = 0; i < extraMoves; i += 1) history.push([holders[i % n], holders[(i + 1) % n]]); // balances unchanged by design
  const supply = Object.values(balances).reduce((s, b) => s + b, 0n);
  return { token, holders, balances, history, supply };
}

test('only read methods can be called', async () => {
  for (const m of READ_METHODS) assert.doesNotMatch(m, /submit|send|sign|write|upload/i);
  await assert.rejects(rpc(URL_, 'chain.submit_transaction', {}, { fetchFn: async () => assert.fail('must not call') }), /not a read call/);
});

test('reads token details, and refuses an address that is not a token', async () => {
  const s = setup(3);
  const node = fakeNode({ ...s, supply: s.supply });
  const info = await readToken(URL_, s.token, { fetchFn: node.fetchFn });
  assert.deepEqual(info, { symbol: 'TST', name: 'Test token', decimals: 8, totalSupply: s.supply });
  await assert.rejects(readToken(URL_, randomAddress(), { fetchFn: node.fetchFn }), /did not answer as a token/);
  await assert.rejects(readToken(URL_, '1notanaddress', { fetchFn: node.fetchFn }), /not a Koinos address/);
});

test('a token that refuses total_supply to a read (the old KOIN contract on mainnet) is still a token', async () => {
  const s = setup(3);
  const node = fakeNode({ ...s, symbol: 'KOIN', name: 'Koin', supply: 'refused' });
  const info = await readToken(URL_, s.token, { fetchFn: node.fetchFn });
  assert.deepEqual(info, { symbol: 'KOIN', name: 'Koin', decimals: 8, totalSupply: null });
  // With no name and no symbol either, it is not a token.
  const bare = fakeNode({ ...s, symbol: '', name: '', supply: 'refused' });
  await assert.rejects(readToken(URL_, s.token, { fetchFn: bare.fetchFn }), /did not answer as a token \(.*cannot access system space\)/);
});

test('touchedAccounts keeps only accounts the token itself touched', () => {
  const token = randomAddress();
  const a = randomAddress();
  const b = randomAddress();
  const other = randomAddress();
  const values = [
    { trx: { receipt: { events: [{ source: token, impacted: [a, token] }, { source: other, impacted: [b] }] } } },
    { block: { receipt: { events: [{ source: token, impacted: [b, 'not-an-address', '<script>'] }] } } },
    {},
  ];
  assert.deepEqual([...touchedAccounts(values, token)].sort(), [a, b].sort());
});

test('a short history is read whole: every holder, exact balances, complete', async () => {
  const s = setup(30);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token, 'test-chain');
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  assert.equal(isComplete(p), true);
  assert.equal(entriesRead(p), 30);
  const sum = summarize(p, { symbol: 'TST', name: 'Test token', decimals: 8, totalSupply: s.supply });
  assert.equal(sum.holderCount, 30);
  assert.equal(sum.complete, true);
  assert.equal(sum.heldTotal, s.supply.toString());
  assert.equal(sum.heldShare, 1);
  assert.equal(sum.holders[0].address, s.holders[29]);
  assert.equal(sum.holders[0].balance, '3000');
});

test('a long history is read a part at a time, newest first, then carries on to the end', async () => {
  const s = setup(40, 1200); // 1240 entries: more than 2 pages
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  const first = await readMore(URL_, p, { maxEntries: 500, options: { fetchFn: node.fetchFn } });
  assert.equal(first.olderEntries, 500);
  assert.equal(isComplete(p), false);
  assert.equal(entriesRead(p), 500);
  // Saved and loaded again, as the command line does between runs.
  const saved = checkProgress(JSON.parse(JSON.stringify(p)), s.token);
  await readMore(URL_, saved, { options: { fetchFn: node.fetchFn } });
  assert.equal(isComplete(saved), true);
  assert.equal(entriesRead(saved), 1240);
  assert.equal(Object.keys(saved.balances).length, 40);
});

test('new activity since the last reading is picked up, and emptied accounts drop out', async () => {
  const s = setup(5);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  const newcomer = randomAddress();
  // holder 0 sends everything to a new account
  node.state.balances[newcomer] = node.state.balances[s.holders[0]];
  node.state.balances[s.holders[0]] = 0n;
  node.move(s.holders[0], newcomer);
  const r = await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  assert.equal(r.newEntries, 1);
  assert.equal(p.balances[s.holders[0]], undefined);
  assert.equal(p.balances[newcomer], '100');
  assert.equal(isComplete(p), true);
});

test('a balance that fails to read is tried again next time', async () => {
  const s = setup(4);
  const node = fakeNode({ ...s, supply: s.supply, failBalanceOnce: new Set([s.holders[2]]) });
  const p = newProgress(s.token);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  assert.deepEqual(p.failed, [s.holders[2]]);
  assert.equal(p.balances[s.holders[2]], undefined);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  assert.deepEqual(p.failed, []);
  assert.equal(p.balances[s.holders[2]], '300');
});

test('stopping early keeps what was read', async () => {
  const s = setup(10, 2000);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  const controller = new AbortController();
  let pages = 0;
  const counting = async (url, init) => {
    if (JSON.parse(init.body).method === 'account_history.get_account_history' && ++pages === 3) controller.abort();
    return node.fetchFn(url, init);
  };
  await readMore(URL_, p, { signal: controller.signal, options: { fetchFn: counting } });
  assert.equal(isComplete(p), false);
  assert.ok(entriesRead(p) > 0 && entriesRead(p) < 2010);
});

test('an empty token history is complete with no holders', async () => {
  const token = randomAddress();
  const node = fakeNode({ token, supply: 0n });
  const p = newProgress(token);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  const sum = summarize(p, { symbol: 'TST', name: '', decimals: 0, totalSupply: 0n });
  assert.equal(sum.complete, true);
  assert.equal(sum.holderCount, 0);
  assert.equal(concentrationWords(sum), 'No holders found yet.');
});

test('a node that knows less history than the saved progress is refused', async () => {
  const s = setup(5);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  p.top += 10;
  await assert.rejects(readMore(URL_, p, { options: { fetchFn: node.fetchFn } }), /knows less history/);
});

test('the oldest entry read gives the "active since" date', async () => {
  const s = setup(3, 600);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  await readMore(URL_, p, { maxEntries: 100, options: { fetchFn: node.fetchFn } });
  assert.equal(await oldestReadTime(URL_, p, { fetchFn: node.fetchFn }), 1700000000000);
  assert.equal(await oldestReadTime(URL_, newProgress(s.token)), null);
});

test('checkProgress refuses a file for another token or with bad numbers', () => {
  const token = randomAddress();
  const p = newProgress(token);
  assert.throws(() => checkProgress(p, randomAddress()), /does not fit/);
  assert.throws(() => checkProgress({ ...p, balances: { [randomAddress()]: '-5' } }, token), /bad balance/);
  assert.throws(() => checkProgress({ ...p, balances: { '<b>': '5' } }, token), /bad balance/);
  assert.throws(() => checkProgress({ ...p, lo: -1 }, token), /does not fit/);
  assert.throws(() => checkProgress(null, token), /does not fit/);
  assert.deepEqual(checkProgress({ ...p, failed: ['x', token] }, token).failed, [token]);
});

test('concentration math: shares of supply, and how few hold half', () => {
  const token = randomAddress();
  const [a, b, c, d] = [randomAddress(), randomAddress(), randomAddress(), randomAddress()];
  const p = { ...newProgress(token), hi: 0, lo: 0, top: 4, balances: { [a]: '600', [b]: '200', [c]: '100', [d]: '100' } };
  const sum = summarize(p, { symbol: 'X', name: 'X', decimals: 2, totalSupply: 1000n });
  assert.equal(sum.concentration.top1, 0.6);
  assert.equal(sum.concentration.top10, 1);
  assert.equal(sum.concentration.toHalf, 1);
  assert.match(concentrationWords(sum), /one account holds more than half/);
  // Exactly half is not "more than half".
  const even = summarize({ ...p, balances: { [a]: '500', [b]: '500' } }, { decimals: 0, totalSupply: 1000n });
  assert.equal(even.concentration.toHalf, 2);
  // Found holders below half the supply (a partial reading): no "toHalf".
  const partial = summarize({ ...p, hi: 2, balances: { [a]: '100' } }, { decimals: 0, totalSupply: 1000n });
  assert.equal(partial.concentration.toHalf, null);
  assert.equal(partial.complete, false);
  assert.match(concentrationWords(partial), /Not enough read yet/);
  // Huge numbers stay exact.
  const big = 2n ** 64n - 1n;
  assert.equal(share(big / 2n, big), 0.5);
  // Ties sort by address, so the order never changes between runs.
  const tie = summarize({ ...p, balances: { [b]: '5', [a]: '5' } }, { decimals: 0, totalSupply: 10n });
  assert.deepEqual(tie.holders.map((h) => h.address), [a, b].sort());
});

test('formatAmount and formatShare', () => {
  assert.equal(formatAmount(150000000n, 8), '1.5');
  assert.equal(formatAmount(123456700000000n, 8), '1,234,567');
  assert.equal(formatAmount('0', 8), '0');
  assert.equal(formatAmount(1n, 8), '<0.0001');
  assert.equal(formatAmount(12345n, 0), '12,345');
  assert.equal(formatAmount(2n ** 64n - 1n, 8), '184,467,440,737.0955');
  assert.equal(formatShare(0), '0%');
  assert.equal(formatShare(0.00001), '<0.01%');
  assert.equal(formatShare(0.05), '5.00%');
  assert.equal(formatShare(0.5), '50.0%');
});

test('the published file follows the standard and validateFile catches mistakes', async () => {
  const s = setup(12);
  const node = fakeNode({ ...s, supply: s.supply });
  const p = newProgress(s.token);
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  const file = toFile(summarize(p, { symbol: 'TST', name: 'T', decimals: 8, totalSupply: s.supply }, { top: 5 }), { chainId: 'c', readAt: '2026-12-05T00:00:00Z' });
  assert.deepEqual(validateFile(file), []);
  assert.equal(file.holders.length, 5);
  assert.equal(file.holderCount, 12);
  assert.equal(file.activeSince, null);
  const bad = structuredClone(file);
  bad.holders.reverse();
  bad.holders[0].balance = '0';
  bad.standard = 'x';
  bad.token = '<img>';
  const errors = validateFile(bad);
  assert.ok(errors.some((e) => /standard/.test(e)));
  assert.ok(errors.some((e) => /token must be/.test(e)));
  assert.ok(errors.some((e) => /above 0/.test(e)));
  assert.ok(errors.some((e) => /out of order/.test(e)));
});

test('UX fix 10: shares are "not enough read yet" until the holders found own 90% of the supply', () => {
  const token = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
  const partial = { ...newProgress(token), top: 100, hi: 50, lo: 0 }; // half the history read
  const a = randomAddress();
  const b = randomAddress();
  partial.balances = { [a]: '300', [b]: '200' };
  const little = summarize(partial, { symbol: 'X', name: 'X', decimals: 0, totalSupply: 10_000n });
  assert.equal(little.complete, false);
  assert.equal(little.enough, false);
  assert.match(concentrationWords(little), /Not enough read yet/);
  const most = summarize(partial, { symbol: 'X', name: 'X', decimals: 0, totalSupply: 520n });
  assert.equal(most.enough, true, '500 of 520 found is enough');
  partial.balances = { [a]: '9000', [b]: '200' };
  const whale = summarize(partial, { symbol: 'X', name: 'X', decimals: 0, totalSupply: 15_000n });
  assert.equal(whale.enough, false);
  assert.match(concentrationWords(whale), /^Concentrated|^Very concentrated/, 'a finding that stays true as more is read is still shown');
});

test('rankOf: a wallet\'s place among the holders found, or null', async () => {
  const { rankOf } = await import('../src/holders.js');
  const progress = { balances: { '1A': '500', '1B': '300', '1C': '0', '1D': '200' } };
  assert.deepEqual(rankOf(progress, { totalSupply: '2000' }, '1B'), { rank: 2, of: 3, balance: '300', share: 0.15 });
  assert.deepEqual(rankOf(progress, { totalSupply: null }, ' 1D '), { rank: 3, of: 3, balance: '200', share: 0.2 });
  assert.equal(rankOf(progress, { totalSupply: '2000' }, '1C'), null);
  assert.equal(rankOf(progress, { totalSupply: '2000' }, '1Z'), null);
});

test('a node that leaves history out never gives a "complete" list: an error, and what was read is kept', async () => {
  const s = setup(30);
  const node = fakeNode({ ...s, supply: s.supply });
  // Below entry 10 the node sends nothing.
  const holes = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'account_history.get_account_history' && Number(params.seq_num ?? 99) < 10) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: {} }) };
    const res = await node.fetchFn(url, init);
    const body = await res.json();
    if (method === 'account_history.get_account_history' && body.result?.values) body.result.values = body.result.values.filter((v) => Number(v.seq_num ?? 0) >= 10);
    return { ok: true, status: 200, json: async () => body };
  };
  const p = newProgress(s.token, 'test-chain');
  await assert.rejects(readMore(URL_, p, { options: { fetchFn: holes } }), /nothing for history entry 9, so the holder list would not be whole/);
  assert.equal(isComplete(p), false);
  assert.equal(entriesRead(p), 20, 'the part that was read stays');
  await readMore(URL_, p, { options: { fetchFn: node.fetchFn } });
  assert.equal(isComplete(p), true, 'another node finishes it');
});

test('decimals that could not be read are an error, never 0; a token that has none is 0', async () => {
  const s = setup(3);
  const node = fakeNode({ ...s, supply: s.supply });
  const without = (reply) => async (url, init) => {
    const { params } = JSON.parse(init.body);
    return params.entry_point === ENTRY_POINTS.decimals ? reply() : node.fetchFn(url, init);
  };
  await assert.rejects(readToken(URL_, s.token, { fetchFn: without(() => { throw new Error('fetch failed'); }) }), /decimals could not be read/);
  const none = await readToken(URL_, s.token, { fetchFn: without(() => ({ ok: true, status: 200, json: async () => ({ error: { message: 'unknown entry point' } }) })) });
  assert.equal(none.decimals, 0);
});
