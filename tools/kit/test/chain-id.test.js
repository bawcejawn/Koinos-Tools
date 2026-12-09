// Chain ids are compared as bytes everywhere (audit AB-009, completed after the independent review): another
// base64 spelling of mainnet's id is still mainnet, so a "test chain" guard can't be passed with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { chainIdBytes, isMainnetChainId, sameChainId, MAINNET_CHAIN_ID_B64URL } from '../src/chain-id.js';

const root = new URL('../../../', import.meta.url);
const MAIN = MAINNET_CHAIN_ID_B64URL;
const std = Buffer.from(chainIdBytes(MAIN)).toString('base64');

test('every spelling of the mainnet id is mainnet; other ids and junk are not', () => {
  assert.equal(chainIdBytes(MAIN).length, 34);
  assert.equal(chainIdBytes(MAIN)[0], 0x12);
  assert.ok(std.includes('/') || std.includes('+'), 'the standard spelling really differs');
  for (const s of [MAIN, MAIN.replace(/=+$/, ''), std, std.replace(/=+$/, ''), ` ${MAIN} `]) assert.equal(isMainnetChainId(s), true, s);
  const other = Buffer.from(chainIdBytes(MAIN)).map((b, i) => (i === 33 ? b ^ 1 : b));
  for (const s of [other.toString('base64url'), '', null, undefined, 'not base64!', 'A', MAIN.slice(0, -4)]) assert.equal(isMainnetChainId(s), false, String(s));
  assert.equal(sameChainId(MAIN, std), true);
  assert.equal(sameChainId(MAIN, other.toString('base64')), false);
  assert.equal(sameChainId(null, null), false);
});

test('no code compares a chain id with the mainnet id as text', () => {
  const files = [];
  for (const tool of readdirSync(new URL('tools/', root))) {
    for (const sub of ['src', 'app']) { // app/: a tool with its own site (Pocket Signer)
      const d = new URL(`tools/${tool}/${sub}/`, root);
      if (existsSync(d)) for (const f of readdirSync(d)) if (f.endsWith('.js')) files.push(`tools/${tool}/${sub}/${f}`);
    }
  }
  for (const page of readdirSync(new URL('site/', root))) {
    // sign-preview/v1 is frozen (apps load it with an integrity hash); the local chain page only shows a status.
    if (page === 'lib' || page === 'local-chain' || page === 'sign-preview') continue;
    const f = `site/${page}/app.js`;
    if (existsSync(new URL(f, root))) files.push(f);
  }
  const bad = [];
  for (const f of files) {
    const src = readFileSync(new URL(f, root), 'utf8');
    if (/(===|!==)\s*MAINNET_CHAIN_ID\b|\bMAINNET_CHAIN_ID\s*(===|!==)|b64\(MAINNET_CHAIN_ID\)/.test(src)) bad.push(f);
  }
  assert.deepEqual(bad, [], 'use isMainnetChainId() from tools/kit/src/chain-id.js');
});
