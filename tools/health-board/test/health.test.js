import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, MAINNET_CHAIN_ID, READ_METHODS, RpcError, assess, checkNode, isAddress, normalizeNodeUrl, pickReadNode,
  STATUSES, STATUS_TEXT, isUp, producerStats, rateNodes, readRecentBlocks, rpcCall, validateNodeList,
} from '../src/health.js';

const A = '1MNMXmhfqnXMrC7gBcMLKQjUJw3kaJha1F';
const B = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const C = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const NOW = 1_800_000_000_000;

// A pretend node: answers JSON-RPC from a table of methods, and records what was asked.
function fakeNode(handlers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const h = handlers[method];
    if (!h) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Unable to translate request' } }));
    const result = await h(params, init);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

const head = (height, time, id = `0x1220${'ab'.repeat(32)}`) => ({ head_topology: { id, height: String(height), previous: '0x00' }, head_block_time: String(time) });
const chainId = (id = MAINNET_CHAIN_ID) => ({ chain_id: id });

test('only read methods can be called', async () => {
  assert.deepEqual([...READ_METHODS].sort(), ['block_store.get_blocks_by_height', 'chain.get_chain_id', 'chain.get_head_info']);
  for (const method of ['chain.submit_transaction', 'chain.submit_block', 'chain.read_contract', 'p2p.anything']) {
    await assert.rejects(rpcCall('https://n', method, {}, { fetchImpl: () => assert.fail('must not call') }), /not a read method/);
  }
});

test('rpcCall: answers, node errors and failures are told apart', async () => {
  const ok = fakeNode({ 'chain.get_chain_id': () => chainId() });
  assert.deepEqual(await rpcCall('https://n', 'chain.get_chain_id', {}, { fetchImpl: ok }), chainId());
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: ok }), (e) => e instanceof RpcError && e.kind === 'chain' && /Unable to translate/.test(e.message));
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: async () => new Response('nope', { status: 502 }) }), (e) => e.kind === 'http' && e.status === 502);
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: async () => new Response('<html>') }), (e) => e.kind === 'bad-answer');
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: async () => new Response('{"id":1}') }), (e) => e.kind === 'bad-answer');
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: async () => { throw new TypeError('fetch failed'); } }), (e) => e.kind === 'network');
});

test('rpcCall: a node that never answers times out', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  const started = Date.now();
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: hang, timeoutMs: 50 }), (e) => e.kind === 'timeout');
  assert.ok(Date.now() - started < 2000);
});

test('rpcCall: a long error message from a node is cut short', async () => {
  const f = async () => new Response(JSON.stringify({ error: { message: 'x'.repeat(5000) } }));
  await assert.rejects(rpcCall('https://n', 'chain.get_head_info', {}, { fetchImpl: f }), (e) => e.message.length < 300);
});

test('checkNode: a healthy node', async () => {
  let t = NOW;
  const fetchImpl = fakeNode({ 'chain.get_head_info': () => { t += 120; return head(100, NOW - 2000); }, 'chain.get_chain_id': () => chainId() });
  const r = await checkNode('https://n', { fetchImpl, now: () => t });
  assert.deepEqual(r, { url: 'https://n', ok: true, latencyMs: 120, chainId: MAINNET_CHAIN_ID, height: 100, headId: `0x1220${'ab'.repeat(32)}`, headTime: NOW - 2000, lib: null });
});

test('checkNode never throws, and rejects answers with the wrong shape', async () => {
  const bad = [
    { 'chain.get_head_info': () => ({ head_topology: { id: 'x', height: '1' }, head_block_time: '1' }), 'chain.get_chain_id': () => chainId() },
    { 'chain.get_head_info': () => head('-1', NOW), 'chain.get_chain_id': () => chainId() },
    { 'chain.get_head_info': () => head(1, 'soon'), 'chain.get_chain_id': () => chainId() },
    { 'chain.get_head_info': () => head(1, NOW), 'chain.get_chain_id': () => ({ chain_id: '<img src=x>' }) },
    { 'chain.get_head_info': () => head('99999999999999999999', NOW), 'chain.get_chain_id': () => chainId() },
    { 'chain.get_head_info': () => null, 'chain.get_chain_id': () => chainId() },
  ];
  for (const handlers of bad) {
    const r = await checkNode('https://n', { fetchImpl: fakeNode(handlers) });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'bad-answer', r.message);
  }
  const down = await checkNode('https://n', { fetchImpl: async () => { throw new TypeError('x'); } });
  assert.equal(down.ok, false);
  assert.equal(down.error, 'network');
});

