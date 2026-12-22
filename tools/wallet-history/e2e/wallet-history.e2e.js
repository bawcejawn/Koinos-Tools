// Wallet history on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: the page is pointed at the local chain, and the token list is swapped for
// one for this chain. Not part of "npm test". Run it with:  npm run test:wallet-history  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.
// The history tool itself only reads; the test sends its sample transactions on the local chain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { validateList } from '../../token-list/src/token-list.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { READ_METHODS as UPGRADE_READS } from '../../upgrade-transparency/src/upgrades.js';
import { UNLIMITED, loadHistory, makeContext } from '../src/history.js';

const PROJECT = 'koinos-tools-wallet-history-test';
const RPC_PORT = 8390;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;

test('wallet history on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'wallet-history-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const provider = new TimeoutProvider(url, { readMs: 5000 });
  const TKN = info.testToken.address;

  // Alice gets test coins, sends 2 TKN to Bob, then allows Bob to spend all her TKN and Carol 1 TKN.
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  alice.provider = provider;
  const A = alice.getAddress();
  const B = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const C = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const token = new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer: alice });
  const { transaction: sent } = await token.functions.transfer({ from: A, to: B, value: '200000000' }, { rcLimit: '20000000' });
  await sent.wait('byBlock', 30_000);
  const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '20000000' } });
  await tx.pushOperation((await token.functions.approve({ owner: A, spender: B, value: UNLIMITED.toString() }, { onlyOperation: true })).operation);
  await tx.pushOperation((await token.functions.approve({ owner: A, spender: C, value: '100000000' }, { onlyOperation: true })).operation);
  await tx.send();
  await tx.wait('byBlock', 30_000);

  // A token list for this chain, so TKN has its name.
  const tokenList = {
    ...read('site/token-list/mainnet.json'), network: 'local', chainId: info.chainId, codeTemplates: [], lookalikes: [],
    tokens: [{ address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, sources: [{ name: 'Local chain kit', url: 'https://github.com/bawcejawn/Koinos-Tools' }], checked: '2026-12-05' }],
  };
  assert.deepEqual(validateList(tokenList), []);
  const ctx = makeContext({ chainId: info.chainId, files: { tokenList }, book: [{ address: B, label: 'Bob' }], chain: { url } });

  // account_history and the transaction store index a block a moment after the chain accepts it:
  // wait for the approvals and their dates.
  let page;
  for (let i = 0; i < 90; i += 1) {
    page = await loadHistory(url, A, ctx);
    if (page.items.some((x) => x.words.tags.includes('approval')) && page.items.every((x) => x.time)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const titles = page.items.map((x) => x.words.title);
  t.diagnostic(titles.join('\n'));

  await t.test('each transaction, newest first, in words', () => {
    const approvals = page.items[0].words;
    assert.equal(approvals.title, `Allowed Bob (${short(B)}) to spend all of your TKN (no limit)`);
    assert.ok(approvals.lines.includes(`Allowed ${short(C)} to spend 1 TKN.`), approvals.lines.join(' | '));
    assert.equal(approvals.level, 'warning');
    assert.match(approvals.mana, /^0\.\d+$/);
    assert.equal(page.items[1].words.title, `Sent 2 TKN to Bob (${short(B)})`);
    assert.equal(page.items[2].words.title, 'Received 100 tKOIN and 50 TKN (newly created)', 'the kit\'s grant is a mint of both');
    assert.ok(page.items.every((x) => x.kind === 'tx' && x.id), 'every entry is a transaction with its id');
    // The kit runs a transaction store, so every entry has its real date (from its block).
    assert.ok(page.items.every((x) => Number.isFinite(x.time) && Math.abs(Date.now() - x.time) < 6 * 3600_000), JSON.stringify(page.items.map((x) => x.time)));
  });

  await t.test('paging reads older entries without repeats', async () => {
    const first = await loadHistory(url, A, ctx, { limit: 1 });
    assert.equal(first.items.length, 1);
    assert.notEqual(first.next, null);
    const second = await loadHistory(url, A, ctx, { limit: 1, before: first.next });
    assert.equal(second.items[0].id, page.items[1].id);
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
    const browserPage = await browser.newPage({ acceptDownloads: true });
    const problems = [];
    const nodeCalls = [];
    browserPage.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    browserPage.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    browserPage.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
      if (u.port === String(RPC_PORT)) nodeCalls.push(JSON.parse(r.postData() ?? '{}').method);
    });
    await browserPage.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(tokenList) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await browserPage.goto(`${base}/wallet-history/?network=local&address=${A}`);
    assert.equal(await browserPage.inputValue('#owner'), A, 'the address from the link is filled in');
    assert.equal(nodeCalls.length, 0, 'nothing is read before Show history is clicked');

    await browserPage.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await browserPage.selectOption('#network', 'custom');
    await browserPage.fill('#custom-url', url);
    await browserPage.click('#show');
    await browserPage.waitForFunction(() => /Showing \d+ entr/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    const text = await browserPage.textContent('#items');
    assert.match(text, /to spend all of your TKN \(no limit\)/);
    assert.match(text, /Sent 2 TKN to /);
    assert.match(text, /Received 100 tKOIN and 50 TKN \(newly created\)/);
    assert.doesNotMatch(text, /date unknown/);
    assert.match(text, /Check this/);

    // Links: the transaction explainer on this site; no explorer link on a test chain.
    const explain = await browserPage.getAttribute('#items a[href*="/tx-explainer/"]', 'href');
    assert.equal(new URL(explain).origin, base);
    assert.equal(new URL(explain).searchParams.get('id'), page.items[0].id);
    assert.equal(await browserPage.locator('#items a[href*="koinosscan"]').count(), 0);

    // Show only: allowances.
    await browserPage.selectOption('#filter', 'approval');
    assert.equal(await browserPage.locator('#items > li.finding').count(), 1);
    assert.ok(await browserPage.locator('#items > li.day-head').count() >= 1, 'a day heading above the entries');
    await browserPage.selectOption('#filter', 'all');

    // Save as spreadsheet.
    const [download] = await Promise.all([browserPage.waitForEvent('download'), browserPage.click('#save')]);
    assert.equal(download.suggestedFilename(), `koinos-history-${A}.csv`);
    const csv = readFileSync(await download.path(), 'utf8');
    assert.match(csv, /^date,what happened,direction,amount,token/);
    assert.match(csv, new RegExp(`,out,-2,TKN,${TKN},${B},`));

    // A typo in the address is caught before anything is read.
    const before = nodeCalls.length;
    await browserPage.fill('#owner', `${A.slice(0, -1)}${A.endsWith('a') ? 'b' : 'a'}`);
    await browserPage.click('#show');
    await browserPage.waitForFunction(() => /valid Koinos wallet address/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(nodeCalls.length, before);

    const reads = new Set([...SCANNER_READS, ...UPGRADE_READS]);
    for (const m of nodeCalls) assert.ok(reads.has(m), `the page made a call that is not a read: ${m}`);
    assert.deepEqual(problems, []);
  });
});
