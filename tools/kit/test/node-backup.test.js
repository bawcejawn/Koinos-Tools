import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_NODES, backupFetch } from '../src/node-backup.js';

const [A, B] = PUBLIC_NODES;
const read = (extra = {}) => ({ method: 'POST', body: JSON.stringify({ method: 'chain.read_contract' }), ...extra });
const answer = (status) => ({ status, ok: status < 400 });
/** A fetch whose answer per node is a status, an Error to throw, or 'silent'. */
function pretend(plan) {
  const calls = [];
  const fetchFn = (url, init) => {
    calls.push(url);
    const p = plan[url];
    if (p instanceof Error) return Promise.reject(p);
    if (p === 'silent') return new Promise((_, no) => init.signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    return Promise.resolve(answer(p));
  };
  return { calls, fetchFn, plan };
}

test('the second public node answers when the first is down, busy, silent or unreachable, and is then asked first', async () => {
  for (const trouble of [502, 429, new TypeError('Failed to fetch'), 'silent']) {
    const n = pretend({ [A]: trouble, [B]: 200 });
    const f = backupFetch({ fetchFn: n.fetchFn, waitMs: 20 });
    assert.equal((await f(A, read())).status, 200);
    assert.deepEqual(n.calls, [A, B]);
    await f(A, read());
    assert.deepEqual(n.calls, [A, B, B], 'the node that answered is asked first next time');
  }
});

test('a real answer is never second-guessed, and both nodes down is said as it is', async () => {
  const no = pretend({ [A]: 400, [B]: 200 });
  assert.equal((await backupFetch({ fetchFn: no.fetchFn })(A, read())).status, 400);
  assert.deepEqual(no.calls, [A]);
  const down = pretend({ [A]: 502, [B]: 503 });
  assert.equal((await backupFetch({ fetchFn: down.fetchFn })(A, read())).status, 503);
  const gone = pretend({ [A]: new TypeError('Failed to fetch'), [B]: new TypeError('Failed to fetch') });
  await assert.rejects(backupFetch({ fetchFn: gone.fetchFn })(A, read()), /Failed to fetch/);
  const quiet = pretend({ [A]: 'silent', [B]: 'silent' });
  await assert.rejects(backupFetch({ fetchFn: quiet.fetchFn, waitMs: 5 })(A, read()), /no answer from the node/);
});

test('a node the person typed, a data file and a call that is not a read go out once, unchanged', async () => {
  const mine = 'https://my-node.example';
  const n = pretend({ [mine]: 502, [A]: 502, [B]: 200, 'data/latest.json': 404 });
  const f = backupFetch({ fetchFn: n.fetchFn });
  assert.equal((await f(mine, read())).status, 502);
  assert.equal((await f('data/latest.json')).status, 404);
  assert.equal((await f(A, { method: 'POST', body: JSON.stringify({ method: 'chain.submit_transaction' }) })).status, 502);
  assert.deepEqual(n.calls, [mine, 'data/latest.json', A]);
});

test('when the caller stops, no other node is asked', async () => {
  const n = pretend({ [A]: 'silent', [B]: 200 });
  const stop = new AbortController();
  const p = backupFetch({ fetchFn: n.fetchFn })(A, read({ signal: stop.signal }));
  stop.abort();
  await assert.rejects(p, { name: 'AbortError' });
  assert.deepEqual(n.calls, [A]);
});
