// Portfolio on a real local chain in Docker, then its web page in a real browser: once on the local
// chain (balances, no prices), once with the page's mainnet calls answered by a pretend node built
// from real mainnet pool data (prices and dollars), so mainnet itself is never touched.
// Not part of "npm test". Run it with:  npm run test:portfolio  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.
// The portfolio itself only reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { validateList } from '../../token-list/src/token-list.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { READ_METHODS as SWAP_READS } from '../../swap-quote/src/chain.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { KOIN, VHP, readPortfolio } from '../src/portfolio.js';
import { mainnetNode } from '../test/helpers.js';

const PROJECT = 'koinos-tools-portfolio-test';
const RPC_PORT = 8400;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const E8 = 100000000n;

test('portfolio on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'portfolio-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const TKN = info.testToken.address;
  const KIT_KOIN = info.koin.address;

  // Two wallets: Alice holds tKOIN and TKN, Bob holds TKN only.
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  const bob = await chain.newAccount({ koin: '0', token: '7' });
  const A = alice.getAddress();
  const B = bob.getAddress();
  const tokenList = {
    ...read('site/token-list/mainnet.json'), network: 'local', chainId: info.chainId, codeTemplates: [], lookalikes: [],
    tokens: [{ address: TKN, symbol: 'TKN', name: 'My Token', decimals: 8, sources: [{ name: 'Local chain kit', url: 'https://github.com/bawcejawn/Koinos-Tools' }], checked: '2026-12-05' }],
  };
  assert.deepEqual(validateList(tokenList), []);

  // account_history indexes a block a moment after the chain accepts it.
  let p;
  for (let i = 0; i < 30; i += 1) {
    p = await readPortfolio({ url, chainId: info.chainId, owners: [A, B], files: { tokenList } });
    if (p.rows.length >= 2) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  await t.test('balances of both wallets, added up, no prices on a test chain', () => {
    const tkn = p.rows.find((r) => r.address === TKN);
    assert.equal(tkn.total, 57n * E8);
    assert.deepEqual(tkn.balances, { [A]: 50n * E8, [B]: 7n * E8 });
    assert.equal(tkn.check.status, 'verified');
    const koin = p.rows.find((r) => r.address === KIT_KOIN);
    assert.ok(koin.total > 0n && koin.total <= 100n * E8, String(koin?.total));
    assert.ok(p.rows.every((r) => !r.counted && r.notes.some((n) => n.text === 'No prices on this network.')));
    assert.ok(p.notes.includes('This is not Koinos mainnet, so there are no prices: balances only.'));
    assert.equal(p.totals.usd, null);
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
    const base = `http://127.0.0.1:${server.address().port}`;
    const reads = new Set([...SCANNER_READS, ...SWAP_READS]);

    const open = async () => {
      const page = await browser.newPage();
      const problems = [];
      const calls = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (r.method() === 'POST') calls.push(JSON.parse(r.postData() ?? '{}').method);
        if (!['127.0.0.1', 'localhost', 'api.koinos.io'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
      });
      return { page, problems, calls };
    };

    await tt.test('local chain: two wallets, balances only', async () => {
      const { page, problems, calls } = await open();
      await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(tokenList) }));
      await page.goto(`${base}/portfolio/?network=local&address=${A},${B},not-an-address`);
      assert.equal(await page.inputValue('#owners'), `${A}\n${B}`, 'only valid addresses from the link are filled in');
      assert.equal(calls.length, 0, 'nothing is read before Show portfolio is clicked');
      await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
      await page.fill('#custom-url', url);
      await page.click('#show');
      await page.waitForFunction(() => /Done:/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
      assert.match(await page.textContent('#total'), /These are the tokens in these 2 wallets now\. This network has no prices/);
      const rows = await page.textContent('#rows');
      assert.match(rows, /TKN/);
      assert.match(rows, /57/);
      assert.match(rows, /No prices on this network/);
      assert.equal(await page.locator('#rows a[href*="koinosscan"]').count(), 0, 'no explorer links on a test chain');
      for (const m of calls) assert.ok(reads.has(m), `not a read: ${m}`);
      assert.deepEqual(problems, []);
    });

    await tt.test('mainnet (answered by real mainnet pool data): values in KOIN and why no dollars, warnings, copies left out', async () => {
      const W = addr('portfolio-page-wallet');
      const fake = tokenListMainnet().lookalikes[0];
      const fakeChain = {
        history: { [W]: [] },
        tokens: {
          [KOIN]: { symbol: 'KOIN', decimals: 8, balances: { [W]: 1000n * E8 } },
          [VHP]: { symbol: 'VHP', decimals: 8, balances: {} },
          '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh': { symbol: 'vUSDT', decimals: 8, balances: {} },
          '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj': { symbol: 'vUSDC', decimals: 8, balances: {} },
          '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG': { symbol: 'vETH', decimals: 8, balances: { [W]: E8 } },
          [fake.address]: { symbol: fake.symbol, decimals: 8, balances: { [W]: 5n * E8 } },
        },
      };
      const node = mainnetNode(fakeChain);
      const { page, problems, calls } = await open();
      await page.route('https://api.koinos.io/**', async (route) => {
        const res = await node('https://api.koinos.io', { body: route.request().postData() });
        route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
      });
      await page.goto(`${base}/portfolio/?address=${W}`);
      await page.click('details summary:has-text("Also check these tokens")');
      await page.fill('#tokens', fake.address);
      await page.click('#show');
      await page.waitForFunction(() => /Done:/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
      const total = await page.textContent('#total');
      assert.match(total, /What this means: This is the estimated value of all the tokens in this wallet, at today's pool prices\. Most of it \([\d.]+%\) is vETH\./);
      assert.match(total, /[\d,.]+KOIN, estimated value[\d,.]+ KOINif you sold it all now/);
      assert.match(total, /The value is in KOIN, with no dollar value for now\. .*paused since December 12\./);
      assert.doesNotMatch((await page.innerText('#results')).replace('worth $1.', ''), /\$|dollar value could not be read/, 'no dollar number, column or "try again" line');
      assert.doesNotMatch(total, /drops|\p{Extended_Pictographic}/u, 'helpful, not a scare; no emojis');
      assert.match(await page.textContent('#total .careful'), /^Careful: 1 token is flagged in red below\. Do not buy more of it, and never approve it\.$/);
      assert.match(total, /Selling pays less than the estimate/);
      assert.match(total, /1 token is left out of the estimate/);
      const rows = await page.textContent('#rows');
      assert.match(rows, /vETH/);
      assert.match(rows, /74\.3% less than the pool price/);
      // A copy is junk: hidden until Show hidden is ticked, then shown with its warning.
      assert.doesNotMatch(rows, /A copy of/);
      assert.equal(await page.isHidden('#spam-line'), false);
      await page.check('#show-spam');
      assert.match(await page.textContent('#rows'), /A copy of .*not the real one/);
      assert.equal(await page.getAttribute('#rows a[href*="koinosscan"]', 'rel'), 'noopener noreferrer');
      for (const m of calls) assert.ok(reads.has(m), `not a read: ${m}`);
      assert.deepEqual(problems, []);
    });
  });
});

function tokenListMainnet() {
  return read('site/token-list/mainnet.json');
}
