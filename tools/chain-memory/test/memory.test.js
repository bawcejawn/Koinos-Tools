import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMemory, summarize } from '../src/memory.js';
import { MAINNET_CHAIN_ID } from '../../token-list/src/token-list.js';

const memory = loadMemory();
const { index, uploads, progress } = memory;
const facts = summarize(memory);
const root = new URL('../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('the index is a mainnet contract index that matches where the scan stopped', () => {
  assert.equal(index.standard, 'koinos-contract-index/1');
  assert.equal(index.chainId, MAINNET_CHAIN_ID);
  assert.equal(progress.chainId, MAINNET_CHAIN_ID);
  assert.equal(progress.blocksDone, true);
  assert.equal(index.scannedTo, progress.target);
  assert.equal(index.headId, progress.headId);
  assert.match(index.headId, /^0x1220[0-9a-f]{64}$/);
});

test('every contract is listed once, with a code fingerprint and a sane token answer', () => {
  const seen = new Set();
  for (const c of index.contracts) {
    assert.ok(!seen.has(c.address), `${c.address} is listed twice`);
    seen.add(c.address);
    assert.match(c.codeSha256, /^[0-9a-f]{64}$/, c.address);
    assert.ok(Number.isInteger(c.uploads) && c.uploads >= 1, c.address);
    assert.ok(c.firstUpload.height >= 1 && c.firstUpload.height <= index.scannedTo, c.address);
    assert.match(c.firstUpload.tx, /^0x1220[0-9a-f]{64}$/, c.address);
    if (c.token !== null) {
      assert.equal(typeof c.token.symbol, 'string', c.address);
      assert.equal(typeof c.token.name, 'string', c.address);
      assert.ok(Number.isInteger(c.token.decimals) && c.token.decimals >= 0 && c.token.decimals <= 18, c.address);
    }
  }
});

test('the uploads list agrees with the index: same contracts, counts and first uploads', () => {
  const byContract = new Map();
  let last = 0;
  for (const u of uploads) {
    assert.ok(u.height >= last, 'uploads are oldest first');
    last = u.height;
    assert.match(u.tx, /^0x1220[0-9a-f]{64}$/);
    byContract.set(u.contract, [...(byContract.get(u.contract) ?? []), u]);
  }
  assert.equal(byContract.size, index.contracts.length);
  for (const c of index.contracts) {
    const list = byContract.get(c.address);
    assert.ok(list, `${c.address} has no upload line`);
    assert.equal(list.length, c.uploads, c.address);
    assert.deepEqual({ height: list[0].height, tx: list[0].tx }, c.firstUpload, c.address);
  }
});

test('the scan holds the live KOIN contract and the old genesis one', () => {
  const find = (a) => index.contracts.find((c) => c.address === a);
  assert.equal(find('19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK')?.token?.symbol, 'KOIN'); // live KOIN
  assert.equal(find('15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL')?.token?.symbol, 'KOIN'); // old genesis KOIN
});

test('a repeated upload line (from a stopped and restarted scan) is counted once', () => {
  const raw = readFileSync(new URL('tools/chain-memory/data/mainnet/uploads.jsonl', root), 'utf8').split('\n').filter(Boolean);
  assert.equal(new Set(raw).size, raw.length, 'the saved file has no repeated lines');
  const dir = mkdtempSync(join(tmpdir(), 'chain-memory-'));
  try {
    const c = index.contracts[0];
    const line = JSON.stringify({ contract: c.address, height: c.firstUpload.height, tx: c.firstUpload.tx });
    writeFileSync(join(dir, 'contract-index.json'), JSON.stringify({ ...index, contracts: [{ ...c, uploads: 1 }] }));
    writeFileSync(join(dir, 'uploads.jsonl'), `${line}\n${line}\n`);
    writeFileSync(join(dir, 'scan-progress.json'), JSON.stringify(progress));
    assert.equal(loadMemory(dir).uploads.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every token on the verified token list is in the scan', () => {
  const list = JSON.parse(read('site/token-list/mainnet.json'));
  const all = new Set(index.contracts.map((c) => c.address));
  // Tokens made after the scan (BUN and FLOUR, 2026-12-07) are not in it: they may be missing, but only those.
  const AFTER_SCAN = new Set(['1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc', '13bm6b223bAnXrUfWHSpx6u3RR2eUs1zrb']);
  for (const t of list.tokens) assert.ok(all.has(t.address) || AFTER_SCAN.has(t.address), `${t.symbol} ${t.address} is missing from the scan`);
  for (const a of AFTER_SCAN) assert.ok(!all.has(a), `${a} is in the scan now: take it off AFTER_SCAN`);
});

test('the numbers quoted in the docs match the data', () => {
  const text = read('tools/chain-memory/README.md') + read('docs/chain-memory/next-100.md');
  const n = (x) => x.toLocaleString('en-US');
  for (const value of [facts.contracts, facts.uploads, facts.codeFamilies, facts.tokens, facts.koindxPairs, facts.otherTokens, facts.upgraded, facts.scannedTo]) {
    assert.ok(text.includes(n(value)), `the docs never say ${n(value)}`);
  }
  for (const symbol of ['BTC', 'ETH', 'USDT']) {
    assert.ok(facts.sharedSymbols.some((s) => s.symbol === symbol), `${symbol} no longer has a look-alike`);
  }
});
