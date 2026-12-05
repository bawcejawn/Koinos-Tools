import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedOrigin, createFaucet, listen } from '../src/faucet.js';

function fakeChain() {
  const calls = [];
  return {
    calls,
    info: { network: 'local test chain (not mainnet)', rpcUrl: 'http://127.0.0.1:1' },
    async fund(address, grant) {
      calls.push({ address, grant });
      if (address !== '1good') throw new Error('not a valid Koinos address');
      if (grant.koin === 'boom') throw new Error('unexpected failure');
      return { address, mints: [] };
    },
  };
}

async function withFaucet(t) {
  const chain = fakeChain();
  const server = createFaucet(chain);
  const port = await listen(server, 0);
  t.after(() => server.close());
  const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
  const post = (body, headers = {}) => call('/fund', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { chain, call, post };
}

test('only pages on this computer are allowed origins', () => {
  assert.equal(allowedOrigin('http://localhost:8080'), 'http://localhost:8080');
  assert.equal(allowedOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  for (const bad of ['https://evil.example', 'http://localhost.evil.example', 'http://127.0.0.2', 'null', 'file://', '', undefined]) {
    assert.equal(allowedOrigin(bad), null, String(bad));
  }
});

test('GET /info returns the chain details', async (t) => {
  const { call } = await withFaucet(t);
  const res = await call('/info');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).network, 'local test chain (not mainnet)');
});

test('POST /fund passes the address and amounts through', async (t) => {
  const { chain, post } = await withFaucet(t);
  const res = await post({ address: '1good', koin: '5', token: 7 });
  assert.equal(res.status, 200);
  assert.deepEqual(chain.calls, [{ address: '1good', grant: { koin: '5', token: '7' } }]);
});

test('bad requests get clear errors', async (t) => {
  const { chain, call, post } = await withFaucet(t);
  assert.equal((await post({ address: 'bad' })).status, 400);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post('[1]')).status, 400);
  assert.equal((await post({ address: '1good', koin: { a: 1 } })).status, 400);
  assert.equal((await post('x'.repeat(10_000))).status, 413);
  assert.equal((await post({ address: '1good', koin: 'boom' })).status, 500);
  assert.equal((await call('/nope')).status, 404);
  assert.equal((await call('/fund')).status, 404);
  assert.equal(chain.calls.filter((c) => c.address === '1good' && c.grant.koin !== 'boom').length, 0);
});

test('other websites are refused; local pages get CORS headers', async (t) => {
  const { chain, post, call } = await withFaucet(t);
  const evil = await post({ address: '1good' }, { Origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(chain.calls.length, 0);
  const local = await post({ address: '1good' }, { Origin: 'http://localhost:8080' });
  assert.equal(local.status, 200);
  assert.equal(local.headers.get('access-control-allow-origin'), 'http://localhost:8080');
  const pre = await call('/fund', { method: 'OPTIONS', headers: { Origin: 'http://localhost:8080' } });
  assert.equal(pre.status, 204);
});

test('the faucet only listens on 127.0.0.1', async (t) => {
  const server = createFaucet(fakeChain());
  await listen(server, 0);
  t.after(() => server.close());
  assert.equal(server.address().address, '127.0.0.1');
});
