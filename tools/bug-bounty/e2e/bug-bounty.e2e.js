// The Bug bounty board page in a real browser (Chromium), with a test bounty list and a pretend mainnet node:
// never mainnet. Not part of "npm test". Run it with:  npm run test:bug-bounty  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { READ_METHODS } from '../../kit/src/chain-read.js';
import { base58Encode, base64ToBytes, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { FORMAT } from '../src/bug-bounty.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const RICH = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const POOR = '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr';
const BALANCES = { [RICH]: 500_000_000_000n, [POOR]: 1_000_000_000n };
const b = (id, extra) => ({
  id, project: `Project ${id}`, contracts: ['17JXKTCKbhAemkUnU7414frEXBj2X6DebR'], fundsAt: RICH,
  token: { address: KOIN, symbol: 'KOIN', decimals: 8 }, rewards: { critical: '100000000000', low: '1000000000' },
  contact: 'https://example.com/security', status: 'open', posted: '2026-12-11', issue: 7, ...extra,
});
const LIST = { format: FORMAT, bounties: [
  b('funded-one', { paid: [{ date: '2026-12-11', amount: '1000000000', severity: 'low', tx: `0x1220${'b'.repeat(64)}` }] }),
  b('short-one', { fundsAt: POOR, project: '<img src=x onerror=alert(1)>' }),
  b('closed-one', { status: 'closed', posted: '2026-11-01' }),
] };

test('bug bounty page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;

  async function open(list, query = '') {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {
      'chain.read_contract': (p) => ({ result: bytesToBase64url(encodeMessage([[1, BALANCES[base58Encode(decodeFields(base64ToBytes(p.args))[1][0])] ?? 0n]])) }),
    } });
    await page.route('**/bug-bounty/bounties.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(list) }));
    await page.goto(`${site}/bug-bounty/${query}`);
    return { page, seen, node };
  }

  await t.test('open bounties with live funding checks, payouts, private report links; closed ones on request', async () => {
    const { page, seen, node } = await open(LIST);
    await page.waitForFunction(() => /Done/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('.bounty-card').count(), 2);
    assert.ok(await page.locator('#example').isHidden(), 'the example never stands next to real bounties');
    assert.match(await page.textContent('[data-bounty="funded-one"] .bounty-funding'), /Funded: 5000 KOIN held, enough for the top reward of 1000 KOIN/);
    assert.match(await page.textContent('[data-bounty="short-one"] .bounty-funding'), /holds 10 KOIN, less than the top reward/);
    assert.match(await page.textContent('[data-bounty="short-one"] h3'), /<img src=x/);
    assert.match(await page.textContent('[data-bounty="funded-one"] details summary'), /1 payout: 10 KOIN in all/);
    assert.equal(await page.getAttribute('[data-bounty="funded-one"] a:has-text("Report privately")', 'href'), 'https://example.com/security');
    assert.match(await page.getAttribute('#post', 'href'), /^https:\/\/github\.com\/bawcejawn\/Koinos-Tools\/issues\/new\?/);
    await page.selectOption('#show', 'all');
    assert.equal(await page.locator('.bounty-card').count(), 3);
    assert.match(await page.textContent('[data-bounty="closed-one"]'), /Closed: no new reports/);
    assert.equal(await page.locator('[data-bounty="closed-one"] a:has-text("Report privately")').count(), 0);
    for (const c of node.calls) assert.ok(READ_METHODS.includes(c.method), c.method);
    assert.equal(node.calls.length, 2, 'one balance read per open bounty');
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('no bounties, and a damaged list: plain words', async () => {
    const empty = await open({ format: FORMAT, bounties: [] });
    await empty.page.waitForSelector('#bounties p');
    assert.match(await empty.page.textContent('#bounties'), /No bounties posted yet/);
    assert.match(await empty.page.textContent('#example'), /Example, not a real bounty/);
    await empty.page.close();
    const bad = await open({ format: FORMAT, bounties: [b('x!', {})] });
    await bad.page.waitForSelector('#status.bad');
    assert.match(await bad.page.textContent('#status'), /damaged/);
    assert.equal(await bad.page.locator('.bounty-card').count(), 0);
    await bad.page.close();
  });
});
