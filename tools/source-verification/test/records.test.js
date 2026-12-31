// The published records (site/source-verification/records/): every file is a valid record named
// after its fingerprint, and index.json matches them exactly. CI rebuilds each one for real
// (npm run verify-source -- rebuild-all, in the source-verification job).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RECORDS_DIR, loadRecords } from '../src/node/cli.js';
import { buildIndex, hasEdits, indexProblems, recordProblems } from '../src/verify.js';

test('every published record is valid and named after its fingerprint', () => {
  const files = readdirSync(RECORDS_DIR).filter((f) => f !== 'index.json');
  assert.ok(files.length >= 1, 'at least one record');
  for (const file of files) {
    assert.match(file, /^[0-9a-f]{64}\.json$/, file);
    const record = JSON.parse(readFileSync(join(RECORDS_DIR, file), 'utf8'));
    assert.deepEqual(recordProblems(record), [], file);
    assert.equal(`${record.codeSha256}.json`, file);
  }
  assert.equal(loadRecords().length, files.length);
});

test('index.json is exactly what the records say (run "npm run verify-source -- index" after a change)', () => {
  const index = JSON.parse(readFileSync(join(RECORDS_DIR, 'index.json'), 'utf8'));
  assert.deepEqual(index, buildIndex(loadRecords()));
});

test('the example in the standard is a valid record, the same as the published one', () => {
  const standard = readFileSync(new URL('../../../standards/source-verification/README.md', import.meta.url), 'utf8');
  const example = JSON.parse(standard.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(recordProblems(example), []);
  const published = loadRecords().find((r) => r.codeSha256 === example.codeSha256);
  assert.deepEqual({ ...example, deployments: published.deployments ?? [] }, { ...published, deployments: published.deployments ?? [] });
});

test('KOIN runs the public source plus one small change: the record says so, in the index too', () => {
  const koin = loadRecords().filter((r) => r.deployments?.some((d) => d.address === '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'));
  assert.equal(koin.length, 1, 'one record names the KOIN address: the code it runs now');
  assert.ok(hasEdits(koin[0]));
  const watch = JSON.parse(readFileSync(new URL('../../../site/upgrade-transparency/watchlist.json', import.meta.url), 'utf8'));
  assert.equal(watch.contracts.find((c) => c.systemName === 'koin').known.codeSha256, koin[0].codeSha256);
  const index = buildIndex(loadRecords());
  assert.deepEqual(index.records.filter((r) => r.edited).map((r) => r.codeSha256), [koin[0].codeSha256]);
  assert.ok(indexProblems({ ...index, records: [{ ...index.records[0], edited: 'yes' }] }).some((p) => /edited/.test(p)));
});

test('source.edits: only small plain-text changes to .ts files inside the source', () => {
  const good = loadRecords().find(hasEdits);
  const [e] = good.source.edits;
  const bad = [[], {}, Array(6).fill(e), [{ ...e, file: '../x.ts' }], [{ ...e, file: '/x.ts' }], [{ ...e, file: 'package.json' }], [{ ...e, find: '' }],
    [{ ...e, replace: 'x'.repeat(2001) }], [{ ...e, replace: '\u202e' }], [{ ...e, replace: e.find }], [{ ...e, extra: 1 }], [null], [{ ...e, find: 5 }]];
  assert.deepEqual(recordProblems(good), []);
  for (const edits of bad) assert.ok(recordProblems({ ...good, source: { ...good.source, edits } }).some((p) => /source\.edits/.test(p)), JSON.stringify(edits)?.slice(0, 80));
});
