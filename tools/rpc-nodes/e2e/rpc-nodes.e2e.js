// The public node list on a real local chain in Docker, then its part of the network health page in a real browser.
// The health board's check writes the ranked file; the read-only client fails over between the
// local chain, a node that refuses connections and one that never answers. Never touches mainnet:
// every call the page makes to a mainnet node is answered by the local chain. Read only.
// Not part of "npm test". Run it with:  npm run test:rpc-nodes  (needs Docker)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { runCheck } from '../../health-board/src/cli.js';
import { emptyHistory } from '../../health-board/src/history.js';
import { buildRpcNodes, createReadClient, pickNodes, validateRpcNodes } from '../src/rpc-nodes.js';

const PROJECT = 'koinos-tools-rpc-nodes-test';
const RPC_PORT = 8380;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const MAINNET_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

test('public node list on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'rpc-nodes-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  const silent = createServer(() => {}); // accepts connections, never answers
  t.after(async () => {
    silent.close();
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  const silentUrl = `http://127.0.0.1:${silent.address().port}`;

  await t.test('read client fails over from a refused and a silent node to the chain', async () => {
    const client = createReadClient(['http://127.0.0.1:1', silentUrl, url], { timeoutMs: 800 });
    const head = await client.call('chain.get_head_info');
    assert.ok(Number(head.head_topology.height) > 0);
    assert.equal(client.current, url);
    assert.equal((await client.call('chain.get_chain_id')).chain_id, info.chainId);
    // The chain refusing a request (a contract that does not exist) is not failed over.
    await assert.rejects(client.call('chain.read_contract', { contract_id: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', entry_point: 1, args: '' }), (e) => e.kind === 'chain');
    await assert.rejects(client.call('chain.submit_transaction', {}), /never retried/);
  });

  // The health board check, with mainnet node 1 answered by the local chain and node 2 dead.
  const viaLocal = (target, init) => {
    assert.ok(MAINNET_NODES.includes(target), `unexpected node ${target}`);
    if (target.includes('koinos.io')) return Promise.reject(new TypeError('fetch failed'));
    return fetch(url, init);
  };
  const list = {
    format: 'koinos-node-list/1',
    chainId: info.chainId,
    nodes: MAINNET_NODES.map((u) => ({ name: new URL(u).hostname, url: u, operator: 'Test', source: 'https://example.com' })),
  };
  let ranked;
  await t.test('the scheduled check ranks the working node first', async () => {
    const { latest, history } = await runCheck({ list, previous: emptyHistory(), blocks: 20, fetchImpl: viaLocal });
    ranked = buildRpcNodes({ list, latest, history });
    assert.deepEqual(validateRpcNodes(ranked), []);
    assert.deepEqual(ranked.order, ['https://api.koinosblocks.com', 'https://api.koinos.io']);
    assert.deepEqual(ranked.nodes.map((n) => [n.status, n.usable, n.uptimeDay]), [['ok', true, 1], ['down', false, 0]]);
    assert.deepEqual(pickNodes(ranked, { chainId: info.chainId }).urls, ranked.order);
  });

  await t.test('the web page, in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const problems = [];
    const methods = new Set();
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io', 'api.koinosblocks.com', 'new-node.example'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // api.koinos.io is down; api.koinosblocks.com and a new node are answered by the local chain.
    await page.route('https://api.koinos.io/**', (route) => route.abort('connectionrefused'));
    for (const node of ['https://api.koinosblocks.com', 'https://new-node.example']) {
      await page.route(`${node}/**`, async (route) => {
        const body = route.request().postData();
        methods.add(JSON.parse(body).method);
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      });
    }
    const shipped = JSON.parse(readFileSync(join(SITE, 'health-board', 'nodes.json'), 'utf8'));
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, chainId: info.chainId }) }));
    let published = ranked;
    await page.route('**/rpc-nodes/data/rpc-nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(published) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    // The public node list is part of the network health page (no separate page: no overlap).
    await page.goto(`${base}/rpc-nodes/`);
    await page.waitForURL(/\/health-board\/#public-list$/);
    await page.waitForFunction(() => /Nodes last ranked/.test(document.querySelector('#published')?.textContent ?? ''));
    assert.ok(await page.isVisible('#app-order'), 'the old address opens the list');
    // The published order: the working node first, with its uptime.
    assert.match(await page.textContent('#app-order tr:first-child'), /1.*api\.koinosblocks\.com.*100%/s);
    assert.match(await page.textContent('#app-order tr:nth-child(2)'), /2.*api\.koinos\.io/s);
    assert.match(await page.textContent('#published'), /Nodes last ranked \d+ min ago\.$/);
    // The health checks on the same page see the same nodes.
    await page.waitForFunction(() => /api\.koinos\.io/.test(document.querySelector('#nodes')?.textContent ?? ''));
    for (const m of methods) assert.ok(['chain.get_chain_id', 'chain.get_head_info', 'block_store.get_blocks_by_height'].includes(m), m);

    // Copy gives the exact file address (in the closed "For app builders" block: open it first).
    assert.equal(await page.isVisible('button[data-copy="file-url"]'), false, 'developer detail starts closed');
    await page.click('summary:has-text("For app builders")');
    await page.click('button[data-copy="file-url"]');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://koinos-tools.pages.dev/rpc-nodes/data/rpc-nodes.json');

    // An old ranking is said to be old, and the list order is used.
    published = { ...ranked, checkedAt: Date.now() - 5 * 3600_000 };
    await page.click('#check');
    await page.waitForFunction(() => /That is old/.test(document.querySelector('#published')?.textContent ?? ''));
    await page.waitForFunction(() => /api\.koinos\.io/.test(document.querySelector('#app-order tr:first-child')?.textContent ?? ''));
    // Text from the file is never run as HTML (a bad file is not used at all).
    published = { ...ranked, nodes: ranked.nodes.map((n) => ({ ...n, operator: '<img src=x onerror="window.pwned=1">', url: 'javascript:alert(1)' })) };
    await page.click('#check');
    await page.waitForFunction(() => /No ranking has been published yet/.test(document.querySelector('#published')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => window.pwned), undefined);

    // Add your node: http is refused in plain words; a working https node gets its entry to copy.
    await page.click('#add-public > summary');
    await page.fill('#add-url', 'http://127.0.0.1:8080');
    await page.fill('#add-operator', 'My Project');
    await page.fill('#add-source', 'https://new-node.example/about');
    await page.click('#add-form button');
    assert.match(await page.textContent('#add-note'), /https/);
    await page.fill('#add-url', 'https://api.koinosblocks.com');
    await page.click('#add-form button');
    await page.waitForFunction(() => /already on the list/.test(document.querySelector('#add-note')?.textContent ?? ''));
    await page.fill('#add-url', 'https://new-node.example/');
    await page.click('#add-form button');
    await page.waitForSelector('#add-result:not([hidden])');
    assert.match(await page.textContent('#add-note'), /Working: block/);
    await page.click('button[data-copy="entry"]');
    const entry = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.deepEqual(entry, { name: 'new-node.example', url: 'https://new-node.example', operator: 'My Project', source: 'https://new-node.example/about' });

    // A broken node list is reported, not used.
    await page.unroute('**/health-board/nodes.json');
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, nodes: [{ ...shipped.nodes[0], url: 'http://evil.example' }] }) }));
    await page.reload();
    await page.waitForFunction(() => /node list has a problem/.test(document.querySelector('#published')?.textContent ?? ''));

    assert.deepEqual(problems, []);
  });
});
