// The koilib fixes page and the back-to-back page in a real browser (Chromium). Neither reads anything outside this
// site. Not part of "npm test". Run it with:  npm run test:koilib-fixes

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { MESSAGES } from '../src/words.js';

test('the koilib fixes and back-to-back pages', { timeout: 3 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(fileURLToPath(new URL('../../../site/', import.meta.url)));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;

  async function open(path) {
    const page = await browser.newPage();
    const bad = [];
    page.on('pageerror', (e) => bad.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
    page.on('request', (r) => { if (!r.url().startsWith(site)) bad.push(r.url()); });
    await page.goto(`${site}${path}`);
    return { page, bad };
  }

  await t.test('pick a problem: today and with the fixes; an error in plain words, shown as text', async () => {
    const { page, bad } = await open('/koilib-fixes/');
    await page.waitForFunction(() => /code 104/.test(document.querySelector('#today-steps').textContent));
    await page.click('[data-problem="freeze"]');
    assert.match(await page.textContent('#fixed-steps'), /10 seconds/);
    assert.equal(await page.getAttribute('[data-problem="mana"]', 'aria-pressed'), 'false');
    await page.click('#explain');
    assert.match(await page.textContent('#meaning'), /Paste an error first/);
    await page.click('text=Try error 104');
    assert.equal(await page.textContent('#meaning'), MESSAGES.mana_reserved);
    await page.fill('#error-text', '{"error":"<img src=x onerror=alert(1)>","code":1}');
    await page.click('#explain');
    assert.match(await page.textContent('#meaning'), /refused this transaction: <img/);
    assert.equal(await page.locator('#meaning img').count(), 0);
    await page.fill('#error-text', 'the cat sat on it');
    await page.click('#explain');
    assert.match(await page.textContent('#meaning'), /don.t know this one yet/);
    assert.deepEqual(bad, []);
    await page.close();
  });

  await t.test('the race: 30 seconds against 3, and more than 10 need another block', async () => {
    const { page, bad } = await open('/fast-tx-research/');
    await page.click('[data-sends="10"]');
    await page.waitForFunction(() => /about 30 seconds when you wait, about 3 when/.test(document.querySelector('#race-says').textContent));
    assert.equal(await page.locator('#waiting-blocks .race-block').count(), 10);
    assert.equal(await page.locator('#together-blocks .race-block').count(), 1);
    assert.equal(await page.locator('#together-blocks .race-dot').count(), 10);
    await page.click('[data-sends="25"]');
    await page.click('[data-sends="3"]'); // the newest press wins
    await page.waitForFunction(() => /^3 sends/.test(document.querySelector('#race-says').textContent));
    assert.equal(await page.locator('#waiting-blocks .race-dot').count(), 3);
    assert.deepEqual(bad, []);
    await page.close();
  });
});
