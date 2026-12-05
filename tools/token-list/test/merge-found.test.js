import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeFound } from '../src/merge-found.js';
import { politely } from '../src/discover.js';
import { MAINNET_CHAIN_ID, STANDARD, validateList } from '../src/token-list.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const CODE = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';
const SRC = [{ name: 'Test source', url: 'https://example.org/source' }];
const A = '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ';
const B = '1HpqHhCQPqeJf15MwAGF6RmhJ9aet8Hd5k';
const C = '1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD';
const D = '1C4pGZS9oBBLs4vCTehGNBa7StXqYFRc16';
const E = '1MKWW9dJXVUcJU9PHF1zDnzRTFQJ6q4NKy';
const F = '1A4Nv58odXgVK91bFHgCFWPgiu7kfsxdVY';

const list = () => ({
  name: 'Test', standard: STANDARD, version: { major: 1, minor: 0, patch: 0 }, updated: '2026-12-05', network: 'mainnet', chainId: MAINNET_CHAIN_ID,
  codeTemplates: [{ codeSha256: CODE, name: 'Template', note: 'Checked.', sources: SRC, checked: '2026-12-05' }],
  tokens: [{ address: KOIN, symbol: 'KOIN', name: 'Koin', decimals: 8, sources: SRC, checked: '2026-12-05' }],
  lookalikes: [],
});
const kdx = (pools = 1) => ({ source: 'koindx-pools', pools, deepestUsd: 10 });

test('mergeFound() sorts found tokens into honest tiers', () => {
  const report = {
    readAt: '2026-12-06T01:02:03Z',
    tokens: [
      { address: KOIN, symbol: 'KOIN', name: 'Koin', decimals: 8, codeSha256: 'c'.repeat(64), foundIn: [kdx(9)] },
      { address: A, symbol: 'RLE', name: 'RL-ENERGY', decimals: 8, codeSha256: CODE, foundIn: [kdx(), { source: 'koincity-stakes', stakePools: 2 }] },
      { address: B, symbol: 'Kat\u0007', name: '', decimals: 8, codeSha256: 'd'.repeat(64), foundIn: [kdx(2)] },
      { address: C, symbol: 'K0IN', name: 'Koin!', decimals: 8, foundIn: [kdx()] },
      { address: D, error: 'token info: contract does not exist', foundIn: [kdx()] },
      { address: E, symbol: 'X', name: 'X', decimals: 40, foundIn: [kdx()] },
      { address: F, symbol: 'KOINDX-LP', name: 'Koindx LP', decimals: 8, foundIn: [{ source: 'koincity-stakes', stakePools: 1 }] },
      { address: 'not-an-address', symbol: 'Z', decimals: 8, foundIn: [kdx()] },
    ],
  };
  const { list: out, skipped, problems } = mergeFound(list(), report);
  assert.deepEqual(problems, []);
  assert.deepEqual(validateList(out), []);
  const by = (a) => out.tokens.find((t) => t.address === a);
  // Verified entries keep their tier and fields; only the fingerprint is added.
  assert.equal(by(KOIN).tier, undefined);
  assert.equal(by(KOIN).codeSha256, 'c'.repeat(64));
  assert.equal(by(A).tier, 'known-code');
  assert.deepEqual(by(A).sources.map((s) => s.name), ['KoinDX pool (1)', 'KoinCity stake pools (2)']);
  assert.equal(by(A).checked, '2026-12-06');
  assert.equal(by(B).tier, 'unreviewed');
  assert.equal(by(B).symbol, 'Kat'); // control character removed
  assert.equal(by(B).name, 'Kat'); // empty name falls back to the symbol
  assert.match(by(F).note, /pool share/);
  // A copy of a verified name is a look-alike, never a token.
  assert.equal(by(C), undefined);
  assert.equal(out.lookalikes[0].address, C);
  assert.equal(out.lookalikes[0].looksLike, KOIN);
  // Not tokens, or impossible values: left out and reported.
  assert.equal(by(D), undefined);
  assert.equal(by(E), undefined);
  assert.equal(skipped.length, 2);
  // Running it again changes nothing.
  assert.deepEqual(mergeFound(out, report).list, out);
});

test('politely() retries with growing waits, then gives up', async () => {
  const waits = [];
  let calls = 0;
  const flaky = async () => { calls += 1; if (calls < 3) throw new Error('HTTP 429'); return 'ok'; };
  assert.equal(await politely(flaky, { wait: async (ms) => waits.push(ms) }), 'ok');
  assert.deepEqual(waits, [1000, 2000]);
  const never = async () => { throw new Error('HTTP 429'); };
  const w2 = [];
  await assert.rejects(politely(never, { tries: 7, wait: async (ms) => w2.push(ms) }), /429/);
  assert.deepEqual(w2, [1000, 2000, 4000, 8000, 16000, 30000]);
});
