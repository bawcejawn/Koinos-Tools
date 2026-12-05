// The command line: writes the holders file, saves progress, carries on, refuses bad input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { validateFile } from '../src/holders.js';
import { fakeNode, randomAddress } from './fake-node.js';

function token(n, moves = 0) {
  const t = randomAddress();
  const holders = Array.from({ length: n }, randomAddress);
  const balances = Object.fromEntries(holders.map((a, i) => [a, BigInt(i + 1)]));
  const history = holders.map((a) => [null, a]);
  for (let i = 0; i < moves; i += 1) history.push([holders[0], holders[1]]);
  return { token: t, holders, balances, history, supply: Object.values(balances).reduce((s, b) => s + b, 0n) };
}

test('reads all holders into a file, then a second run carries on from saved progress', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'holders-cli-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const s = token(7);
  const node = fakeNode({ ...s });
  const lines = [];
  const r = await run({ token: s.token, node: 'https://node.test', out, fetchFn: node.fetchFn, log: (l) => lines.push(l) });
  const file = JSON.parse(readFileSync(join(out, `${s.token}.json`), 'utf8'));
  assert.deepEqual(validateFile(file), []);
  assert.equal(file.holderCount, 7);
  assert.equal(file.complete, true);
  assert.equal(file.node, 'https://node.test');
  assert.ok(existsSync(join(out, `${s.token}.progress.json`)));
  assert.ok(lines.some((l) => /every holder/.test(l)));
  assert.equal(r.summary.holderCount, 7);
  const again = [];
  await run({ token: s.token, node: 'https://node.test', out, fetchFn: node.fetchFn, log: (l) => again.push(l) });
  assert.ok(again.some((l) => /Carrying on/.test(l)));
});

test('a partial reading says so and how to go further', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'holders-cli-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const s = token(3, 2000);
  const node = fakeNode({ ...s });
  const lines = [];
  const controller = new AbortController();
  let pages = 0;
  const fetchFn = async (url, init) => {
    if (JSON.parse(init.body).method === 'account_history.get_account_history' && ++pages === 3) controller.abort();
    return node.fetchFn(url, init);
  };
  await run({ token: s.token, node: 'https://node.test', out, fetchFn, signal: controller.signal, log: (l) => lines.push(l) });
  const file = JSON.parse(readFileSync(join(out, `${s.token}.json`), 'utf8'));
  assert.equal(file.complete, false);
  assert.equal(file.activeSince, '2023-11-14T22:13:20.000Z');
  assert.ok(lines.some((l) => /Run the same line again/.test(l)));
});

test('refuses a bad address, a bad node, a bad time and a progress file from another chain', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'holders-cli-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  await assert.rejects(run({ token: 'nope', out }), /not a Koinos address/);
  await assert.rejects(run({ token: randomAddress(), node: 'http://example.com', out }), /https/);
  await assert.rejects(run({ token: randomAddress(), node: 'https://user:pw@example.com', out }), /user name/);
  await assert.rejects(run({ token: randomAddress(), minutes: 0, out }), /minutes/);
  const s = token(2);
  writeFileSync(join(out, `${s.token}.progress.json`), JSON.stringify({ token: s.token, chainId: 'other', lo: 0, hi: null, top: null, balances: {}, failed: [] }));
  await assert.rejects(run({ token: s.token, node: 'https://node.test', out, fetchFn: fakeNode({ ...s }).fetchFn, log: () => {} }), /another chain/);
  // --fresh starts again.
  const r = await run({ token: s.token, node: 'https://node.test', out, fresh: true, fetchFn: fakeNode({ ...s }).fetchFn, log: () => {} });
  assert.equal(r.summary.holderCount, 2);
});
