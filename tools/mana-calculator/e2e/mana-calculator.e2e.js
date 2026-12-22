// The Mana calculator on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: every call the page makes to a mainnet node is answered by the local chain
// instead. Not part of "npm test". Run it with:  npm run test:mana-calculator  (needs Docker).
// The test makes real transactions on the LOCAL chain (test keys made at run time, in memory only)
// so there are real receipts to measure. The calculator itself only reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { MAINNET_KOIN, readAccount, readRecentTransactions } from '../src/chain.js';
import { gauge, waitFor } from '../src/mana.js';
import { measure } from '../src/measure.js';

const PROJECT = 'koinos-tools-mana-calculator-test';
const RPC_PORT = 8370;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const MAINNET_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
const RC_LIMIT = { rcLimit: '30000000' }; // 0.3 Mana: far more than these use, far less than the account has

test('Mana calculator on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'mana-calculator-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;

  // Real actions from a fresh test account: 3 KOIN transfers, 3 TKN transfers, 3 approvals.
  const alice = await chain.newAccount({ koin: '50', token: '50' });
  const bob = await chain.newAccount({ koin: '1', token: '1' });
  const as = (id) => new Contract({ id, abi: utils.tokenAbi, provider: chain.provider, signer: alice });
  const receipts = { 'koin-transfer': [], 'token-transfer': [], approve: [] };
  const run = async (kind, fn) => {
    const { transaction } = await fn();
    await transaction.wait('byBlock', 60_000);
    receipts[kind].push(transaction.id);
  };
  for (let i = 0; i < 3; i += 1) {
    await run('koin-transfer', () => as(KOIN).functions.transfer({ from: alice.getAddress(), to: bob.getAddress(), value: '1000' }, RC_LIMIT));
    await run('token-transfer', () => as(TKN).functions.transfer({ from: alice.getAddress(), to: bob.getAddress(), value: '1000' }, RC_LIMIT));
    await run('approve', () => as(TKN).functions.approve({ owner: alice.getAddress(), spender: bob.getAddress(), value: String(5 + i) }, RC_LIMIT));
  }

  await t.test('readAccount: real KOIN balance and Mana', async () => {
    const acc = await readAccount(url, alice.getAddress(), { koinContract: KOIN });
    assert.equal(acc.koin, await chain.balanceOf(chain.koin, alice.getAddress()));
    const rc = BigInt(await chain.provider.getAccountRc(alice.getAddress()));
    assert.equal(acc.mana, rc);
    // Mana was used: less than the most, and the gauge says when it is full again.
    const g = gauge(acc);
    assert.ok(g.now < g.max, `${g.now} < ${g.max}`);
    assert.ok(g.msToFull > 0 && g.msToFull < 5 * 86_400_000);
    // The last transaction's Mana limit is still held by the mempool (60 blocks).
    assert.ok(acc.reserved > 0n, 'held Mana is read');
    assert.equal(waitFor(gauge(acc), g.max + 1n), null);
    // An account with nothing: 0, not an error.
    const empty = await readAccount(url, info.metadataContract, { koinContract: KOIN });
    assert.deepEqual([empty.koin, empty.mana], [0n, 0n]);
  });

  let file;
  await t.test('measure: the costs match the real receipts', async () => {
    const head = Number((await chain.provider.getHeadInfo()).head_topology.height);
    const read = await readRecentTransactions(url, { count: head });
    assert.equal(read.blocks.length, head);
    file = await measure({ nodes: [url], chainId: info.chainId, koin: KOIN, blocks: head, log: (m) => t.diagnostic(m) });
    const by = Object.fromEntries(file.costs.map((c) => [c.kind, c]));
    // Our transactions, as the blocks' receipts say (the Mana used in the block, not the dry run).
    const inBlocks = new Map(read.blocks.flatMap((b) => b.transactions.map((tx) => [tx.id, [b.height, Number(tx.rcUsed)]])));
    for (const kind of Object.keys(receipts)) {
      const seen = file.samples[kind].map((s) => s.join(':'));
      for (const id of receipts[kind]) {
        assert.ok(inBlocks.has(id), `${id} is in a block`);
        assert.ok(seen.includes(inBlocks.get(id).join(':')), `${kind}: ${inBlocks.get(id)} in ${seen}`);
      }
      const values = file.samples[kind].map((s) => s[1]);
      assert.ok(by[kind].count >= 3, kind);
      assert.ok(by[kind].median >= Math.min(...values) && by[kind].median <= Math.max(...values), kind);
    }
    // The kit deployed contracts while starting: uploads are measured too.
    assert.ok(file.samples.upload.length >= 1);
    // A KOIN transfer and an approval do not cost the same: the kinds are kept apart.
    assert.notEqual(by['koin-transfer'].median, by.approve.median);
    // Measuring again later adds only new blocks.
    await chain.advanceBlocks(2);
    const again = await measure({ nodes: [url], chainId: info.chainId, koin: KOIN, previous: file, blocks: 50, log: () => {} });
    assert.deepEqual(again.samples.approve, file.samples.approve);
    // Mainnet's chain id is refused on a test chain.
    await assert.rejects(measure({ nodes: [url], blocks: 5, log: () => {} }), /another chain/);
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
    const page = await browser.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io', 'api.koinosblocks.com'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // Mainnet nodes are answered by the local chain. The page asks mainnet's KOIN contract; the test
    // points that one call at the local KOIN, and says the chain is mainnet so "Measure again" runs.
    let firstDown = true;
    for (const node of MAINNET_NODES) {
      await page.route(`${node}/**`, async (route) => {
        if (node.includes('api.koinos.io') && firstDown) return route.abort('connectionrefused');
        const call = JSON.parse(route.request().postData());
        nodeCalls.push(call.method);
        if (call.method === 'chain.read_contract' && call.params.contract_id === MAINNET_KOIN) call.params.contract_id = KOIN;
        if (call.method === 'chain.get_chain_id') {
          return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { chain_id: MAINNET_CHAIN_ID } }) });
        }
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call) });
        return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      });
    }
    let costsBody = JSON.stringify(file);
    await page.route('**/mana-calculator/data/costs.json', (route) => (costsBody ? route.fulfill({ contentType: 'application/json', body: costsBody }) : route.fulfill({ status: 404, body: '' })));

    const base = `http://127.0.0.1:${server.address().port}/mana-calculator/`;
    // Opened with ?address= (as other pages link to it): reads the account (the first node is down, the second answers).
    await page.goto(`${base}?address=${alice.getAddress()}`);
    await page.waitForSelector('#summary.answer');
    const summary = await page.textContent('#summary');
    assert.match(summary, /Mana of [\d,.]+ Mana \(\d+(\.\d)?%\)/);
    assert.match(summary, /Full again in /);
    assert.match(summary, /holding 4\d\.\d+ KOIN|holding 49\.\d+ KOIN|holding 50 KOIN/);
    assert.match(summary, /held for a transaction/);
    // The table: the measured kinds, with how many fit now.
    await page.waitForFunction(() => document.querySelectorAll('#costs tr').length >= 4);
    const table = await page.textContent('#costs');
    assert.match(table, /Send KOIN/);
    assert.match(table, /Approve a spender/);
    assert.match(await page.textContent('#summary'), /^You can send KOIN about [\d,]+ times? right now\./, 'the answer comes first');
    assert.match(await page.textContent('#costs-note'), /^From recent mainnet blocks, measured .+ ago/);
    assert.ok(nodeCalls.includes('chain.get_account_rc') && nodeCalls.includes('chain.read_contract'));

    // A typo in an address is caught before anything is asked.
    const before = nodeCalls.length;
    const typo = `${alice.getAddress().slice(0, -1)}${alice.getAddress().endsWith('z') ? 'y' : 'z'}`;
    await page.fill('#who', typo);
    await page.click('#lookup button[type=submit]');
    await page.waitForFunction(() => /typo|not a Koinos address/.test(document.querySelector('#status').textContent));
    assert.equal(nodeCalls.length, before);
    // An amount of KOIN instead: starts full.
    firstDown = false;
    await page.fill('#who', '100');
    await page.click('#lookup button[type=submit]');
    await page.waitForFunction(() => /100 Mana of 100 Mana \(100%\)/.test(document.querySelector('#summary').textContent));
    assert.match(await page.textContent('#summary'), /20 Mana a day/);

    // The planner and your own cost.
    await page.click('#costs-box > summary');
    await page.fill('#custom-cost', '0.5');
    await page.click('#custom button');
    await page.waitForFunction(() => /Your own action/.test(document.querySelector('#costs').textContent));
    assert.match(await page.textContent('#costs'), /Your own action0\.50\.5200now/);
    await page.click('#plan-box > summary');
    await page.selectOption('#plan-kind', 'custom');
    await page.fill('#plan-count', '10');
    await page.click('#plan button');
    // 10 x 0.5 Mana a day = 5 Mana a day = 25 KOIN.
    assert.match(await page.textContent('#plan-answer'), /you need about 25 KOIN/);
    await page.fill('#plan-count', '-3');
    await page.click('#plan button');
    assert.match(await page.textContent('#plan-answer'), /whole number/);

    // "Measure again" reads the newest blocks from the browser.
    await page.click('#measure');
    await page.waitForFunction(() => /measured just now/.test(document.querySelector('#costs-note').textContent));
    assert.ok(nodeCalls.includes('block_store.get_blocks_by_height'));

    // No published file yet: the page measures by itself. A file with unknown kinds is refused.
    costsBody = null;
    await page.goto(base);
    await page.waitForFunction(() => /measured just now/.test(document.querySelector('#costs-note').textContent));
    costsBody = JSON.stringify({ ...file, costs: [{ kind: '<img src=x onerror="window.pwned=1">', count: 9, median: 5, high: 6 }] });
    await page.goto(base);
    await page.waitForFunction(() => /measured just now/.test(document.querySelector('#costs-note').textContent));
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await page.locator('#costs img').count(), 0);

    // Only read methods were ever called.
    const READ = ['chain.get_head_info', 'chain.get_chain_id', 'chain.get_account_rc', 'chain.read_contract', 'mempool.get_reserved_account_rc', 'block_store.get_blocks_by_height'];
    assert.ok(nodeCalls.every((m) => READ.includes(m)), nodeCalls.join());
    assert.deepEqual(problems, []);
  });
});
