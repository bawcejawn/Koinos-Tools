import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FALLBACK_URLS, MAINNET_CHAIN_ID, MAX_AGE_MS, PUBLISHED_URL, RPC_NODES_FORMAT, WRITE_METHODS, buildRpcNodes, createReadClient, loadNodes,
  nodeListEntry, pickNodes, validateRpcNodes,
} from '../src/rpc-nodes.js';
import { main } from '../src/cli.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const A = 'https://a.example';
const B = 'https://b.example';
const C = 'https://c.example';
const list = {
  format: 'koinos-node-list/1',
  chainId: MAINNET_CHAIN_ID,
  nodes: [A, B, C].map((url, i) => ({ name: `node ${i}`, url, operator: `Op ${i}`, source: 'https://example.com' })),
};
const NOW = 1_800_000_000_000;
const checked = (url, status, latencyMs = 100, extra = {}) => ({ url, status, ok: status !== 'down', latencyMs, height: 100, behind: 0, ...extra });

test('the fallback list is the health board list, and the published address is on this site', () => {
  assert.deepEqual([...FALLBACK_URLS], read('site/health-board/nodes.json').nodes.map((n) => n.url));
  assert.match(PUBLISHED_URL, /^https:\/\/koinos-tools\.pages\.dev\/rpc-nodes\/data\/rpc-nodes\.json$/);
});

test('buildRpcNodes ranks usable first, then uptime, then speed', () => {
  const latest = { checkedAt: NOW, nodes: [checked(A, 'down'), checked(B, 'ok', 900), checked(C, 'ok', 200)] };
  const entry = (t, a, b, c) => ({ t, nodes: { [A]: [a], [B]: [b], [C]: [c] } });
  const history = { entries: [entry(NOW - 3 * 24 * 3600_000, 'ok', 'ok', 'down'), entry(NOW - 3600_000, 'ok', 'ok', 'down'), entry(NOW, 'down', 'ok', 'ok')] };
  const r = buildRpcNodes({ list, latest, history });
  assert.equal(r.format, RPC_NODES_FORMAT);
  assert.equal(r.checkedAt, NOW);
  // B and C are both ok; B was up every check of the last day, C half: B first despite being slower.
  assert.deepEqual(r.order, [B, C, A]);
  const b = r.nodes[0];
  assert.deepEqual([b.usable, b.uptimeDay, b.uptimeTwoWeeks, b.latencyMs, b.operator], [true, 1, 1, 900, 'Op 1']);
  assert.equal(r.nodes[1].uptimeDay, 0.5);
  assert.equal(r.nodes[1].uptimeTwoWeeks, 0.333);
  assert.equal(r.nodes[2].usable, false);
  assert.deepEqual(validateRpcNodes(r), []);
  // A node missing from the check counts as down; no history means no uptime.
  const r2 = buildRpcNodes({ list, latest: { checkedAt: NOW, nodes: [checked(C, 'slow')] }, history: { entries: [] } });
  assert.deepEqual(r2.order, [C, A, B]);
  assert.equal(r2.nodes[1].status, 'down');
  assert.equal(r2.nodes[0].uptimeDay, null);
  assert.throws(() => buildRpcNodes({ list: { ...list, nodes: [] }, latest, history }), /node list has problems/);
});

test('validateRpcNodes refuses broken or unsafe files', () => {
  const good = buildRpcNodes({ list, latest: { checkedAt: NOW, nodes: [] }, history: { entries: [] } });
  assert.deepEqual(validateRpcNodes(good), []);
  assert.ok(validateRpcNodes(null).length);
  assert.ok(validateRpcNodes({ ...good, format: 'x' }).length);
  assert.ok(validateRpcNodes({ ...good, nodes: [] }).length);
  assert.ok(validateRpcNodes({ ...good, checkedAt: 'soon' }).length);
  assert.ok(validateRpcNodes({ ...good, nodes: [{ ...good.nodes[0], url: 'http://evil.example' }, ...good.nodes.slice(1)] }).length);
  assert.ok(validateRpcNodes({ ...good, nodes: [{ ...good.nodes[0], url: 'https://u:p@evil.example' }, ...good.nodes.slice(1)] }).length);
  assert.ok(validateRpcNodes({ ...good, order: [A, A, B] }).length);
  assert.ok(validateRpcNodes({ ...good, order: [A, B, 'https://other.example'] }).length);
  assert.ok(validateRpcNodes({ ...good, nodes: good.nodes.map((n) => ({ ...n, status: 'great' })) }).length);
});

