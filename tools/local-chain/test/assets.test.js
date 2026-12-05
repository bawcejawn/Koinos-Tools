import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DESCRIPTORS, KOIN_WASM, KOIN_WASM_SHA256, METADATA_CONTRACT, METADATA_ENTRY_POINT, TOKEN_WASM, TOKEN_WASM_SHA256,
  ensureDescriptors, ensureMetadataContract, sha256Hex,
} from '../src/assets.js';

const spec = { url: 'https://example.invalid/d.pb', sha256: sha256Hex(Buffer.from('good')), fileName: 'd.pb' };
const reply = (body, status = 200) => async () => ({ ok: status === 200, status, arrayBuffer: async () => Buffer.from(body) });

test('the contract builds we use are the pinned ones', () => {
  assert.equal(sha256Hex(readFileSync(KOIN_WASM)), KOIN_WASM_SHA256);
  assert.equal(sha256Hex(readFileSync(TOKEN_WASM)), TOKEN_WASM_SHA256);
});

test('descriptors come from a pinned commit of the official koinos/koinos repo', () => {
  assert.match(DESCRIPTORS.url, /^https:\/\/raw\.githubusercontent\.com\/koinos\/koinos\/[0-9a-f]{40}\//);
  assert.match(DESCRIPTORS.sha256, /^[0-9a-f]{64}$/);
});

test('the get_contract_metadata contract is the one mainnet runs, from a pinned commit', async (t) => {
  // The fingerprint and entry point named in the governance proposal that added it to mainnet
  // (hive.blog/koinos/@jga/gov-proposal-get-contract-metadata): 7e4192b4..., entry point 2018486792.
  assert.equal(METADATA_CONTRACT.sha256, '7e4192b4a84103dbc4de674a730a49b9028b56f54a99424311de7457ab74467f');
  assert.equal(METADATA_ENTRY_POINT, 2018486792);
  assert.match(METADATA_CONTRACT.url, /^https:\/\/raw\.githubusercontent\.com\/joticajulian\/koinos-contracts-as\/[0-9a-f]{40}\/contracts\/testgetcontractmetadata\/getcontractmetadata\.wasm$/);
  const dir = mkdtempSync(join(tmpdir(), 'lc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(ensureMetadataContract(dir, { fetchImpl: reply('evil') }), /wrong fingerprint/);
});

test('descriptors are downloaded once, checked, and reused', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const fetchImpl = async (...a) => { calls += 1; return reply('good')(...a); };
  const path = await ensureDescriptors(dir, { fetchImpl, spec });
  assert.equal(readFileSync(path, 'utf8'), 'good');
  await ensureDescriptors(dir, { fetchImpl, spec });
  assert.equal(calls, 1);
});

test('a changed, missing or failed download is refused', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(ensureDescriptors(dir, { fetchImpl: reply('evil'), spec }), /wrong fingerprint/);
  await assert.rejects(ensureDescriptors(dir, { fetchImpl: reply('', 404), spec }), /HTTP 404/);
  await assert.rejects(ensureDescriptors(dir, { fetchImpl: async () => { throw new Error('offline'); }, spec }), /internet connection/);
  // A tampered cached copy is replaced, not used.
  writeFileSync(join(dir, 'd.pb'), 'tampered');
  await ensureDescriptors(dir, { fetchImpl: reply('good'), spec });
  assert.equal(readFileSync(join(dir, 'd.pb'), 'utf8'), 'good');
});
