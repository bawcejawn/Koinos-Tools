// The published records (site/source-verification/records/): every file is a valid record named
// after its fingerprint, and index.json matches them exactly. CI rebuilds each one for real
// (npm run verify-source -- rebuild-all, in the source-verification job).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RECORDS_DIR, loadRecords } from '../src/node/cli.js';
import { buildIndex, recordProblems } from '../src/verify.js';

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
