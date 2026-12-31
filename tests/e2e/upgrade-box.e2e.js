// The Upgrades box (site/assets/upgrade-panel.js) in a real browser, on a page of its own: a button acts only on the
// contract the box is telling about, and what happens later says which contract it was. No chain, no wallet.
// Part of  npm run test:mana-sponsor-page  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../scripts/build-site.js';
import { createSiteServer } from '../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../site/', import.meta.url));

test('Upgrades box: only the contract on screen', { timeout: 2 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const base = `http://127.0.0.1:${server.address().port}/`;
  await page.route('**/kit/src/upgrade.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export const NOTICE_MS = 172800000;
      export const readUpgrade = async ({ contract }) => ({ contract, upgrader: 'me' });
      export const describeUpgrade = (u) => ({ level: 'info', text: 'About ' + u.contract });
      export async function sendUpgradeAction(o) { window.sent.push(o.contract + ' by ' + o.provider.name); await new Promise((r) => setTimeout(r, 200)); if (window.fail) throw Object.assign(new Error('Sent, not confirmed.'), { unconfirmed: true }); return { blockNumber: 7 }; }`,
  }));
  await page.route('**/box-test', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="box"></div>' }));
  await page.goto(`${base}box-test`);
  await page.evaluate(async () => {
    window.sent = [];
    window.now = 'A';
    const { mountUpgradePanel } = await import('/assets/upgrade-panel.js');
    window.box = mountUpgradePanel(document.getElementById('box'), {
      abi: {}, codes: {}, codeUrl: '', contract: () => window.now, network: () => 'test', accounts: () => ['me'], signerFor: () => ({}),
      provider: () => ({ name: `node of ${window.now}`, getHeadInfo: async () => ({}), getChainId: async () => 'x' }),
    });
  });
  const cancel = () => page.click('[data-upgrade-action=cancel]');
  const says = (text) => page.waitForFunction((x) => document.getElementById('box').textContent.includes(x), text);
  await says('About A');
  // The page moved on to B, and the box does not know yet: the first press only shows B.
  await page.evaluate(() => { window.now = 'B'; });
  await cancel();
  await says('Another contract is picked on this page now');
  await says('About B');
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  await cancel();
  await says('Done for B (block 7)');
  assert.deepEqual(await page.evaluate(() => window.sent), ['B by node of B']);
  // A failure that comes after the page moved on names its own contract.
  await page.evaluate(() => { window.fail = true; });
  await cancel();
  await page.evaluate(() => { window.now = 'A'; window.box.refresh(); });
  await says('B: Sent, not confirmed.');
});
