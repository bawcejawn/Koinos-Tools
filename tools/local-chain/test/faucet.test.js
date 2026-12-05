import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { allowedHost, allowedOrigin, createFaucet, listen } from '../src/faucet.js';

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
  const logged = [];
  const server = createFaucet(chain, { log: (m) => logged.push(m) });
  const port = await listen(server, 0);
  t.after(() => server.close());
  const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
  const post = (body, headers = {}) => call('/fund', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { chain, call, post, port, logged };
}

// A raw request, so the Host header can be set (fetch does not allow that).
function rawGet(port, host) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/info', headers: { Host: host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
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
  const boom = await post({ address: '1good', koin: 'boom' });
  assert.equal(boom.status, 500);
  assert.equal((await boom.json()).error, 'minting failed; see the local chain window for details');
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
  const evilPre = await call('/fund', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(evilPre.status, 403);
  assert.equal(evilPre.headers.get('access-control-allow-origin'), null);
});

test('internal errors are logged, not sent back', async (t) => {
  const { post, logged } = await withFaucet(t);
  await post({ address: '1good', koin: 'boom' });
  assert.deepEqual(logged, ['Faucet: minting failed: unexpected failure']);
});

test('requests for another host name are refused (DNS rebinding)', async (t) => {
  const { port } = await withFaucet(t);
  assert.equal(await rawGet(port, `127.0.0.1:${port}`), 200);
  assert.equal(await rawGet(port, `localhost:${port}`), 200);
  assert.equal(await rawGet(port, `evil.example:${port}`), 421);
  assert.equal(await rawGet(port, '127.0.0.1:1'), 421);
  assert.equal(allowedHost(undefined, 1), false);
  assert.equal(allowedHost('[::1]:5', 5), true);
});

test('the faucet only listens on 127.0.0.1', async (t) => {
  const server = createFaucet(fakeChain());
  await listen(server, 0);
  t.after(() => server.close());
  assert.equal(server.address().address, '127.0.0.1');
});
