import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAINNET_CHAIN_ID } from '../src/health.js';
import { HISTORY_FORMAT, LATEST_FORMAT, emptyHistory } from '../src/history.js';
import { loadPrevious, runCheck } from '../src/cli.js';

const A = '1MNMXmhfqnXMrC7gBcMLKQjUJw3kaJha1F';
const B = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const NOW = 1_800_000_000_000;
const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

const list = (urls) => ({ format: 'koinos-node-list/1', chainId: MAINNET_CHAIN_ID, nodes: urls.map((url, i) => ({ name: `node ${i}`, url, operator: 'Test', source: 'https://example.com' })) });

// A pretend mainnet: node "good" works, "down" fails, every block alternates between two producers.
function network({ head = 2000, down = ['https://down.example'] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method });
    if (down.includes(url)) throw new TypeError('fetch failed');
    let result;
    if (method === 'chain.get_head_info') result = { head_topology: { id: '0x1220ab', height: String(head) }, head_block_time: String(NOW - 1000) };
    else if (method === 'chain.get_chain_id') result = { chain_id: MAINNET_CHAIN_ID };
    else if (method === 'block_store.get_blocks_by_height') {
      const items = [];
      for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks; h += 1) {
        items.push({ block_id: `0x${h}`, block_height: String(h), block: { header: { timestamp: String(NOW - (head - h) * 3000), signer: h % 2 ? A : B } } });
      }
      result = { block_items: items };
    } else assert.fail(`unexpected method ${method}`);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
  return { fetchImpl, calls };
}

test('runCheck: nodes, producers, alerts, history and the issue plan', async () => {
  const nodes = list(['https://good.example', 'https://down.example']);
  const { fetchImpl, calls } = network();
  const first = await runCheck({ list: nodes, previous: emptyHistory(), blocks: 300, fetchImpl, now: () => NOW });
  assert.equal(first.latest.format, LATEST_FORMAT);
  assert.deepEqual(first.latest.nodes.map((n) => [n.name, n.status]), [['node 0', 'ok'], ['node 1', 'down']]);
  assert.equal(first.latest.producers.node, 'https://good.example');
  assert.equal(first.latest.producers.window.blocks, 300);
  assert.deepEqual(first.latest.producers.producers.map((p) => [p.address, p.blocks]), [[B, 150], [A, 150]]);
  assert.deepEqual(first.latest.alerts.map((a) => a.key), ['node-down:https://down.example']);
  assert.deepEqual(first.latest.confirmed, []);
  assert.equal(first.plan.action, 'none');
  // Only read methods, and blocks only from the working node.
  assert.ok(calls.every((c) => ['chain.get_head_info', 'chain.get_chain_id', 'block_store.get_blocks_by_height'].includes(c.method)));
  assert.ok(calls.filter((c) => c.method.startsWith('block_store')).every((c) => c.url === 'https://good.example'));

  // Second check, same problem: confirmed, an issue is opened.
  const second = await runCheck({ list: nodes, previous: first.history, blocks: 300, fetchImpl, now: () => NOW + 1800_000 });
  assert.deepEqual(second.latest.confirmed, ['node-down:https://down.example']);
  assert.equal(second.plan.action, 'open');
  assert.equal(second.history.entries.length, 2);
  assert.equal(second.history.entries[1].opened, true);
});

test('runCheck refuses a broken node list and works with every node down', async () => {
  await assert.rejects(runCheck({ list: { ...list(['https://a.example']), format: 'x' }, previous: emptyHistory() }), /node list has problems/);
  const { fetchImpl } = network({ down: ['https://a.example'] });
  const r = await runCheck({ list: list(['https://a.example']), previous: emptyHistory(), fetchImpl, now: () => NOW });
  assert.equal(r.latest.producers, null);
  assert.deepEqual(r.latest.alerts.map((a) => a.key), ['all-down:network', 'node-down:https://a.example']);
});

test('loadPrevious: published file, missing file, broken network, local file', async () => {
  const logs = [];
  const log = (m) => logs.push(m);
  const good = { format: HISTORY_FORMAT, entries: [{ t: NOW, best: 1, nodes: { 'https://a': ['ok', 1, 1] }, alerts: [], confirmed: [] }] };
  const ok = await loadPrevious('https://site.example/history.json', { log, fetchImpl: async () => new Response(JSON.stringify(good)) });
  assert.equal(ok.entries.length, 1);
  assert.deepEqual(await loadPrevious('https://site.example/h.json', { log, fetchImpl: async () => new Response('', { status: 404 }) }), emptyHistory());
  let tries = 0;
  const broken = await loadPrevious('https://site.example/h.json', { log, waitMs: 1, fetchImpl: async () => { tries += 1; throw new TypeError('offline'); } });
  assert.deepEqual(broken, emptyHistory());
  assert.equal(tries, 3);
  assert.match(logs.join('\n'), /WARNING/);
  const dir = mkdtempSync(join(tmpdir(), 'health-'));
  try {
    writeFileSync(join(dir, 'h.json'), JSON.stringify(good));
    assert.equal((await loadPrevious(join(dir, 'h.json'))).entries.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // http:// (not https) is never fetched: it is read as a file name and fails.
  await assert.rejects(loadPrevious('http://site.example/h.json', { fetchImpl: () => assert.fail('fetched') }));
});

test('the command writes latest.json, history.json and the plan, and refuses http:// nodes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'health-cli-'));
  try {
    // A node that cannot be reached (nothing listens on port 1): the files are still written.
    const nodesFile = join(dir, 'nodes.json');
    writeFileSync(nodesFile, JSON.stringify(list(['https://127.0.0.1:1'])));
    const out = join(dir, 'out');
    const plan = join(dir, 'plan', 'issue-plan.json');
    const printed = execFileSync(process.execPath, [CLI, '--nodes', nodesFile, '--out', out, '--plan', plan], { encoding: 'utf8' });
    assert.match(printed, /down\s+https:\/\/127\.0\.0\.1:1/);
    assert.match(printed, /ALERT critical/);
    const latest = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
    assert.equal(latest.nodes[0].status, 'down');
    assert.equal(JSON.parse(readFileSync(join(out, 'history.json'), 'utf8')).entries.length, 1);
    assert.equal(JSON.parse(readFileSync(plan, 'utf8')).action, 'none');
    // Run again with the first history: the problem is now confirmed and an issue is planned.
    execFileSync(process.execPath, [CLI, '--nodes', nodesFile, '--out', out, '--plan', plan, '--previous', join(out, 'history.json')], { encoding: 'utf8' });
    assert.equal(JSON.parse(readFileSync(plan, 'utf8')).action, 'open');
    assert.equal(JSON.parse(readFileSync(join(out, 'history.json'), 'utf8')).entries.length, 2);
    // The shared node list must be https.
    writeFileSync(nodesFile, JSON.stringify(list(['http://127.0.0.1:1'])));
    assert.throws(() => execFileSync(process.execPath, [CLI, '--nodes', nodesFile], { stdio: 'pipe' }), /https/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
