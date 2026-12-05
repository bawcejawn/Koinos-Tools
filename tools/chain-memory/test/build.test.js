import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { SITE_DIR, buildMemory, loadKnowledge, readIndexFile, validateIndex } from '../src/build.js';

import { A, B, C, D, T, V, X, knowledge, sample } from './fixtures/sample.js';

test('validateIndex() accepts a good scan and names what is wrong with a bad one', () => {
  assert.deepEqual(validateIndex(sample()), []);
  const bad = sample();
  bad.chainId = 'other';
  bad.contracts[1].address = A;
  bad.contracts[2].codeSha256 = 'nope';
  bad.contracts[0].history[1].overrides = ['everything'];
  bad.contracts[3].firstUpload.height = 9e6;
  const problems = validateIndex(bad).join('\n');
  for (const word of ['mainnet', 'listed twice', 'not a sha256', 'overrides', 'firstUpload']) assert.match(problems, new RegExp(word));
  assert.deepEqual(validateIndex(null), ['not a JSON object']);
  assert.throws(() => buildMemory(bad, knowledge), /not valid/);
});

test('buildMemory() groups code families, labels what the repo knows, and keeps upgrade history', () => {
  const files = buildMemory(sample(), knowledge);
  assert.deepEqual(Object.keys(files).sort(), ['contracts.json', 'families.json', 'summary.json', 'tokens.csv']);
  const { contracts } = JSON.parse(files['contracts.json']);
  const by = Object.fromEntries(contracts.map((c) => [c.address, c]));

  assert.deepEqual(by[A].codeFamily, { size: 2, name: 'KoinCity token template', sourceVerified: false });
  assert.equal(by[A].upgraded, true, 'code changed between uploads');
  assert.deepEqual(by[A].overrides, ['upload_contract']);
  assert.equal(by[A].tokenList, null, 'not in the token list');
  assert.equal(by[C].upgraded, false);
  assert.deepEqual(by[C].tokenList, { tier: 'known-code' });
  assert.deepEqual(by[B].codeFamily, { size: 1, name: 'A Few Pools roadmap votes contract', sourceVerified: true });
  assert.equal(by[B].label, 'A Few Pools roadmap votes contract');
  assert.deepEqual(by[D].tokenList, { tier: 'lookalike', looksLike: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG' });
  assert.equal(by[D].upgraded, null, 'unknown without history');

  const { families } = JSON.parse(files['families.json']);
  assert.deepEqual(families.map((f) => [f.codeSha256, f.size, f.tokens]), [[T, 2, 2], [X, 1, 1], [V, 1, 0]]);

  const summary = JSON.parse(files['summary.json']);
  assert.deepEqual(summary.counts, {
    contracts: 4, tokens: 3, tokensInTokenList: 1, tokensNotInTokenList: 1, codeFamilies: 3, sharedCodeFamilies: 1,
    contractsInSharedFamilies: 2, uploadedMoreThanOnce: 1, codeChanged: 1, approveOwnUpgrades: 1, sourceVerified: 1, noCodeNow: 0,
  });
  assert.deepEqual(summary.uploadsPerMillionBlocks, { '0M': 2, '1M': 1, '2M': 1 });
  assert.equal(summary.largestFamilies[0].contracts, undefined, 'the summary stays small');
});

test('tokens.csv quotes every cell and defuses spreadsheet formulas in token names', () => {
  const csv = buildMemory(sample(), knowledge)['tokens.csv'];
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 4);
  assert.ok(lines.some((l) => l.includes(`"'=HYPERLINK(""x"")"`)), csv);
  assert.ok(lines.every((l, i) => i === 0 || l.startsWith('"')));
});

test('the same scan always builds the same files (no clock, stable order)', () => {
  assert.deepEqual(buildMemory(sample(), knowledge), buildMemory(sample(), knowledge));
});

test('readIndexFile() reads the packed .gz file Carl hands back as well as plain JSON', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.json.gz'), gzipSync(JSON.stringify(sample())));
  writeFileSync(join(dir, 'a.json'), JSON.stringify(sample()));
  assert.deepEqual(readIndexFile(join(dir, 'a.json.gz')), readIndexFile(join(dir, 'a.json')));
});

test('the real token list and source records load and build together', () => {
  const real = loadKnowledge();
  assert.ok(real.tokenList.tokens.length > 30);
  const files = buildMemory(sample(), real);
  const { contracts } = JSON.parse(files['contracts.json']);
  assert.equal(contracts.find((c) => c.address === C).tokenList.tier, 'known-code');
});

test('published chain memory files match their scan (rebuild with: node tools/chain-memory/src/build.js)', { skip: existsSync(join(SITE_DIR, 'contract-index.json')) ? false : 'no scan imported yet' }, () => {
  const files = buildMemory(readIndexFile(join(SITE_DIR, 'contract-index.json')), loadKnowledge());
  for (const [name, text] of Object.entries(files)) {
    assert.equal(readFileSync(join(SITE_DIR, name), 'utf8'), text, `${name} is out of date`);
  }
});

test('a scan made by the scanner builds into chain memory (scanner and builder agree on the format)', async (t) => {
  const { scan } = await import('../../token-list/src/chain-scan.js');
  const { fakeNode, TOKEN } = await import('../../token-list/e2e/fake-mainnet-node.js');
  const out = mkdtempSync(join(tmpdir(), 'kt-memory-scan-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const { packedFile } = await scan({ out, batch: 10, parallel: 2, call: fakeNode(), log: () => {} });
  const files = buildMemory(readIndexFile(packedFile), knowledge);
  const token = JSON.parse(files['contracts.json']).contracts.find((c) => c.address === TOKEN);
  assert.equal(token.upgraded, true);
  assert.deepEqual(token.overrides, ['upload_contract']);
  assert.equal(token.abiOnChain, true);
});

test('the page search finds by symbol, name, address, fingerprint and "changed"', async () => {
  const { find } = await import('../../../site/chain-memory/app.js');
  const { contracts } = JSON.parse(buildMemory(sample(), knowledge)['contracts.json']);
  assert.deepEqual(find(contracts, 'pair').map((c) => c.address), [C]);
  assert.deepEqual(find(contracts, 'koincity').map((c) => c.address).sort(), [A, C].sort());
  assert.deepEqual(find(contracts, ` ${B} `).map((c) => c.address), [B]);
  assert.deepEqual(find(contracts, V.toUpperCase()).map((c) => c.address), [B]);
  assert.deepEqual(find(contracts, 'changed').map((c) => c.address), [A]);
  assert.deepEqual(find(contracts, '   '), []);
  // Listed tokens come before look-alikes and unlisted ones.
  assert.equal(find(contracts, 'e')[0].tokenList?.tier ?? null, 'known-code');
});

test('the page never builds HTML from data', () => {
  const js = readFileSync(new URL('../../../site/chain-memory/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  const html = readFileSync(new URL('../../../site/chain-memory/index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'self';/, 'the page reads only this site');
});
