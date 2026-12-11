// Holder snapshot at a block (item 88): replaying the token's events up to a past block, finding the block by binary
// search, carrying on after a stop, and refusing tokens whose balances move without events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { validateFile } from '../src/holders.js';
import { applyEntry, eventChanges, lastEntryAtBlock, newSnapshot, replay, snapshotCsv, snapshotDone, snapshotFile } from '../src/snapshot.js';
import { runSnapshot } from '../src/cli.js';
import { chain, randomAddress } from './fake-node.js';

const ev = (token, name, fields) => ({ source: token, name, data: bytesToBase64url(encodeMessage(fields)) });
const transfer = (token, from, to, v) => ev(token, 'token.transfer_event', [[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]]);
const mint = (token, to, v) => ev(token, 'koinos.contracts.token.mint_event', [[1, base58Decode(to)], [2, BigInt(v)]]);
const burn = (token, from, v) => ev(token, 'token.burn_event', [[1, base58Decode(from)], [2, BigInt(v)]]);

test('events: transfer, mint and burn as balance changes; other tokens and other events ignored', () => {
  const [t, a, b] = [randomAddress(), randomAddress(), randomAddress()];
  assert.deepEqual(eventChanges(transfer(t, a, b, 5), t), [{ address: a, delta: -5n }, { address: b, delta: 5n }]);
  assert.deepEqual(eventChanges(mint(t, a, 7), t), [{ address: a, delta: 7n }]);
  assert.deepEqual(eventChanges(burn(t, a, 2), t), [{ address: a, delta: -2n }]);
  assert.deepEqual(eventChanges(transfer(randomAddress(), a, b, 5), t), []);
  assert.deepEqual(eventChanges({ source: t, name: 'token.approve_event', data: '' }, t), []);
  assert.equal(eventChanges({ source: t, name: 'token.transfer_event', data: 'AAAA' }, t), null);
  const balances = {};
  applyEntry(balances, { trx: { receipt: { events: [mint(t, a, 10), transfer(t, a, b, 4)] } } }, t);
  applyEntry(balances, { trx: { receipt: { reverted: true, events: [transfer(t, a, b, 6)] } } }, t);
  assert.deepEqual(balances, { [a]: '6', [b]: '4' });
  applyEntry(balances, { trx: { receipt: { events: [transfer(t, b, a, 4)] } } }, t);
  assert.deepEqual(balances, { [a]: '10' }, 'an empty balance is dropped');
  assert.throws(() => applyEntry(balances, { trx: { receipt: { events: [burn(t, b, 1)] } } }, t), /less than nothing/);
  assert.throws(() => applyEntry(balances, { seq_num: '3', trx: { receipt: { events: [{ source: t, name: 'token.mint_event', data: '_w' }] } } }, t), /can't read/);
});

test('the snapshot at a block: binary search finds the last entry, only those events count', async () => {
  const [t, a, b, c] = [randomAddress(), randomAddress(), randomAddress(), randomAddress()];
  const moves = [
    [100, [mint(t, a, 1000)]],
    [150, [transfer(t, a, b, 300)]],
    [150, [transfer(t, a, c, 100)]],
    [200, [transfer(t, b, c, 50)], true], // reverted: nothing moves
    [250, [burn(t, a, 100)]],
    [400, [transfer(t, a, b, 500)]],
  ];
  const node = chain(t, moves);
  const o = { fetchFn: node.fetchFn };
  assert.equal(await lastEntryAtBlock('https://n.test', t, 99, moves.length, o), -1);
  assert.equal(await lastEntryAtBlock('https://n.test', t, 150, moves.length, o), 2);
  assert.equal(await lastEntryAtBlock('https://n.test', t, 399, moves.length, o), 4);
  assert.equal(await lastEntryAtBlock('https://n.test', t, 10_000, moves.length, o), 5);
  await assert.rejects(lastEntryAtBlock('https://n.test', t, 0, moves.length, o), /whole number/);

  const p = newSnapshot(t, 300, 4);
  await replay('https://n.test', p, { options: o });
  assert.ok(snapshotDone(p));
  const file = snapshotFile(p, { symbol: 'TST', name: 'Test', decimals: 2 }, { chainId: 'x', readAt: '2026-12-11T00:00:00Z' });
  assert.deepEqual(validateFile(file), []);
  assert.equal(file.atBlock, 300);
  assert.deepEqual(file.holders, [{ address: a, balance: '500' }, { address: b, balance: '300' }, { address: c, balance: '100' }].sort((x, y) => Number(y.balance) - Number(x.balance)));
  assert.equal(file.totalSupply, '900');
  assert.equal(snapshotCsv(file).split('\r\n')[1], `${a},5,500`);

  const empty = newSnapshot(t, 50, -1);
  await replay('https://n.test', empty, { options: o });
  assert.equal(snapshotFile(empty, {}).holderCount, 0);
});

test('the command line: stops and carries on, writes JSON and CSV, checks the newest balances against the token', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'snapshot-cli-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const [tk, a, b] = [randomAddress(), randomAddress(), randomAddress()];
  const moves = Array.from({ length: 1200 }, (_, i) => [1000 + i, [i === 0 ? mint(tk, a, 1_000_000) : transfer(tk, a, b, 1)]]);
  const right = chain(tk, moves, { [a]: 1_000_000n - 1199n, [b]: 1199n });
  const controller = new AbortController();
  let pages = 0;
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === 'account_history.get_account_history' && body.params.limit > 1 && ++pages === 2) controller.abort();
    return right.fetchFn(url, init);
  };
  const first = await runSnapshot({ token: tk, block: 5000, node: 'https://n.test', out, fetchFn, signal: controller.signal, log: () => {} });
  assert.equal(first.done, false);
  const lines = [];
  const r = await runSnapshot({ token: tk, block: 5000, node: 'https://n.test', out, fetchFn: right.fetchFn, log: (l) => lines.push(l) });
  assert.equal(r.done, true);
  assert.ok(lines.some((l) => /Carrying on/.test(l)));
  assert.ok(lines.some((l) => /balances match the token now/.test(l)), lines.join('\n'));
  const file = JSON.parse(readFileSync(join(out, `${tk}-at-5000.json`), 'utf8'));
  assert.equal(file.checked.mismatches.length, 0);
  assert.equal(file.holders.find((h) => h.address === b).balance, '1199');
  assert.ok(existsSync(join(out, `${tk}-at-5000.csv`)));

  // A token whose balance_of disagrees with its own events: the snapshot warns.
  const wrong = chain(tk, moves, { [a]: 1n, [b]: 1199n });
  const warn = [];
  const w = await runSnapshot({ token: tk, block: 5000, node: 'https://n.test', out, fresh: true, fetchFn: wrong.fetchFn, log: (l) => warn.push(l) });
  assert.equal(w.file.checked.mismatches.length, 1);
  assert.ok(warn.some((l) => /Do not use this snapshot/.test(l)));

  // An older block is not checked against now (things happened after it).
  const old = await runSnapshot({ token: tk, block: 1100, node: 'https://n.test', out, fetchFn: right.fetchFn, log: () => {} });
  assert.equal(old.file.checked, undefined);
  assert.equal(old.file.holders.find((h) => h.address === b).balance, '100');

  await assert.rejects(runSnapshot({ token: tk, block: 0, out }), /block height/);
  await assert.rejects(runSnapshot({ token: 'nope', block: 5, out }), /not a Koinos address/);
});
