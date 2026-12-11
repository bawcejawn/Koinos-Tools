import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Provider } from 'koilib';
import { TimeoutProvider, NodeError, SubmitUnknownError, DEFAULT_TIMEOUTS, unwrapJsonRpc } from '../src/index.js';

const A = 'http://node-a.test';
const B = 'http://node-b.test';

const jsonResponse = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

// A fake fetch: handlers[url] answers each request; records every call.
function fakeFetch(handlers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), signal: init.signal });
    const handler = handlers[url];
    if (!handler) throw new TypeError('fetch failed');
    return handler(init);
  };
  return { fetch, calls };
}

// Never answers until aborted, like a node that hangs.
const hang = (init) => new Promise((_, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
});

const fast = { readMs: 50, slowMs: 80, submitMs: 100 };

test('is a koilib Provider and returns results', async () => {
  const { fetch, calls } = fakeFetch({ [A]: () => jsonResponse({ jsonrpc: '2.0', id: 1, result: { chain_id: 'abc' } }) });
  const p = new TimeoutProvider(A, { fetch });
  assert.ok(p instanceof Provider);
  assert.deepEqual(p.rpcNodes, [A]);
  assert.equal(await p.getChainId(), 'abc');
  assert.equal(calls[0].body.method, 'chain.get_chain_id');
  assert.equal(calls[0].body.jsonrpc, '2.0');
  assert.ok(calls[0].signal instanceof AbortSignal);
});

test('default time limits', () => {
  assert.deepEqual({ ...DEFAULT_TIMEOUTS }, { readMs: 10_000, slowMs: 20_000, submitMs: 30_000, returnToFirstMs: 60_000 });
  const p = new TimeoutProvider(A);
  assert.equal(p.timeoutFor('chain.get_head_info'), 10_000);
  assert.equal(p.timeoutFor('account_history.get_account_history'), 20_000);
  assert.equal(p.timeoutFor('chain.submit_transaction'), 30_000);
  assert.equal(p.timeoutFor('chain.submit_block'), 30_000);
});

test('a chain error has the same text as koilib and does not fail over', async () => {
  const error = { code: -32603, message: 'insufficient pending account resources', data: '{"code":104}' };
  const { fetch, calls } = fakeFetch({
    [A]: () => jsonResponse({ jsonrpc: '2.0', id: 1, error }, 500),
    [B]: () => jsonResponse({ jsonrpc: '2.0', id: 1, result: {} }),
  });
  const p = new TimeoutProvider([A, B], { fetch });
  await assert.rejects(p.call('chain.get_head_info', {}), { message: '{"error":"insufficient pending account resources","code":104}' });
  assert.equal(calls.length, 1);
  assert.equal(p.currentNodeId, 0);
  // same as koilib's own formatting
  assert.throws(() => unwrapJsonRpc({ error }), { message: '{"error":"insufficient pending account resources","code":104}' });
  assert.throws(() => unwrapJsonRpc({ error: { message: 'plain' } }), { message: 'plain' });
  assert.throws(() => unwrapJsonRpc({ error: { message: 'm', data: 'not json' } }), { message: '{"error":"m","data":"not json"}' });
  assert.throws(() => unwrapJsonRpc({}), { message: 'undefined error' });
  assert.equal(unwrapJsonRpc({ result: 0 }), 0);
});

test('a node that hangs times out and the call moves to the next node', async () => {
  const { fetch, calls } = fakeFetch({ [A]: hang, [B]: () => jsonResponse({ result: { ok: true } }) });
  const seen = [];
  const p = new TimeoutProvider([A, B], { ...fast, fetch });
  p.onError = (err, from, to) => { seen.push([err.kind, from, to]); return false; };
  const started = Date.now();
  assert.deepEqual(await p.call('chain.get_head_info', {}), { ok: true });
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual(seen, [['timeout', A, B]]);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].signal.aborted);
  assert.equal(p.currentNodeId, 1);
});

test('one node that hangs gives a timeout NodeError', async () => {
  const { fetch } = fakeFetch({ [A]: hang });
  const p = new TimeoutProvider(A, { ...fast, fetch });
  await assert.rejects(p.call('chain.get_head_info', {}), (e) => e instanceof NodeError && e.kind === 'timeout' && /did not answer within 0.05 seconds/.test(e.message) && e.node === A);
});

