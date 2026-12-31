// The health board on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: every call the page or the check makes to a mainnet node is answered by
// the local chain instead. Not part of "npm test". Run it with:  npm run test:health-board
// (needs Docker). Read only: nothing here signs or sends a transaction.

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
import { LIMITS, assess, checkNode, pickReadNode, producerStats, rateNodes, readRecentBlocks } from '../src/health.js';
import { emptyHistory } from '../src/history.js';
import { runCheck } from '../src/cli.js';

const PROJECT = 'koinos-tools-health-board-test';
const RPC_PORT = 8350;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const MAINNET_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

test('health board on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'health-board-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  // A node that accepts connections and never answers.
  const silent = createServer(() => {});
  t.after(async () => {
    silent.close();
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  await chain.advanceBlocks(LIMITS.minBlocksForShare + 20);
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  const silentUrl = `http://127.0.0.1:${silent.address().port}`;

  let node;
  await t.test('checkNode reads the real head block and chain id', async () => {
    node = await checkNode(url);
    assert.equal(node.ok, true, node.message);
    assert.equal(node.chainId, info.chainId);
    assert.ok(node.height >= LIMITS.minBlocksForShare + 20);
    assert.ok(Math.abs(Date.now() - node.headTime) < 120_000);
    assert.match(node.headId, /^0x1220[0-9a-f]{64}$/);
  });

  await t.test('rateNodes: working, wrong chain, stuck, down and silent nodes', async () => {
    const results = [node, await checkNode('http://127.0.0.1:1'), await checkNode(silentUrl, { timeoutMs: 500 })];
    assert.equal(results[1].error, 'network');
    assert.equal(results[2].error, 'timeout');
    assert.deepEqual(rateNodes(results, { chainId: info.chainId }).map((r) => r.status), ['ok', 'down', 'down']);
    assert.equal(rateNodes([node], { chainId: MAINNET_CHAIN_ID })[0].status, 'wrong-chain');
    assert.equal(rateNodes([node], { chainId: info.chainId, now: node.headTime + LIMITS.staleMs + 1 })[0].status, 'stale');
  });

  await t.test('readRecentBlocks and producerStats on real blocks', async () => {
    const rated = rateNodes([node], { chainId: info.chainId });
    const reader = pickReadNode(rated);
    const blocks = await readRecentBlocks(reader.url, { headId: reader.headId, headHeight: reader.height, count: 450 });
    assert.equal(blocks.length, Math.min(450, reader.height));
    assert.equal(blocks.at(-1).height, reader.height);
    const stats = producerStats(blocks);
    // The local chain has one producer, which makes every block.
    assert.equal(stats.producers.length, 1);
    assert.equal(stats.producers[0].share, 1);
    const alerts = assess({ nodes: rated, producers: stats });
    assert.deepEqual(alerts.map((a) => a.code), ['producer-dominant']);
  });

  // The scheduled check, with the two mainnet nodes answered by the local chain.
  const viaLocal = (target, init) => {
    assert.ok(MAINNET_NODES.includes(target), `unexpected node ${target}`);
    return fetch(url, init);
  };
  const list = () => ({
    format: 'koinos-node-list/1',
    chainId: info.chainId,
    nodes: MAINNET_NODES.map((u) => ({ name: new URL(u).hostname, url: u, operator: 'Test', source: 'https://example.com' })),
  });
  let checked;
  await t.test('runCheck writes what the page reads', async () => {
    const first = await runCheck({ list: list(), previous: emptyHistory(), blocks: 110, fetchImpl: viaLocal });
    assert.deepEqual(first.latest.nodes.map((n) => n.status), ['ok', 'ok']);
    assert.equal(first.latest.producers.window.blocks, 110);
    assert.deepEqual(first.latest.alerts.map((a) => a.code), ['producer-dominant']);
    checked = await runCheck({ list: list(), previous: first.history, blocks: 110, fetchImpl: viaLocal });
    assert.equal(checked.plan.action, 'open');
    assert.equal(checked.history.entries.length, 2);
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
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io', 'api.koinosblocks.com'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // The page's mainnet nodes are answered by the local chain; api.koinosblocks.com can be cut off.
    let secondDown = false;
    for (const node of MAINNET_NODES) {
      await page.route(`${node}/**`, async (route) => {
        if (node.includes('koinosblocks') && secondDown) return route.abort('connectionrefused');
        const body = route.request().postData();
        nodeCalls.push(JSON.parse(body).method);
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      });
    }
    // The real node list, but for the local chain; the GitHub check's files as the workflow writes them.
    const shipped = JSON.parse(readFileSync(join(SITE, 'health-board', 'nodes.json'), 'utf8'));
    assert.deepEqual(shipped.nodes.map((n) => n.url), MAINNET_NODES);
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, chainId: info.chainId }) }));
    let latest = checked.latest;
    await page.route('**/health-board/data/latest.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(latest) }));
    await page.route('**/health-board/data/history.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(checked.history) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/health-board/`);
    // It checks by itself: both nodes work, one producer makes every block (amber warning).
    await page.click('#every > summary');
    await page.waitForSelector('#nodes tr:nth-child(2)');
    await page.waitForSelector('#summary.answer');
    assert.equal(await page.locator('#nodes tr').count(), 2);
    assert.match(await page.textContent('#nodes'), /Working.*Working/s);
    assert.match(await page.textContent('#nodes'), /100% of 2 checks/);
    await page.waitForSelector('#producers .card');
    assert.equal(await page.locator('#producers .card').count(), 1);
    assert.match(await page.textContent('#producers'), /100%/);
    assert.match(await page.getAttribute('#summary', 'class'), /unsure/);
    assert.equal(await page.getAttribute('#summary .status-light', 'aria-label'), 'Something to watch');
    assert.match(await page.textContent('#summary'), /One producer made 100% of the last \d+ blocks/);
    assert.match(await page.textContent('#github'), /The scheduled check last ran/);
    assert.ok(nodeCalls.includes('block_store.get_blocks_by_height'));
    assert.ok(nodeCalls.every((m) => ['chain.get_head_info', 'chain.get_chain_id', 'block_store.get_blocks_by_height'].includes(m)), nodeCalls.join());

    // Copy gives the exact producer address.
    const producer = (await page.textContent('#producers .addr')).trim();
    await page.click('#producers button.copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), producer);

    // A node goes down: the next check says so in red words.
    secondDown = true;
    await page.click('#check');
    await page.waitForFunction(() => /api\.koinosblocks\.com: Not answering/.test(document.querySelector('#summary')?.textContent ?? ''));
    assert.match(await page.textContent('#nodes'), /Not answering/);
    secondDown = false;

    // Your own node: a bad address is refused in plain words; the local chain is added and checked.
    await page.click('#own > summary');
    await page.fill('#my-node', 'http://example.com');
    await page.click('#add-node-form button');
    assert.match(await page.textContent('#add-node-note'), /https/);
    await page.fill('#my-node', `${url}/`);
    await page.click('#add-node-form button');
    await page.waitForFunction(() => document.querySelectorAll('#nodes tr').length === 3);
    assert.match(await page.textContent('#nodes tr:nth-child(3)'), /Added by you.*Working/s);
    // Watch a producer that makes no blocks.
    const idle = info.koin.address; // a contract address: it makes no blocks
    await page.fill('#my-producer', 'not an address');
    await page.click('#add-producer-form button');
    assert.match(await page.textContent('#add-producer-note'), /not a Koinos address/);
    await page.fill('#my-producer', idle);
    await page.click('#add-producer-form button');
    await page.waitForFunction((a) => (document.querySelector('#summary')?.textContent ?? '').includes(`${a} made none`), idle);
    // Saved in this browser: still there after a reload, gone after "Forget".
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#nodes tr').length === 3);
    await page.click('#clear-mine');
    await page.waitForFunction(() => document.querySelectorAll('#nodes tr').length === 2);

    // Text from the published files is never run as HTML; an old check says it is old.
    latest = { ...checked.latest, checkedAt: Date.now() - 5 * 3600_000, alerts: [{ text: '<img src=x onerror="window.pwned=1">', key: 'x:y', level: 'warning' }] };
    await page.reload();
    await page.waitForFunction(() => /This check is old/.test(document.querySelector('#github')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await page.locator('#github img').count(), 0);
    assert.match(await page.textContent('#github'), /<img src=x/);

    // No GitHub check published yet: the page still works from the browser.
    await page.unroute('**/health-board/data/latest.json');
    await page.route('**/health-board/data/latest.json', (route) => route.fulfill({ status: 404, body: 'not found' }));
    await page.reload();
    await page.waitForFunction(() => /No scheduled check has been published yet/.test(document.querySelector('#github')?.textContent ?? ''));
    await page.click('#every > summary');
    await page.waitForSelector('#nodes tr:nth-child(2)');

    // A broken node list is reported, not used.
    await page.unroute('**/health-board/nodes.json');
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, nodes: [{ ...shipped.nodes[0], url: 'http://evil.example' }] }) }));
    await page.reload();
    await page.waitForFunction(() => /node list has a problem/.test(document.querySelector('#status')?.textContent ?? ''));

    assert.deepEqual(problems, []);
  });
});
