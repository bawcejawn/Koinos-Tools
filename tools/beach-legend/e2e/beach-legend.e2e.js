// Operation Beach Legend in a real browser (Chromium, phone size) with a fake clock.
// Not part of "npm test". Run it with:  npm run test:beach-legend  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSiteServer } from '../../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

const PHONE = { viewport: { width: 390, height: 844 } };

test('beach legend', { timeout: 3 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;
  const open = async (options = {}, when = '2027-01-01T09:00:00') => {
    const context = await browser.newContext({ ...PHONE, ...options });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => { if (!r.url().startsWith(site)) errors.push(`left the site: ${r.url()}`); });
    if (when) await page.clock.install({ time: when });
    await page.goto(`${site}/apps/beach-legend/`);
    return { context, page, errors };
  };

  await t.test('a guided workout from Start to done, remembered after a reload', async () => {
    const { context, page, errors } = await open();
    assert.equal(await page.textContent('#dname'), 'The Boss Fight');
    await page.click('#start');
    assert.equal(await page.textContent('#gname'), 'March in place');
    await page.clock.runFor(61_000);
    assert.equal(await page.textContent('#gname'), 'Arm circles', 'the warm-up moves on by itself');
    for (let i = 0; i < 4; i++) await page.click('#nextb');
    assert.equal(await page.textContent('#gname'), 'Squats');
    await page.click('#glog [data-f="w"][data-n="1"]');
    await page.click('#glv [data-lv="0"]');
    assert.equal(await page.textContent('#amt'), '10 reps, 5 lb');
    await page.click('#nextb');
    await page.reload();
    assert.equal(await page.textContent('#start'), 'Keep going');
    await page.click('#start');
    assert.equal(await page.textContent('#gname'), 'Push-ups', 'picks up where it stopped');
    for (let i = 0; i < 60 && await page.textContent('#nextb') !== 'Finish'; i++) await page.click('#nextb');
    assert.equal(await page.textContent('#gname'), 'You did it!');
    await page.click('#nextb');
    await page.reload();
    await page.click('#t-wins');
    assert.equal(await page.textContent('#s-all'), '1');
    assert.match(await page.textContent('#strong'), /Squats10 reps, 5 lb/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('reminders follow the picked time, and the time is remembered', async () => {
    const { context, page, errors } = await open();
    await page.click('#t-remind');
    await page.selectOption('#time', '18');
    await page.reload();
    await page.click('#t-remind');
    assert.equal(await page.inputValue('#time'), '18');
    const href = await page.evaluate(() => document.querySelector('#ics').href);
    const answer = await page.request.get(href);
    assert.equal(answer.status(), 200);
    assert.match(answer.headers()['content-type'], /text\/calendar/);
    assert.match(await answer.text(), /T180000/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('Get the app: iPhone steps on an iPhone, other steps elsewhere', async () => {
    const other = await open();
    assert.equal(await other.page.isVisible('#get-apple'), false);
    assert.equal(await other.page.isVisible('#get-other'), true);
    await other.context.close();
    const iphone = await open({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_4 like Mac OS X) AppleWebKit/605.1.15 Version/26.4 Mobile/15E148 Safari/604.1' });
    assert.equal(await iphone.page.isVisible('#get-apple'), true);
    await iphone.context.close();
  });

  await t.test('broken saved data: it still opens', async () => {
    const { context, page, errors } = await open();
    await page.evaluate(() => localStorage.setItem('beachlegend', '{"days":{"2027-01-01":{"t":5,"l":{"squat":{"r":"<b>"}}},"x":1},"set":null}'));
    await page.reload();
    assert.equal(await page.textContent('#dname'), 'The Boss Fight');
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('opens with no internet after one visit', async () => {
    const context = await browser.newContext(PHONE);
    await context.addInitScript(() => { globalThis.__beachLegendSwTest = true; });
    const page = await context.newPage();
    await page.goto(`${site}/apps/beach-legend/`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload();
    assert.ok((await page.textContent('#dname')).length > 0);
    await context.close();
  });
});