const okNode = (url, height, { age = 3000, latencyMs = 100, chain = MAINNET_CHAIN_ID } = {}) => ({ url, ok: true, latencyMs, chainId: chain, height, headId: '0x12', headTime: NOW - age, lib: null });

test('rateNodes: each problem gets its own status, worst first', () => {
  const rated = rateNodes([
    okNode('https://a', 1000),
    okNode('https://b', 1000, { latencyMs: 5000 }),
    okNode('https://c', 1000 - LIMITS.behindBlocks - 1),
    okNode('https://d', 1000 - LIMITS.behindBlocks),
    okNode('https://e', 1000, { age: LIMITS.staleMs + 1 }),
    okNode('https://f', 5000, { chain: 'other' }),
    { url: 'https://g', ok: false, latencyMs: 10000, error: 'timeout', message: 'no answer' },
  ], { now: NOW });
  assert.deepEqual(rated.map((r) => r.status), ['ok', 'slow', 'behind', 'ok', 'stale', 'wrong-chain', 'down']);
  // A node on another chain never sets the "best" height.
  assert.equal(rated[2].behind, LIMITS.behindBlocks + 1);
  assert.equal(rated[5].behind, null);
  assert.equal(rated[0].ageMs, 3000);
});

test('pickReadNode: highest working node, fastest on a tie', () => {
  const rated = rateNodes([okNode('https://a', 999, { latencyMs: 10 }), okNode('https://b', 1000, { latencyMs: 900 }), okNode('https://c', 1000, { latencyMs: 50 }), okNode('https://d', 2000, { chain: 'x' })], { now: NOW });
  assert.equal(pickReadNode(rated).url, 'https://c');
  assert.equal(pickReadNode(rateNodes([{ url: 'https://x', ok: false, latencyMs: 1 }], { now: NOW })), null);
});

function blockStore(headHeight, signerOf = () => A) {
  return (params) => {
    assert.equal(params.return_block, true);
    assert.equal(params.return_receipt, false);
    assert.ok(params.num_blocks <= 1000);
    const items = [];
    for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks && h <= headHeight; h += 1) {
      items.push({ block_id: `0x${h}`, block_height: String(h), block: { header: { height: String(h), timestamp: String(NOW - (headHeight - h) * 3000), signer: signerOf(h) } } });
    }
    return { block_items: items };
  };
}

test('readRecentBlocks reads in small parts, anchored to one head, oldest first', async () => {
  const calls = [];
  const fetchImpl = fakeNode({ 'block_store.get_blocks_by_height': blockStore(1000) }, calls);
  const blocks = await readRecentBlocks('https://n', { headId: '0xhead', headHeight: 1000, count: 450, fetchImpl });
  assert.equal(blocks.length, 450);
  assert.equal(blocks[0].height, 551);
  assert.equal(blocks.at(-1).height, 1000);
  assert.deepEqual(calls.map((c) => [c.params.ancestor_start_height, c.params.num_blocks]), [[551, 200], [751, 200], [951, 50]]);
  assert.ok(calls.every((c) => c.params.head_block_id === '0xhead'));
  // Never more than the limit, and never below block 1.
  const big = fakeNode({ 'block_store.get_blocks_by_height': blockStore(5000) });
  assert.equal((await readRecentBlocks('https://n', { headId: '0x', headHeight: 5000, count: 99999, fetchImpl: big })).length, LIMITS.maxBlocks);
  assert.equal((await readRecentBlocks('https://n', { headId: '0x', headHeight: 7, count: 500, fetchImpl })).length, 7);
});

