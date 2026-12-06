import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPrevious, runCheck } from '../src/cli.js';
import { HISTORY_FORMAT, parseHistory, parseLatest } from '../src/depth.js';
import { KOINDX_PAIR_IDS, fixtureFetch } from './fixtures.js';

const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const tokenList = {
  tokens: [
    { address: VUSDT, symbol: 'vUSDT' },
    { address: '17t977jJZ7DYKPQsjqtStbpvmde1DditXW', symbol: 'UP' },
    ...KOINDX_PAIR_IDS.slice(4).map((address) => ({ address, symbol: 'KOINDX-LP' })),
  ],
};
const quiet = () => {};

test('one check: reads mainnet, adds to the history, warns on a drained pool, writes files the page can read', async () => {
  const { fetchFn } = fixtureFetch();
  const t = 1_800_000_000_000;
  const previous = { format: HISTORY_FORMAT, entries: [{ t: t - 3600_000, k: { [`afp:${VUSDT}`]: 1_000_000 } }] };
  const r = await runCheck({ tokenList, previous: parseHistory(previous), now: () => t, fetchFn, log: quiet });
  assert.equal(r.history.entries.length, 2);
  assert.equal(r.drops.length, 1, 'a pool that held a million KOIN an hour ago and far less now');
  assert.equal(r.drops[0].id, `afp:${VUSDT}`);
  const latest = parseLatest(JSON.parse(JSON.stringify(r.latest)));
  assert.equal(latest.pools[0].venue, 'afp');
  assert.equal(latest.pools.find((p) => p.token === VUSDT && p.venue === 'afp').symbol, 'vUSDT');
  assert.equal(latest.drops.length, 1);
});

test('a node that is not mainnet is skipped for the next one; no node at all is an error', async () => {
  const { fetchFn } = fixtureFetch();
  const wrong = fixtureFetch({ chainId: 'other' }).fetchFn;
  const lines = [];
  const both = (url, init) => (url.includes('first') ? wrong(url, init) : fetchFn(url, init));
  const r = await runCheck({ tokenList, previous: parseHistory(null), nodes: ['https://first.example', 'https://second.example'], fetchFn: both, log: (l) => lines.push(l) });
  assert.ok(r.pools.length > 0);
  assert.match(lines.join('\n'), /first\.example: not Koinos mainnet/);
  await assert.rejects(runCheck({ tokenList, previous: parseHistory(null), nodes: ['https://first.example'], fetchFn: wrong, log: quiet }), /No node could be read/);
});

test('the earlier history: a file, a 404 (new history), a broken answer (new history after retries)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'depth-'));
  const file = join(dir, 'history.json');
  writeFileSync(file, JSON.stringify({ format: HISTORY_FORMAT, entries: [{ t: 1, k: {} }] }));
  assert.equal((await loadPrevious(file)).entries.length, 1);
  assert.deepEqual((await loadPrevious('https://x.example/h.json', { fetchImpl: async () => ({ status: 404 }), log: quiet })).entries, []);
  let n = 0;
  const broken = async () => { n += 1; throw new Error('down'); };
  assert.deepEqual((await loadPrevious('https://x.example/h.json', { fetchImpl: broken, log: quiet, waitMs: 1 })).entries, []);
  assert.equal(n, 3);
});
