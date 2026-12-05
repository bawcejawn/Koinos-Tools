// The chain memory page in a real browser (Chromium), with its data files answered from a small
// made-up scan (test/fixtures), and once with no data yet (the first scan still running).
// Run with:  npm run test:chain-memory   (needs: npx playwright install chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSiteServer } from '../../../scripts/serve.js';
import { buildMemory } from '../src/build.js';
import { A, C, D, knowledge, sample } from '../test/fixtures/sample.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('chain memory page in a browser', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });

  const open = async ({ data = true } = {}) => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const outside = [];
    const files = buildMemory(sample(), knowledge);
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) { outside.push(url.href); return route.abort(); }
      const name = url.pathname.replace('/chain-memory/', '');
      if (url.pathname.startsWith('/chain-memory/') && name in files) {
        return data ? route.fulfill({ contentType: 'application/json', body: files[name] }) : route.fulfill({ status: 404, body: 'not found' });
      }
      return route.continue();
    });
    await page.goto(`${base}/chain-memory/`);
    return { page, errors, outside };
  };

  await t.test('numbers, shared code, search and demos', async () => {
    const { page, errors, outside } = await open();
    await page.waitForFunction(() => /Contracts ever uploaded/.test(document.querySelector('#counts').textContent));
    assert.match(await page.textContent('#counts'), /Contracts ever uploaded\s*4/);
    assert.match(await page.textContent('#families'), /KoinCity token template\s*2\s*2/);
    assert.match(await page.textContent('#updated'), /3,000,000/);

    await page.fill('#query', 'pair');
    await page.click('#search');
    await page.waitForFunction(() => /1 found/.test(document.querySelector('#found').textContent));
    assert.match(await page.textContent('#results'), new RegExp(`PAIR[\\s\\S]*Token list: known code[\\s\\S]*${C}`));

    await page.click('[data-demo="changed"]');
    await page.waitForFunction((a) => document.querySelector('#results').textContent.includes(a), A);
    const row = await page.textContent('#results');
    assert.match(row, /Code changed/);
    assert.match(row, /Approves its own upgrades/);
    assert.match(row, /Not in the token list yet/);
    // A token name that looks like a formula or HTML stays plain text.
    assert.match(row, /=HYPERLINK\("x"\)/);
    assert.equal(await page.$$eval('#results a', (as) => as.every((a) => a.href.startsWith('https://koinosscan.com/address/'))), true);

    await page.fill('#query', 'ETH');
    await page.press('#query', 'Enter');
    await page.waitForFunction((d) => document.querySelector('#results').textContent.includes(d), D);
    assert.match(await page.textContent('#results'), /LOOK-ALIKE/);

    assert.deepEqual(errors, []);
    assert.deepEqual(outside, [], 'the page only reads this site');
  });

  await t.test('before the first scan, it says the scan is running', async () => {
    const { page, errors } = await open({ data: false });
    await page.waitForFunction(() => /first full scan/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#counts'), /Waiting for the first scan/);
    assert.deepEqual(errors, []);
  });
});