test('network errors, HTTP errors and non-JSON-RPC answers count as node failures', async () => {
  const cases = [
    [() => { throw new TypeError('fetch failed'); }, 'network'],
    [() => jsonResponse('<html>Too many requests</html>', 429), 'http'],
    [() => jsonResponse('', 502), 'http'],
    [() => jsonResponse('not json'), 'not-json-rpc'],
    [() => jsonResponse({ hello: 1 }), 'not-json-rpc'],
    [() => jsonResponse('null'), 'not-json-rpc'],
  ];
  for (const [handler, kind] of cases) {
    const { fetch, calls } = fakeFetch({ [A]: handler, [B]: () => jsonResponse({ result: 'fine' }) });
    const p = new TimeoutProvider([A, B], { ...fast, fetch });
    assert.equal(await p.call('chain.get_head_info', {}), 'fine', kind);
    assert.equal(calls.length, 2);
    const single = new TimeoutProvider(A, { ...fast, fetch });
    await assert.rejects(single.call('x', {}), (e) => e instanceof NodeError && e.kind === kind);
  }
});

test('when every node fails, the error lists each one and each node is tried once', async () => {
  const { fetch, calls } = fakeFetch({ [A]: hang, [B]: () => jsonResponse('oops', 503) });
  const p = new TimeoutProvider([A, B], { ...fast, fetch });
  await assert.rejects(p.call('chain.get_head_info', {}), (e) => {
    assert.ok(e instanceof NodeError);
    assert.equal(e.failures.length, 2);
    assert.match(e.message, /No Koinos node answered/);
    assert.match(e.message, /node-a\.test/);
    assert.match(e.message, /node-b\.test/);
    return true;
  });
  assert.equal(calls.length, 2);
});

test('onError returning true stops after the first failure, like koilib', async () => {
  const { fetch, calls } = fakeFetch({ [A]: hang, [B]: () => jsonResponse({ result: 1 }) });
  const p = new TimeoutProvider([A, B], { ...fast, fetch });
  p.onError = () => true;
  await assert.rejects(p.call('chain.get_head_info', {}), { kind: 'timeout' });
  assert.equal(calls.length, 1);
});

test('a submit is never sent twice, and the error carries the transaction id', async () => {
  for (const handler of [hang, () => { throw new TypeError('fetch failed'); }, () => jsonResponse('bad gateway', 502)]) {
    const { fetch, calls } = fakeFetch({ [A]: handler, [B]: () => jsonResponse({ result: { receipt: {} } }) });
    const p = new TimeoutProvider([A, B], { ...fast, fetch });
    await assert.rejects(
      p.call('chain.submit_transaction', { transaction: { id: '0x1220abc' }, broadcast: true }),
      (e) => e instanceof SubmitUnknownError && e.txId === '0x1220abc' && e.node === A && /may still have gone through/i.test(e.message) && e.cause instanceof NodeError,
    );
    assert.equal(calls.length, 1);
  }
  const { fetch } = fakeFetch({ [A]: hang });
  const p = new TimeoutProvider(A, { ...fast, fetch });
  await assert.rejects(p.call('chain.submit_block', { block: {} }), (e) => e instanceof SubmitUnknownError && /the block/.test(e.message) && e.txId === undefined);
});

test('a dry run (broadcast false) goes to one node only: its signed copy is never handed to a second node (AB-146)', async () => {
  const { fetch, calls } = fakeFetch({ [A]: hang, [B]: () => jsonResponse({ result: { receipt: { rc_used: '1' } } }) });
  const p = new TimeoutProvider([A, B], { ...fast, fetch });
  await assert.rejects(p.call('chain.submit_transaction', { transaction: { id: 'x' }, broadcast: false }), (e) => e instanceof NodeError && !(e instanceof SubmitUnknownError));
  assert.equal(calls.length, 1);
  const ok = fakeFetch({ [A]: () => jsonResponse({ result: { receipt: { rc_used: '1' } } }) });
  assert.deepEqual(await new TimeoutProvider([A, B], { ...fast, fetch: ok.fetch }).call('chain.submit_transaction', { transaction: { id: 'x' }, broadcast: false }), { receipt: { rc_used: '1' } });
  // but broadcast true, or broadcast left out (the node's default is to broadcast), is never retried
  for (const params of [{ transaction: { id: 'x' }, broadcast: true }, { transaction: { id: 'x' } }]) {
    const f = fakeFetch({ [A]: hang, [B]: () => jsonResponse({ result: {} }) });
    const q = new TimeoutProvider([A, B], { ...fast, fetch: f.fetch });
    await assert.rejects(q.call('chain.submit_transaction', params), SubmitUnknownError);
    assert.equal(f.calls.length, 1);
  }
});

