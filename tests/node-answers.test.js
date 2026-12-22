// Every tool's own node reader treats a lost answer as a failure, never as "nothing there" (bug hunt 2026-12-22):
//  - a JSON answer with no result and no error (a proxy's page, a broken node) used to read as an empty result,
//    so a balance showed 0 and a wallet showed no allowances;
//  - an answer that started and then stalled was never given up, so a page could wait for ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc as scanner } from '../tools/wallet-scanner/src/scanner.js';
import { rpc as upgrades } from '../tools/upgrade-transparency/src/upgrades.js';
import { rpc as holders } from '../tools/token-holders/src/holders.js';
import { rpc as raffle } from '../tools/raffle/src/chain.js';
import { rpcCall as mana } from '../tools/mana-calculator/src/chain.js';
import { rpcCall as burn } from '../tools/burn-rewards/src/chain.js';
import { rpcCall as health } from '../tools/health-board/src/health.js';
import { readOnlyRpc as scan } from '../tools/token-list/src/chain-scan.js';
import { readOnlyRpc as abis } from '../tools/abi-registry/src/chain.js';
import { createReader } from '../tools/kit/src/chain-read.js';

const NODE = 'https://node.example';
const METHOD = 'chain.get_chain_id';
// name -> ask(fetch, timeoutMs)
const READERS = {
  'wallet scanner': (f, timeoutMs) => scanner(NODE, METHOD, {}, { fetchFn: f, timeoutMs, retries: 0 }),
  'upgrade watcher': (f, timeoutMs) => upgrades(NODE, METHOD, {}, { fetchFn: f, timeoutMs, retries: 0 }),
  'token holders': (f, timeoutMs) => holders(NODE, METHOD, {}, { fetchFn: f, timeoutMs, retries: 0 }),
  raffle: (f, timeoutMs) => raffle(NODE, METHOD, {}, { fetchFn: f, timeoutMs }),
  'mana calculator': (f, timeoutMs) => mana(NODE, METHOD, {}, { fetchImpl: f, timeoutMs }),
  'burn rewards': (f, timeoutMs) => burn(NODE, METHOD, {}, { fetchFn: f, timeoutMs, retries: 0 }),
  'health board': (f, timeoutMs) => health(NODE, METHOD, {}, { fetchImpl: f, timeoutMs }),
  'chain scan': (f, timeoutMs) => scan(NODE, { fetchFn: f, timeoutMs })(METHOD, {}),
  'ABI registry': (f, timeoutMs) => abis(NODE, { fetchFn: f, timeoutMs, retries: 0 })(METHOD, {}),
  'starter kit': (f, timeoutMs) => createReader({ nodes: [NODE], fetch: f, timeoutMs, retries: 0 }).call(METHOD),
};
const answer = (body) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body));
const stalled = async (_url, { signal }) => ({
  ok: true, status: 200, json: () => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))); }),
});

for (const [name, ask] of Object.entries(READERS)) {
  test(`${name}: a good answer is read; one with no result, or not JSON, is an error`, async () => {
    assert.deepEqual(await ask(answer({ jsonrpc: '2.0', id: 1, result: { chain_id: 'x' } }), 1000), { chain_id: 'x' });
    assert.deepEqual(await ask(answer({ jsonrpc: '2.0', id: 1, result: {} }), 1000), {}, 'an empty result is a real answer');
    await assert.rejects(ask(answer({ message: 'slow down' }), 1000));
    await assert.rejects(ask(answer('null'), 1000));
    await assert.rejects(ask(answer('<html>busy</html>'), 1000));
  });

  test(`${name}: an answer that starts and then stalls is given up at the time limit`, { timeout: 5000 }, async () => {
    await assert.rejects(ask(stalled, 20), /answer/);
  });
}
