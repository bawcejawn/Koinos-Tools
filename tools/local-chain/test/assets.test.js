import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DESCRIPTORS, KOIN_WASM, KOIN_WASM_SHA256, TOKEN_WASM, TOKEN_WASM_SHA256, ensureDescriptors, sha256Hex,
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
