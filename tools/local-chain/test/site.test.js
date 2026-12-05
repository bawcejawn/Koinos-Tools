import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_CHAIN_ID as SITE_MAINNET, describeHead } from '../../../site/local-chain/status.js';
import { MAINNET_CHAIN_ID } from '../src/local-chain.js';
import { DEFAULTS } from '../src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page reports a running local chain', () => {
  const status = describeHead({ result: { head_topology: { height: '42' } } }, { result: { chain_id: 'EiLocal' } });
  assert.deepEqual(status, { ok: true, text: 'Your local test chain is running. Latest block: 42.' });
  assert.equal(describeHead({ result: { head_topology: {} } }, { result: { chain_id: 'x' } }).text, 'Your local test chain is running. Latest block: 0.');
});

test('the page warns about mainnet and about things that are not a node', () => {
  assert.equal(SITE_MAINNET, MAINNET_CHAIN_ID);
  assert.equal(describeHead({ result: { head_topology: { height: '1' } } }, { result: { chain_id: MAINNET_CHAIN_ID } }).ok, false);
  assert.equal(describeHead({}, {}).ok, false);
  assert.equal(describeHead(null, null).ok, false);
  assert.equal(describeHead({ result: { head_topology: { height: 'abc' } } }, { result: { chain_id: 'x' } }).ok, false);
});

test('the page shows node data as text, never as HTML, and loads no outside scripts', () => {
  const page = read('site/local-chain/index.html');
  const check = read('site/local-chain/check.js');
  assert.doesNotMatch(check, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  for (const src of page.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.match(src[1], /^\.\//);
  assert.doesNotMatch(page, /type="password"|private key"|seed phrase"/i);
  assert.match(check, new RegExp(`127\\.0\\.0\\.1:${DEFAULTS.rpcPort}`));
  assert.match(page, new RegExp(`127\\.0\\.0\\.1:${DEFAULTS.rpcPort}`));
});

test('the Windows launcher uses CRLF and starts the kit from the repo root', () => {
  const cmd = readFileSync(new URL('tools/local-chain/start-local-chain.cmd', root));
  assert.match(read('.gitattributes'), /\*\.cmd text eol=crlf/);
  const text = cmd.toString('utf8');
  assert.match(text, /cd \/d "%~dp0\.\.\\\.\."/);
  assert.match(text, /npm run chain/);
});
