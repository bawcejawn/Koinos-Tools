import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAllHolders } from '../src/holders.js';

const sleep = async () => {};

test('balances the node did not answer are read again until all are in', async () => {
  const progress = { failed: [], balances: {} };
  const calls = [];
  const read = async (url, p, opts) => {
    calls.push(opts.maxEntries);
    if (calls.length === 1) { p.failed = ['a', 'b']; p.balances.c = '1'; }
    else if (calls.length === 2) { p.failed = ['b']; p.balances.a = '2'; }
    else { p.failed = []; p.balances.b = '3'; }
  };
  await readAllHolders('http://x', progress, { read, sleep, maxEntries: 100 });
  assert.deepEqual(calls, [100, 0, 0], 'later reads only retry balances, no more history');
  assert.deepEqual(Object.keys(progress.balances).sort(), ['a', 'b', 'c']);
});

test('a list with balances still missing is refused, never used short', async () => {
  const progress = { failed: [], balances: {} };
  let calls = 0;
  const read = async (url, p) => { calls += 1; p.failed = ['a']; };
  await assert.rejects(readAllHolders('http://x', progress, { read, sleep, tries: 3 }), /did not answer for 1 holder balance/);
  assert.equal(calls, 3);
});

test('Stop never leaves a partial list: it says it stopped, not that the node failed', async () => {
  const controller = new AbortController();
  let calls = 0;
  const read = async (url, p) => { calls += 1; p.failed = ['a']; controller.abort(); };
  await assert.rejects(readAllHolders('http://x', { failed: [], balances: {} }, { read, sleep, signal: controller.signal }), /stopped before the list was finished/);
  assert.equal(calls, 1);
  const c2 = new AbortController();
  const clean = async () => { c2.abort(); };
  await assert.rejects(readAllHolders('http://x', { failed: [], balances: {} }, { read: clean, sleep, signal: c2.signal }), /stopped/);
});

test('the pause between tries ends at once on Stop', async () => {
  const controller = new AbortController();
  const read = async (url, p) => { p.failed = ['a']; setTimeout(() => controller.abort(), 10); };
  const t0 = Date.now();
  await assert.rejects(readAllHolders('http://x', { failed: [], balances: {} }, { read, pauseMs: 60_000, signal: controller.signal }), /stopped/);
  assert.ok(Date.now() - t0 < 5000);
});
