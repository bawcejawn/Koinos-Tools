// The Mana budget helper page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:mana-budget  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.read_contract', 'chain.get_account_rc'];
// field 1 varint, as a token's balance_of answers
const u64 = (n) => { const b = [0x08]; let v = BigInt(n); do { let x = Number(v & 0x7fn); v >>= 7n; if (v) x |= 0x80; b.push(x); } while (v); return Buffer.from(b).toString('base64url'); };

test('mana-budget page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/mana-budget/`;

  await t.test('check an address: moves left now, a day, the wait for one more; read calls only', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {
      'chain.read_contract': { result: u64(10_000_000_000n) }, // 100 KOIN
      'chain.get_account_rc': { rc: '1000000000' }, // 10 Mana now
    } });
    await page.goto(base);
    await page.fill('#address', ME);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    const text = await page.textContent('#result');
    assert.match(text, /333/);
    assert.match(text, /666/);
    assert.match(text, /You can make 333 moves now\. 1 more every 3 min\./);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('out of Mana, another word and cost from the link: the wait; a bad cost says so with no read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {
      'chain.read_contract': { result: u64(1_000_000_000n) }, // 10 KOIN
      'chain.get_account_rc': { rc: '0' },
    } });
    await page.goto(`${base}?cost=1`);
    await page.selectOption('#action', 'play');
    await page.fill('#address', ME);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#result'), /Out of Mana for now\. Your next play is ready in 12 h\./);
    const before = node.calls.length;
    await page.fill('#cost', 'lots');
    await page.click('#check');
    await page.waitForFunction(() => /Type a number/.test(document.querySelector('#status').textContent));
    assert.equal(node.calls.length, before);
    await page.fill('#cost', '0');
    await page.click('#check');
    await page.waitForFunction(() => /more than 0/.test(document.querySelector('#status').textContent));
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