test('pickNodes: usable nodes first; a bad, old or other-chain file means the fallback', () => {
  const latest = { checkedAt: NOW, nodes: [checked(A, 'down'), checked(B, 'behind'), checked(C, 'ok')] };
  const data = buildRpcNodes({ list, latest, history: { entries: [] } });
  assert.deepEqual(pickNodes(data, { now: NOW }), { urls: [C, B, A], fromFile: true, checkedAt: NOW });
  assert.deepEqual(pickNodes(data, { now: NOW + MAX_AGE_MS + 1 }).urls, [...FALLBACK_URLS]);
  assert.equal(pickNodes(data, { now: NOW, chainId: 'other' }).fromFile, false);
  // AB-123: another spelling of the mainnet id (standard base64, no padding) is still mainnet
  assert.equal(pickNodes(data, { now: NOW, chainId: MAINNET_CHAIN_ID.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '') }).fromFile, true);
  assert.deepEqual(pickNodes({ junk: 1 }, { now: NOW, fallback: [B] }), { urls: [B], fromFile: false });
  // A file claiming a node is usable while its status says down is not believed.
  const lying = { ...data, nodes: data.nodes.map((n) => ({ ...n, usable: true })) };
  assert.deepEqual(pickNodes(lying, { now: NOW }).urls, [C, B, A]);
});

test('loadNodes never throws', async () => {
  const data = buildRpcNodes({ list, latest: { checkedAt: NOW, nodes: [checked(B, 'ok')] }, history: { entries: [] } });
  const ok = await loadNodes({ now: NOW, fetchImpl: async () => new Response(JSON.stringify(data)) });
  assert.deepEqual(ok.urls[0], B);
  const down = await loadNodes({ now: NOW, fetchImpl: async () => { throw new Error('offline'); } });
  assert.deepEqual(down.urls, [...FALLBACK_URLS]);
  assert.match(down.problem, /offline/);
  assert.match((await loadNodes({ fetchImpl: async () => new Response('nope', { status: 404 }) })).problem, /HTTP 404/);
  assert.equal((await loadNodes({ fetchImpl: async () => new Response('not json') })).fromFile, false);
});

// Fake nodes: each URL behaves as told; records every call.
function fakeNodes(behaviour) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push([url, body.method]);
    const b = behaviour[url];
    if (b === 'down') throw new TypeError('fetch failed');
    if (b === 'hang') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    if (b === '502') return new Response('bad gateway', { status: 502 });
    if (b === 'garbage') return new Response('<html>');
    if (b === 'refuse') return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'contract does not exist' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { from: url } }));
  };
  return { fetchImpl, calls };
}

test('createReadClient: fails over on node problems, not on chain refusals', async () => {
  let t = 0;
  const f = fakeNodes({ [A]: 'down', [B]: 'hang', [C]: 'ok' });
  const client = createReadClient([A, B, C], { fetchImpl: f.fetchImpl, timeoutMs: 20, cooldownMs: 1000, now: () => t });
  assert.deepEqual(await client.call('chain.get_head_info'), { from: C });
  assert.equal(client.current, C);
  // Next call starts at the node that worked; the failed ones rest.
  f.calls.length = 0;
  await client.call('chain.get_chain_id');
  assert.deepEqual(f.calls, [[C, 'chain.get_chain_id']]);
  // The chain refuses: two nodes give the same error, so it stops there.
  const r = fakeNodes({ [A]: 'refuse', [B]: 'refuse', [C]: 'ok' });
  const c2 = createReadClient([A, B, C], { fetchImpl: r.fetchImpl });
  await assert.rejects(c2.call('chain.read_contract', {}), (e) => e.kind === 'chain' && /contract does not exist/.test(e.message));
  assert.equal(r.calls.length, 2);
  // Only one node answers with an error (its backend is broken): the next node is asked.
  const broken = fakeNodes({ [A]: 'refuse', [B]: 'ok' });
  const c4 = createReadClient([A, B], { fetchImpl: broken.fetchImpl });
  assert.deepEqual(await c4.call('chain.get_head_info'), { from: B });
  assert.equal(c4.current, B);
  // Every node gives that error: it is returned.
  await assert.rejects(createReadClient([A], { fetchImpl: r.fetchImpl }).call('chain.read_contract', {}), /contract does not exist/);
  // Every node fails: one clear error listing each.
  const all = fakeNodes({ [A]: '502', [B]: 'garbage' });
  await assert.rejects(createReadClient([A, B], { fetchImpl: all.fetchImpl }).call('chain.get_head_info'), /no node answered \(https:\/\/a\.example: HTTP 502; https:\/\/b\.example: the answer is not JSON\)/);
  // When every node is resting, they are still tried rather than giving up.
  t = 0;
  const flaky = { [A]: 'down' };
  const c3 = createReadClient([A], { fetchImpl: fakeNodes(flaky).fetchImpl, cooldownMs: 10_000, now: () => t });
  await assert.rejects(c3.call('chain.get_head_info'));
  flaky[A] = 'ok';
  assert.deepEqual(await c3.call('chain.get_head_info'), { from: A });
});

