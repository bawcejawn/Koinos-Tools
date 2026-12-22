// The Why won't it send? page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:why-wont-it-send  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.read_contract', 'chain.get_account_rc', 'chain.get_account_nonce', 'mempool.get_reserved_account_rc', 'mempool.get_pending_nonce'];
const nonce = (n) => Buffer.from([0x28, n]).toString('base64url') + '=';
const balance = (n) => { const b = []; let v = BigInt(n); do { let x = Number(v & 0x7fn); v >>= 7n; if (v) x |= 0x80; b.push(x); } while (v); return Buffer.from([0x08, ...b]).toString('base64'); };
// The Mana calculator's measured costs (the Pages build writes the real file): a KOIN send up to 0.03 KOIN.
const costs = (page) => page.route('**/mana-calculator/data/costs.json', (route) => route.fulfill({ contentType: 'application/json',
  body: JSON.stringify({ format: 'koinos-mana-costs/1', checkedAt: 1, headHeight: 1, costs: [{ kind: 'koin-transfer', count: 50, median: 2000000, high: 3000000 }] }) }));
// A node where `state.pending` and `state.reserved` can change between checks.
function answers(state) {
  return {
    'chain.read_contract': () => ({ result: balance(1_000_000_000) }),
    'chain.get_account_rc': () => ({ rc: state.rc ?? '1000000000' }),
    'chain.get_account_nonce': { nonce: nonce(5) },
    'mempool.get_reserved_account_rc': () => ({ rc: state.reserved }),
    'mempool.get_pending_nonce': () => (state.pending ? { nonce: nonce(state.pending) } : {}),
  };
}

test('why-wont-it-send page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/why-wont-it-send/`;

  await t.test('a waiting send: no cancel, wait; Watch says clear when it lands', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const state = { pending: 6, reserved: '2000000' };
    const node = await pretendNode(page, { site, answers: answers(state) });
    await costs(page);
    await page.clock.install();
    await page.goto(base);
    await page.fill('#address', ME);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    const text = `${await page.textContent('#result')} ${await page.textContent('#findings')}`;
    // One big answer first, then why, then the numbers; nothing is said twice.
    assert.deepEqual(await page.$$eval('#result > *', (kids) => kids.slice(0, 3).map((k) => k.className || k.id)), ['answer-big', 'why', 'stat-row']);
    assert.equal(text.match(/A send is waiting for a block/g).length, 1);
    assert.match(text, /no cancel button/);
    assert.match(text, /Mana is held/);
    assert.match(await page.textContent('#result'), /Wait before sending again/);
    assert.ok(await page.locator('#watch').isVisible());
    await page.click('#watch');
    await page.waitForFunction(() => /Watching: checked/.test(document.querySelector('#status').textContent));
    state.pending = 0;
    state.reserved = '0';
    await page.clock.runFor(10_500);
    await page.waitForFunction(() => /Clear at .*safe to send now/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#result .answer-big'), /Safe to send/);
    assert.equal(await page.textContent('#watch'), 'Watch until clear');
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('low Mana: red, with how long to wait; nothing waiting', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: answers({ pending: 0, reserved: '0', rc: '100' }) });
    await costs(page);
    await page.goto(`${base}?address=${ME}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#why'), /Not enough Mana for a send right now[\s\S]*refills by itself in about/);
    assert.match(await page.textContent('#why'), /up to 0\.03 KOIN of Mana/);
    assert.match(await page.textContent('#result'), /A send would fail right now/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('Try an example wallet: fills the public example and checks it (upgrade pass)', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: answers({ pending: 0, reserved: '0', rc: '100' }) });
    await costs(page);
    await page.goto(base);
    await page.click('button.try-example');
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.inputValue('#address'), '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB');
    assert.ok(node.calls.some((c) => JSON.stringify(c.params ?? {}).includes('199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB')));
    assert.equal(await page.locator('button.try-example').count(), 1);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(`${base}?address=${ME}`);
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

});
