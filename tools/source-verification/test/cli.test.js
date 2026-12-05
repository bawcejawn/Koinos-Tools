import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RECORDS_DIR, loadRecords, localRegistry, main } from '../src/node/cli.js';
import { goodRecord } from './helpers.js';

function capture() {
  const lines = [];
  return { lines, print: (l) => lines.push(String(l)) };
}

test('hash prints the fingerprint of a .wasm file and refuses other files', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sv-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  writeFileSync(join(dir, 'a.txt'), 'hello world');
  const out = capture();
  assert.equal(await main(['hash', join(dir, 'a.wasm')], out), 0);
  assert.deepEqual(out.lines, ['93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476']);
  await assert.rejects(main(['hash', join(dir, 'a.txt')], out), /not a \.wasm file/);
  await assert.rejects(main(['hash'], out), /Give a \.wasm file/);
});

test('help, unknown commands and missing arguments', async () => {
  const out = capture();
  assert.equal(await main([], out), 0);
  assert.match(out.lines[0], /Commands: hash/);
  assert.equal(await main(['nope'], out), 1);
  await assert.rejects(main(['check'], out), /Give a contract address/);
  await assert.rejects(main(['rebuild'], out), /Give a fingerprint/);
  await assert.rejects(main(['rebuild', 'f'.repeat(64)], out), /No record for/);
  await assert.rejects(main(['check', '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', '--node', 'file:///etc/passwd'], out), /web address|http/);
});

test('loadRecords refuses a bad or misnamed record; index writes the index', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sv-rec-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const record = goodRecord();
  writeFileSync(join(dir, `${record.codeSha256}.json`), JSON.stringify(record));
  assert.equal(loadRecords(dir).length, 1);
  assert.equal((await localRegistry(dir).record(record.codeSha256)).name, record.name);
  assert.equal(await localRegistry(dir).record('0'.repeat(64)), null);
  const out = capture();
  assert.equal(await main(['index'], { ...out, dir }), 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')).records.length, 1);
  writeFileSync(join(dir, `${'0'.repeat(64)}.json`), JSON.stringify(record));
  assert.throws(() => loadRecords(dir), /must be named/);
  rmSync(join(dir, `${'0'.repeat(64)}.json`));
  writeFileSync(join(dir, 'bad.json'), JSON.stringify({ ...record, name: '' }));
  assert.throws(() => loadRecords(dir), /bad\.json: Not a valid/);
});

test('the real records folder loads', () => {
  assert.ok(loadRecords(RECORDS_DIR).length >= 1);
});
