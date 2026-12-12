// Audit AB-123 (and AB-009): a node may spell the same chain id in standard base64 (+ / =) or base64url (- _), padded
// or not. Everywhere a chain id decides which lists, warnings or nodes are used, mainnet must still be mainnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildKnowledge } from '../tools/wallet-scanner/src/scanner.js';
import { makeContext } from '../tools/tx-explainer/src/explain.js';
import { rateNodes } from '../tools/health-board/src/health.js';
import { describeHead } from '../site/local-chain/status.js';
import { isMainnet } from '../tools/starter-app/template/koinos.js';

const MAINNET = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const SPELLINGS = [MAINNET, MAINNET.replace(/=+$/, ''), MAINNET.replace(/-/g, '+').replace(/_/g, '/'), MAINNET.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')];
const OTHER = 'EiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

test('wallet scanner: the token list, look-alikes and code audit stay on for every spelling of mainnet', () => {
  const tokenList = read('site/token-list/mainnet.json');
  const codeAudit = read('site/known-contracts/code-audit.json');
  for (const chainId of SPELLINGS) {
    const k = buildKnowledge({ chainId, tokenList, codeAudit, sameNames: { chainId: MAINNET, names: {} } });
    assert.ok(k.tokenList, chainId);
    assert.ok(k.tokenList.sameNames, `same names: ${chainId}`);
    assert.ok(k.audit, `code audit: ${chainId}`);
  }
  assert.equal(buildKnowledge({ chainId: OTHER, tokenList }).tokenList, null, 'another chain still gets no mainnet list');
});

test('transaction explainer: the ABI registry is used for every spelling of mainnet', () => {
  const registry = read('site/abi-registry/registry.json');
  for (const chainId of SPELLINGS) assert.equal(makeContext({ chainId, registry }).registry, registry, chainId);
  assert.equal(makeContext({ chainId: OTHER, registry }).registry, null);
});

test('health board: a node spelling mainnet differently is not "wrong chain"', () => {
  const now = Date.now();
  const results = SPELLINGS.map((chainId, i) => ({ url: `https://n${i}.example`, ok: true, chainId, height: 100, headTime: now, latencyMs: 10 }));
  for (const r of rateNodes(results, { now })) assert.equal(r.status, 'ok', r.chainId);
  assert.equal(rateNodes([{ ...results[0], chainId: OTHER }], { now })[0].status, 'wrong-chain');
  // the published node list (pickNodes): tools/rpc-nodes/test/rpc-nodes.test.js
});

test('local chain check and the starter app: every spelling of mainnet is mainnet', () => {
  for (const chainId of SPELLINGS) {
    assert.equal(describeHead({ result: { head_topology: { height: '5' } } }, { result: { chain_id: chainId } }).ok, false, chainId);
    assert.equal(isMainnet(chainId), true, chainId);
  }
  assert.equal(isMainnet(OTHER), false);
  assert.equal(describeHead({ result: { head_topology: { height: '5' } } }, { result: { chain_id: OTHER } }).ok, true);
});