test('review fixes: a node that sends headers and then stalls is a timeout', async () => {
  const stall = async (url, init) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('{'));
      init.signal.addEventListener('abort', () => c.error(new Error('aborted')));
    },
  }));
  const f = fakeNodes({ [B]: 'ok' });
  const client = createReadClient([A, B], { fetchImpl: (u, i) => (u === A ? stall(u, i) : f.fetchImpl(u, i)), timeoutMs: 50 });
  assert.deepEqual(await client.call('chain.get_head_info'), { from: B });
  const { rpcCall } = await import('../../health-board/src/health.js');
  await assert.rejects(rpcCall(A, 'chain.get_head_info', {}, { fetchImpl: stall, timeoutMs: 50 }), /no answer within/);
});

test('review fixes: a file dated in the future or with too many nodes is not trusted', () => {
  const data = buildRpcNodes({ list, latest: { checkedAt: NOW, nodes: [checked(C, 'ok')] }, history: { entries: [] } });
  assert.equal(pickNodes(data, { now: NOW - 3600_000 }).fromFile, false);
  assert.equal(pickNodes(data, { now: NOW - 60_000 }).fromFile, true);
  const many = Array.from({ length: 51 }, (_, i) => ({ ...data.nodes[0], url: `https://n${i}.example` }));
  assert.match(validateRpcNodes({ ...data, nodes: many, order: many.map((n) => n.url) }).join(), /at most 50/);
});

test('review fixes: a long or odd host name still gives a valid entry', () => {
  const e = nodeListEntry({ url: `https://${'a'.repeat(70)}.example`, operator: 'Me', source: 'https://x.example' });
  assert.ok(e.name.length <= 60);
  assert.equal(nodeListEntry({ url: 'https://my_node.example', operator: 'Me', source: 'https://x.example' }).name, 'my-node.example');
});

test('createReadClient never sends a transaction or a block', async () => {
  const f = fakeNodes({ [A]: 'ok' });
  const client = createReadClient([A], { fetchImpl: f.fetchImpl });
  for (const m of WRITE_METHODS) await assert.rejects(client.call(m, {}), /never retried on another node/);
  await assert.rejects(client.call('not a method'), /not a node method/);
  assert.equal(f.calls.length, 0);
  assert.throws(() => createReadClient([]), /at least one/);
  assert.throws(() => createReadClient(['http://evil.example']), /https/);
});

test('nodeListEntry: a checked, plain entry for nodes.json', () => {
  assert.deepEqual(nodeListEntry({ url: 'https://rpc.mynode.example/', operator: 'My Project', source: 'https://mynode.example/about' }), {
    name: 'rpc.mynode.example', url: 'https://rpc.mynode.example', operator: 'My Project', source: 'https://mynode.example/about',
  });
  assert.throws(() => nodeListEntry({ url: 'http://127.0.0.1:8080', operator: 'Me', source: 'https://x.example' }), /https/);
  assert.throws(() => nodeListEntry({ url: 'https://a.example', operator: '<b>x</b>', source: 'https://x.example' }), /Operator/);
  assert.throws(() => nodeListEntry({ url: 'https://a.example', operator: 'Me', source: 'javascript:alert(1)' }), /Link/);
  assert.throws(() => nodeListEntry({ url: 'https://a.example', operator: 'Me', source: 'https://x.example/"><script>' }), /Link/);
});

test('cli main: published order, then a check of each node now; read only', async () => {
  const data = buildRpcNodes({ list: read('site/health-board/nodes.json'), latest: { checkedAt: NOW, nodes: [checked('https://api.koinosblocks.com', 'ok')] }, history: { entries: [] } });
  const methods = new Set();
  const fetchImpl = async (url, init) => {
    if (url === PUBLISHED_URL) return new Response(JSON.stringify(data));
    const { method } = JSON.parse(init.body);
    methods.add(method);
    const result = method === 'chain.get_chain_id' ? { chain_id: MAINNET_CHAIN_ID } : { head_topology: { id: `0x1220${'ab'.repeat(32)}`, height: '42' }, head_block_time: String(NOW) };
    return new Response(JSON.stringify({ result }));
  };
  const lines = [];
  const { picked } = await main({ fetchImpl, log: (l) => lines.push(l), now: () => NOW + 60_000 });
  assert.equal(picked.fromFile, true);
  assert.match(lines[0], /published by GitHub \(1 min ago\)/);
  assert.match(lines[1], /^1\. https:\/\/api\.koinosblocks\.com {2}now: Working, block 42/);
  assert.deepEqual([...methods].sort(), ['chain.get_chain_id', 'chain.get_head_info']);
});