test('readRecentBlocks refuses gaps and bad signers', async () => {
  const gap = fakeNode({ 'block_store.get_blocks_by_height': (p) => ({ block_items: blockStore(1000)(p).block_items.filter((b) => b.block_height !== '990') }) });
  await assert.rejects(readRecentBlocks('https://n', { headId: '0x', headHeight: 1000, count: 100, fetchImpl: gap }), /did not return/);
  const dup = fakeNode({ 'block_store.get_blocks_by_height': (p) => ({ block_items: blockStore(1000)(p).block_items.map((b) => (b.block_height === '990' ? { ...b, block_height: '991' } : b)) }) });
  await assert.rejects(readRecentBlocks('https://n', { headId: '0x', headHeight: 1000, count: 100, fetchImpl: dup }), /skipped/);
  const short = fakeNode({ 'block_store.get_blocks_by_height': () => ({ block_items: [] }) });
  await assert.rejects(readRecentBlocks('https://n', { headId: '0x', headHeight: 1000, count: 100, fetchImpl: short }), /did not return/);
  const evil = fakeNode({ 'block_store.get_blocks_by_height': blockStore(1000, () => '<script>') });
  await assert.rejects(readRecentBlocks('https://n', { headId: '0x', headHeight: 1000, count: 10, fetchImpl: evil }), /signer/);
});

test('producerStats counts blocks per producer, most first', () => {
  const blocks = [];
  for (let h = 1; h <= 10; h += 1) blocks.push({ height: h, id: String(h), time: h * 1000, signer: h <= 6 ? A : h <= 9 ? B : C });
  const s = producerStats(blocks);
  assert.deepEqual(s.window, { blocks: 10, fromHeight: 1, toHeight: 10, fromTime: 1000, toTime: 10000 });
  assert.deepEqual(s.producers.map((p) => [p.address, p.blocks, p.share, p.lastHeight]), [[A, 6, 0.6, 6], [B, 3, 0.3, 9], [C, 1, 0.1, 10]]);
  assert.equal(producerStats([]).window.blocks, 0);
});

const rate = (list) => rateNodes(list, { now: NOW });
const stats = (signers) => producerStats(signers.map((s, i) => ({ height: i + 1, id: String(i), time: i, signer: s })));

test('assess: healthy network, no alerts', () => {
  assert.deepEqual(assess({ nodes: rate([okNode('https://a', 10), okNode('https://b', 10)]), producers: stats([...Array(60).fill(A), ...Array(60).fill(B)]) }), []);
});

test('assess: every kind of alert, with stable keys', () => {
  const nodes = rate([okNode('https://a', 1000), { url: 'https://b', ok: false, latencyMs: 1, error: 'timeout' }, okNode('https://c', 900)]);
  nodes[1].name = 'Node B';
  const alerts = assess({ nodes, producers: stats([...Array(80).fill(A), ...Array(40).fill(B)]), watch: [C, B] });
  assert.deepEqual(alerts.map((a) => a.key), ['node-down:https://b', 'node-behind:https://c', `producer-dominant:${A}`, `producer-missing:${C}`]);
  assert.match(alerts[0].text, /^Node B: Not answering/);
  assert.match(alerts[2].text, /67% of the last 120 blocks/);
  assert.ok(alerts.every((a) => a.level === 'warning'));
});

test('assess: too few blocks to judge producers', () => {
  assert.deepEqual(assess({ nodes: rate([okNode('https://a', 10)]), producers: stats(Array(50).fill(A)), watch: [C] }), []);
});

test('assess: the whole network down or stuck is one critical alert', () => {
  const down = assess({ nodes: rate([{ url: 'https://a', ok: false, latencyMs: 1 }, okNode('https://b', 5, { chain: 'other' })]) });
  assert.equal(down[0].key, 'all-down:network');
  assert.equal(down[0].level, 'critical');
  const stuck = assess({ nodes: rate([okNode('https://a', 10, { age: 600_000 }), okNode('https://b', 10, { age: 700_000 })]) });
  assert.deepEqual(stuck.map((a) => a.key), ['chain-stalled:network']);
  // One stuck node while others are fine is that node's problem.
  const one = assess({ nodes: rate([okNode('https://a', 10, { age: 600_000 }), okNode('https://b', 12)]) });
  assert.deepEqual(one.map((a) => a.key), ['node-stale:https://a']);
});

