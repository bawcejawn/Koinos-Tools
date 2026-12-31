// The one "Connect wallet" for the whole site (site/assets/wallet.js), in a real browser (Chromium), and the
// wallet scanner's calm "scan again" line when the node is busy. Carl, 2026-12-06: connecting "signs out on
// every click", and every token check showed an orange "Failed to fetch".
// A stand-in Kondor shares two PUBLIC addresses made for this run (no keys, nothing is signed) and counts how
// often it is asked. No chain and no internet: every request leaving this site is answered or refused here.
// Not part of "npm test". Run it with:  npm run test:wallet-connect  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Signer } from 'koilib';
import { buildSite } from '../../scripts/build-site.js';
import { createSiteServer } from '../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../site/', import.meta.url));
const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

test('one wallet connection for the whole site', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const port = server.address().port;
  const site = `http://127.0.0.1:${port}/`;
  // Public addresses only: the keys are thrown away at once.
  const [a1, a2] = [0, 1].map(() => new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress());

  // One browser profile: pages, reloads and new tabs share it, like a person's browser.
  const context = await browser.newContext();
  let asked = 0;
  await context.exposeFunction('kondorAsked', () => { asked += 1; });
  // busy: how the public node behaves. 'ok' answers; 'busy' answers chain id and history, but token reads
  // fail the way a rate-limited browser fetch does (no CORS header, so fetch throws "Failed to fetch").
  let busy = 'ok';
  await context.route('**/*', (route) => {
    const req = route.request();
    const u = req.url();
    if (u.endsWith('/lib/kondor-js/kondor.min.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = {
          getAccounts: async () => { window.kondorAsked(); return [{ address: ${JSON.stringify(a1)}, name: 'main' }, { address: ${JSON.stringify(a2)}, name: 'second' }]; },
          getSigner: () => ({}),
        };`,
      });
    }
    if (u.startsWith('https://api.koinos.io')) {
      const { method } = JSON.parse(req.postData() ?? '{}');
      const answer = (result) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result }) });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' } });
      if (method === 'chain.get_chain_id') return answer({ chain_id: MAINNET_CHAIN_ID });
      if (method === 'account_history.get_account_history') return answer({ values: [] });
      if (method === 'chain.invoke_system_call') return answer({});
      if (busy === 'busy') return route.abort('failed');
      return route.abort('internetdisconnected');
    }
    return u.startsWith(site) ? route.continue() : route.abort('internetdisconnected');
  });

  async function open(path) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    await page.goto(site + path);
    return { page, errors };
  }
  const summary = (page) => page.locator('details.wallet-bar > summary');
  const openBar = async (page) => {
    if (!(await page.locator('details.wallet-bar').getAttribute('open') !== null)) await summary(page).click();
  };

  await t.test('not connected: the header says Connect wallet', async () => {
    const { page, errors } = await open('');
    assert.match(await summary(page).innerText(), /Connect wallet/);
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('connect once on the hub: the header shows the address and the accounts', async () => {
    const { page, errors } = await open('');
    await openBar(page);
    await page.click('.wallet-row[data-chain="koinos"] button.connect');
    await page.waitForSelector('details.wallet-bar.connected');
    assert.match(await summary(page).innerText(), new RegExp(short(a1)));
    assert.equal(await page.locator(".wallet-row[data-chain=\"koinos\"] select.account-pick option").count(), 2, "both accounts in the switcher");
    assert.equal(asked, 1);
    // what is kept: public addresses only
    const kept = await page.evaluate(() => ({ ...localStorage }));
    assert.deepEqual(JSON.parse(kept['koinos-tools.wallet.koinos']), [a1, a2]);
    assert.ok(Object.keys(kept).every((k) => k.startsWith('koinos-tools.wallet.')), Object.keys(kept).join());
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('another page, a reload and a new tab stay connected, with no new wallet pop-up', async () => {
    const { page, errors } = await open('mana-calculator/');
    await page.waitForSelector('details.wallet-bar.connected');
    assert.equal(await page.inputValue('#who'), a1);
    await page.reload();
    await page.waitForSelector('details.wallet-bar.connected');
    assert.match(await summary(page).innerText(), new RegExp(short(a1)));
    const tab2 = await open('portfolio/');
    await tab2.page.waitForSelector('details.wallet-bar.connected');
    assert.equal(asked, 1, 'Kondor was not asked again');
    await tab2.page.close();
    await page.close();
    assert.deepEqual([...errors, ...tab2.errors], []);
  });

  await t.test('a page with its own Connect step is connected from memory', async () => {
    const { page, errors } = await open('escrow/?steps=all');
    await page.waitForFunction(() => /2 accounts shared/.test(document.getElementById('connected')?.textContent ?? ''));
    await page.waitForFunction((a) => document.getElementById('wallet').value === a, a1);
    assert.equal(asked, 1, 'no pop-up on page load');
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('allowances: a remembered wallet is checked at once, no Check press needed (Carl, 2026-12-09)', async () => {
    const { page, errors } = await open('allowances/');
    await page.waitForFunction((a) => document.getElementById('owner').value === a, a1);
    // the check ran by itself: the status moves on from "Connected" to the check's own answer
    await page.waitForFunction(() => !/^Connected: |^$/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#status'), /allowance|node|check/i);
    assert.equal(asked, 1, 'no pop-up on page load');
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('game kit: a remembered wallet fills the player but does not press Show before a game is given', async () => {
    const { page, errors } = await open('game-kit/');
    await page.waitForFunction((a) => document.getElementById('address').value === a, a1);
    await page.waitForTimeout(500);
    assert.doesNotMatch(await page.textContent('#status'), /game's address first/);
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('switch accounts in the header: no pop-up, and the page follows', async () => {
    const { page, errors } = await open('escrow/?steps=all');
    await page.waitForFunction((a) => document.getElementById('wallet').value === a, a1);
    await openBar(page);
    await page.selectOption('.wallet-row[data-chain="koinos"] select.account-pick', a2);
    await page.waitForFunction((a) => document.getElementById('wallet').value === a, a2);
    assert.match(await summary(page).innerText(), new RegExp(short(a2)));
    assert.equal(asked, 1);
    await page.close();
    const other = await open('mana-calculator/');
    await other.page.waitForSelector('details.wallet-bar.connected');
    assert.equal(await other.page.inputValue('#who'), a2);
    await other.page.close();
    assert.deepEqual([...errors, ...other.errors], []);
  });

  await t.test('the address of a page with its own Connect step is never filled into another box by mistake', async () => {
    const { page, errors } = await open('names/');
    await page.waitForFunction((a) => (document.getElementById('connected')?.textContent ?? '').includes(a), a2);
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('a remembered wallet never fills where coins go by itself; connecting in the header does', async () => {
    const { page, errors } = await open('pay-links/');
    await page.waitForFunction(() => /Connected: /.test(document.getElementById('connect').textContent));
    assert.equal(await page.inputValue('#to'), '', 'restore from memory left "pay me" empty');
    assert.match(await page.innerText('#make-status'), /Type the address that gets paid/);
    await openBar(page);
    await page.click('.wallet-row[data-chain="koinos"] button.change-account');
    await page.waitForFunction((a) => document.getElementById('to').value === a, a1);
    assert.equal(asked, 2, 'the header asked Kondor once, the page did not ask again');
    assert.equal(await page.textContent('#look-to'), `to ${a1.slice(0, 6)}…${a1.slice(-4)}`, 'the picture follows the address Connect filled in');
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('@names: a remembered wallet leaves the look-up on screen; connecting in the header opens the part it connects', async () => {
    const before = asked;
    const { page, errors } = await open('names/');
    await page.waitForFunction(() => /Connected: /.test(document.getElementById('connected').textContent));
    assert.ok(await page.locator('#q').isVisible(), 'the page does not switch by itself');
    await openBar(page);
    await page.click('.wallet-row[data-chain="koinos"] button.change-account');
    await page.waitForSelector('#new-name', { state: 'visible', timeout: 10_000 });
    asked = before; // the counts below are about their own steps
    await page.close();
    assert.deepEqual(errors, []);
  });

  // Audit AB-039: the tip jar and split the bill have no Connect step of their own; their "who gets paid" box
  // must still never fill from memory (a value planted in localStorage), only after the person connects.
  for (const id of ['tip-jar', 'split-bill']) {
    await t.test(`${id}: a remembered wallet does not fill "who gets paid" on load; picking it in the header does`, async () => {
      const { page, errors } = await open(`${id}/`);
      await page.waitForSelector('details.wallet-bar.connected');
      await page.waitForTimeout(500);
      assert.equal(await page.inputValue('#to'), '', 'restore from memory left "who gets paid" empty');
      await openBar(page);
      await page.click('.wallet-row[data-chain="koinos"] button.change-account');
      await page.waitForFunction(() => /^1/.test(document.getElementById('to').value));
      await page.close();
      assert.deepEqual(errors, []);
    });
  }

  // Carl, 2026-12-09: Kondor answers "Share other accounts" from its memory of the site, so the menu shows how to
  // remove the site in Kondor's connected sites, right where the person changes accounts.
  await t.test('Kondor sharing the same accounts again opens the "connected sites" steps in the wallet menu', async () => {
    const { page, errors } = await open('mana-calculator/');
    await page.waitForSelector('details.wallet-bar.connected');
    await openBar(page);
    const sites = page.locator('.wallet-row[data-chain="koinos"] details.kondor-sites');
    assert.equal(await sites.isVisible(), true);
    assert.equal(await sites.evaluate((d) => d.open), false);
    await page.click('.wallet-row[data-chain="koinos"] button.change-account');
    await page.waitForFunction(() => document.querySelector('.wallet-row[data-chain="koinos"] details.kondor-sites').open);
    assert.match(await page.innerText('.wallet-row[data-chain="koinos"] .wallet-address'), /Kondor shared the same accounts/);
    const steps = await sites.innerText();
    assert.match(steps, /connected sites/);
    assert.match(steps, new RegExp(`remove ${await page.evaluate(() => location.host)}`.replace(/\./g, '\\.')));
    assert.match(steps, /Nothing is sent and no coins move/);
    assert.equal(await page.locator('.wallet-row[data-chain="evm"] details.kondor-sites').count(), 0);
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('switching back to the second account for the next tests', async () => {
    const { page, errors } = await open('mana-calculator/');
    await openBar(page);
    await page.selectOption('.wallet-row[data-chain="koinos"] select.account-pick', a2);
    await page.waitForFunction((a) => document.getElementById('who').value === a, a2);
    await page.close();
    assert.deepEqual(errors, []);
  });

  await t.test('Disconnect forgets the wallet everywhere', async () => {
    const { page, errors } = await open('mana-calculator/');
    await page.waitForSelector('details.wallet-bar.connected');
    await openBar(page);
    await page.click('.wallet-row[data-chain="koinos"] button.disconnect');
    await page.waitForFunction(() => !document.querySelector('details.wallet-bar').classList.contains('connected'));
    assert.match(await page.innerText('.wallet-row[data-chain="koinos"] .wallet-address'), /remove it under Kondor's connected sites/);
    assert.equal(await page.locator('.wallet-row[data-chain="koinos"] details.kondor-sites').isVisible(), false);
    assert.match(await summary(page).innerText(), /Connect wallet/);
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos')), null);
    await page.close();
    const next = await open('escrow/?steps=all');
    await next.page.waitForTimeout(800);
    assert.match(await summary(next.page).innerText(), /Connect wallet/);
    assert.equal(await next.page.textContent('#connected'), '');
    await next.page.close();
    assert.deepEqual([...errors, ...next.errors], []);
  });

  await t.test('wallet scanner: a busy node gives one calm "scan again" line, not orange findings', async () => {
    busy = 'busy';
    const { page } = await open(`wallet-scanner/?address=${a1}`); // a link with an address scans by itself
    await page.waitForSelector('#missing-findings li', { timeout: 120_000 });
    const text = await page.innerText('#missing');
    assert.match(text, /Not loaded/);
    assert.match(text, /2 checks did not load: the node did not answer/);
    assert.match(text, /not a problem with the wallet/);
    assert.doesNotMatch(text, /Look at this|Failed to fetch|Could not check token/);
    assert.match(await page.innerText('#verdict'), /did not finish\. Click Scan again/);
    assert.equal(await page.locator('#findings li').count(), 0, 'nothing to fix was found, and it is not said to be all clear');
    assert.equal(await page.locator('#missing button.scan-again').count(), 1);
    await page.close();
  });
});