test('a fetch that ignores the abort signal still cannot hang the call', async () => {
  const fetch = () => new Promise(() => {}); // never settles, ignores the signal
  const p = new TimeoutProvider(A, { ...fast, fetch });
  await assert.rejects(p.call('m', {}), { name: 'NodeError', kind: 'timeout' });
  // a body that never finishes reading
  const slowBody = async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) });
  const q = new TimeoutProvider(A, { ...fast, fetch: slowBody });
  await assert.rejects(q.call('m', {}), { name: 'NodeError', kind: 'timeout' });
});

test('a submit gets the longer time limit', async () => {
  let aborted = 0;
  const slow = (ms) => (init) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(jsonResponse({ result: { receipt: { id: 'x' } } })), ms);
    init.signal.addEventListener('abort', () => { aborted++; clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); });
  });
  const { fetch } = fakeFetch({ [A]: slow(70) });
  const p = new TimeoutProvider(A, { ...fast, fetch });
  // 70 ms: too slow for a read (50 ms), fine for a submit (100 ms)
  await assert.rejects(p.call('chain.get_head_info', {}), { kind: 'timeout' });
  assert.deepEqual(await p.call('chain.submit_transaction', { transaction: { id: 'x' } }), { receipt: { id: 'x' } });
  assert.equal(aborted, 1);
});

test('after a failover it goes back to the first node once returnToFirstMs has passed', async () => {
  let clock = 0; // a clock that starts at 0 must work too
  let aDown = true;
  const { fetch, calls } = fakeFetch({
    [A]: (init) => (aDown ? hang(init) : jsonResponse({ result: 'A' })),
    [B]: () => jsonResponse({ result: 'B' }),
  });
  const p = new TimeoutProvider([A, B], { ...fast, returnToFirstMs: 60_000, fetch, now: () => clock });
  assert.equal(await p.call('m', {}), 'B');
  aDown = false;
  clock += 59_000;
  assert.equal(await p.call('m', {}), 'B');
  clock += 1_000;
  assert.equal(await p.call('m', {}), 'A');
  assert.deepEqual(calls.map((c) => c.url), [A, B, B, A]);
});

test('request ids count up so answers can be told apart', async () => {
  const { fetch, calls } = fakeFetch({ [A]: () => jsonResponse({ result: 1 }) });
  const p = new TimeoutProvider(A, { fetch });
  await p.call('m', {});
  await p.call('m', {});
  assert.deepEqual(calls.map((c) => c.body.id), [1, 2]);
});

test('bad options are refused', () => {
  assert.throws(() => new TimeoutProvider([]), /at least one node/);
  assert.throws(() => new TimeoutProvider('api.koinos.io'), /http/);
  assert.throws(() => new TimeoutProvider(['javascript:alert(1)']), /http/);
  assert.throws(() => new TimeoutProvider([42]), /http/);
  for (const bad of [0, -1, Infinity, NaN, '10', 10 * 60_000 + 1]) {
    assert.throws(() => new TimeoutProvider(A, { readMs: bad }), /readMs/);
  }
  assert.deepEqual(new TimeoutProvider([A, A, B]).rpcNodes, [A, B]);
});

test('works against a real HTTP server that never answers (no hanging timers)', async (t) => {
  const sockets = new Set();
  const server = createServer(() => {}); // accepts, never answers
  server.on('connection', (s) => sockets.add(s));
  const good = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { id } = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { head_topology: { height: '7' } } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => good.listen(0, '127.0.0.1', r));
  t.after(() => {
    for (const s of sockets) s.destroy();
    server.close();
    good.close();
  });
  const dead = `http://127.0.0.1:${server.address().port}`;
  const live = `http://127.0.0.1:${good.address().port}`;
  const p = new TimeoutProvider([dead, live], { readMs: 300 });
  const head = await p.getHeadInfo();
  assert.equal(head.head_topology.height, '7');
  const only = new TimeoutProvider(dead, { readMs: 300 });
  await assert.rejects(only.getHeadInfo(), { name: 'NodeError', kind: 'timeout' });
});