test('isAddress', () => {
  assert.ok(isAddress(A));
  for (const bad of ['', '0x12', `${A}<`, 'I'.repeat(34), 12, null]) assert.equal(isAddress(bad), false);
});

test('normalizeNodeUrl: https anywhere, http only on this computer, nothing hidden', () => {
  assert.equal(normalizeNodeUrl(' https://api.koinos.io/ '), 'https://api.koinos.io');
  assert.equal(normalizeNodeUrl('https://example.com/rpc/'), 'https://example.com/rpc');
  assert.equal(normalizeNodeUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assert.equal(normalizeNodeUrl('http://localhost:8080'), 'http://localhost:8080');
  for (const bad of ['http://example.com', 'javascript:alert(1)', 'ftp://x.io', 'https://user:pw@x.io', 'https://x.io/?key=1', 'https://x.io/#a', 'not a url', 'file:///etc/passwd']) {
    assert.throws(() => normalizeNodeUrl(bad), Error, bad);
  }
});

test('validateNodeList catches every kind of mistake', () => {
  const good = () => ({ format: 'koinos-node-list/1', chainId: MAINNET_CHAIN_ID, nodes: [{ name: 'api.example.com', url: 'https://api.example.com', operator: 'Example', source: 'https://example.com' }] });
  assert.deepEqual(validateNodeList(good()), []);
  const cases = [
    [(l) => { l.format = 'x'; }, /format/],
    [(l) => { l.chainId = ''; }, /chainId/],
    [(l) => { l.nodes = []; }, /non-empty/],
    [(l) => { l.nodes[0].url = 'http://127.0.0.1:8080'; }, /https/],
    [(l) => { l.nodes[0].url = 'https://api.example.com/'; }, /written as/],
    [(l) => { l.nodes.push({ ...l.nodes[0] }); }, /twice/],
    [(l) => { l.nodes[0].name = '<b>x</b>'; }, /name/],
    [(l) => { l.nodes[0].operator = ''; }, /operator/],
    [(l) => { l.nodes[0].source = 'javascript:x'; }, /source/],
  ];
  for (const [change, expected] of cases) {
    const l = good();
    change(l);
    assert.match(validateNodeList(l).join('\n'), expected);
  }
  assert.deepEqual(validateNodeList(null), ['the node list is not a JSON object']);
});

test('AB-132: one lying node (a huge height, or a head time in the future) is untrusted; honest nodes stay ok', () => {
  const now = 1_765_000_000_000;
  const node = (url, height, headTime = now - 3000) => ({ url, ok: true, latencyMs: 100, chainId: MAINNET_CHAIN_ID, height, headId: '0xab', headTime });
  const rated = rateNodes([node('https://a', 30_000_000), node('https://b', 30_000_001), node('https://liar', 1e12, now + 86_400_000)], { now });
  assert.deepEqual(rated.map((r) => r.status), ['ok', 'ok', 'untrusted']);
  assert.deepEqual(rated.map((r) => r.behind), [1, 0, null]);
  assert.equal(pickReadNode(rated).url, 'https://b');
  // a huge height with an honest-looking time, or an honest height with a time in the future: each is untrusted alone
  const two = rateNodes([node('https://a', 30_000_000), node('https://tall', 30_000_000 + 101), node('https://early', 30_000_000, now + 61_000)], { now });
  assert.deepEqual(two.map((r) => r.status), ['ok', 'untrusted', 'untrusted']);
  // within the limits it is just the best node: a little ahead, or a clock a little fast
  const fine = rateNodes([node('https://a', 30_000_000), node('https://b', 30_000_100, now + 59_000)], { now });
  assert.deepEqual(fine.map((r) => r.status), ['behind', 'ok']);
  // alerts: the liar is reported, the honest nodes are not
  const alerts = assess({ nodes: rated });
  assert.deepEqual(alerts.map((a) => a.key), ['node-untrusted:https://liar']);
  assert.ok(STATUSES.includes('untrusted') && STATUS_TEXT.untrusted && !isUp('untrusted'));
});
