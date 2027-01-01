// The games as phone apps, in a real browser (Chromium): installable, playing without internet, taking a new version by itself, and
// the "Get the app" page. npm run test:game-apps (needs Playwright's Chromium). The Android files: see docs/game-apps.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { listOf } from '../src/files.js';
import { GAMES } from '../src/games.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const asApp = () => { Object.defineProperty(navigator, 'standalone', { get: () => true }); };

test('games as phone apps', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const copy = mkdtempSync(join(tmpdir(), 'game-apps-'));
  cpSync(SITE, copy, { recursive: true });
  const server = createSiteServer(copy);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); rmSync(copy, { recursive: true, force: true }); });
  const games = GAMES.filter((g) => existsSync(join(copy, g.id, 'play/index.html')));
  /** Puts a changed game on the "site", as a publish does. */
  const publish = (id, words) => {
    const file = join(copy, id, 'play/app.js');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\ndocument.documentElement.dataset.build = '${words}';\n`);
    writeFileSync(join(copy, 'lib/game-apps', `${id}.json`), JSON.stringify(listOf(pathToFileURL(join(copy, '/')), id)));
  };
  const whole = (page) => page.waitForFunction(async () => {
    for (const n of await caches.keys()) if (n.startsWith('game-app-')) for (const r of await (await caches.open(n)).keys()) if (r.url.endsWith('/whole')) return true;
    return false;
  });
  const build = (page, words) => page.waitForFunction((w) => document.documentElement.dataset.build === w, words);

  for (const g of games) {
    await t.test(`${g.name}: installs, then opens with a dare and no internet`, async () => {
      const context = await browser.newContext(PHONE);
      await context.addInitScript(asApp);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(`${site}/${g.id}/play/`);
      const cdp = await context.newCDPSession(page);
      const m = await cdp.send('Page.getAppManifest');
      assert.deepEqual(m.errors, []);
      assert.equal(JSON.parse(m.data).name, g.name);
      assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito'), []);
      await whole(page);
      await context.setOffline(true);
      server.closeAllConnections();
      await page.goto(`${site}/${g.id}/play/#k3x9a.120.zz`);
      await page.reload();
      assert.equal(await page.evaluate(() => document.fonts.load('700 20px Rubik').then((f) => f.length > 0)), true);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  await t.test('a new version starts by itself, keeping the dare, but never in the middle of a game', async () => {
    const [g] = games;
    const context = await browser.newContext(PHONE);
    await context.addInitScript(asApp);
    let page = await context.newPage();
    await page.goto(`${site}/${g.id}/play/`);
    await whole(page);
    await page.close();
    publish(g.id, 'two');
    page = await context.newPage();
    await page.goto(`${site}/${g.id}/play/#keep-me`);
    await build(page, 'two');
    assert.equal(new URL(page.url()).hash, '#keep-me');
    await page.close();
    publish(g.id, 'three');
    // Someone who is already playing keeps the version they started with.
    page = await context.newPage();
    await page.addInitScript(() => { addEventListener('DOMContentLoaded', () => dispatchEvent(new PointerEvent('pointerdown'))); });
    await page.goto(`${site}/${g.id}/play/`);
    await page.waitForFunction(async () => (await caches.keys()).filter((n) => n.startsWith('game-app-')).length === 1 && document.documentElement.dataset.build);
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.build), 'two');
    await page.close();
    page = await context.newPage();
    await page.goto(`${site}/${g.id}/play/`);
    await build(page, 'three');
    // A half-published site (a file that does not match the list) changes nothing.
    writeFileSync(join(copy, 'lib/game-apps', `${g.id}.json`), JSON.stringify({ game: g.id, version: '0123456789abcdef', files: { [`${g.id}/play/index.html`]: 'f'.repeat(64) } }));
    await page.reload();
    await page.waitForTimeout(1000);
    await context.setOffline(true);
    await page.reload();
    await build(page, 'three');
    await context.close();
  });

  await t.test('the Update button: an answer when asked, out of the way of a game, one tap to the new version', async () => {
    const [g] = games;
    writeFileSync(join(copy, 'lib/game-apps', `${g.id}.json`), JSON.stringify(listOf(pathToFileURL(join(copy, '/')), g.id)));
    const context = await browser.newContext(PHONE);
    await context.addInitScript(asApp);
    const page = await context.newPage();
    await page.goto(`${site}/${g.id}/play/#keep-me`);
    await whole(page);
    const button = page.locator('.app-update');
    const says = (words) => page.waitForFunction((w) => document.querySelector('.app-update').textContent === w, words);
    await button.tap();
    await says('Newest');
    await context.setOffline(true);
    server.closeAllConnections();
    await says('Check for an update');
    await button.tap();
    await says('No answer');
    await context.setOffline(false);
    const play = () => page.evaluate(() => { for (const type of ['pointerdown', 'pointerup']) dispatchEvent(new PointerEvent(type)); });
    await says('Check for an update');
    await play();
    assert.equal(await button.isVisible(), false, 'gone while playing');
    publish(g.id, 'four');
    await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.active.postMessage('look')));
    await says('Update');
    await play();
    assert.equal(await button.isVisible(), false, 'a waiting update stays out of the way too');
    await button.waitFor({ state: 'visible' });
    assert.notEqual(await page.evaluate(() => document.documentElement.dataset.build), 'four');
    // The result card carries it as well, and gives it back.
    await page.evaluate(() => { const over = document.getElementById('dare-over'); const card = document.createElement('div'); card.className = 'dare-card'; over.replaceChildren(card); over.hidden = false; });
    await page.locator('.dare-card .app-update').waitFor();
    await page.evaluate(() => { const over = document.getElementById('dare-over'); over.hidden = true; over.replaceChildren(); });
    await page.locator('body > .app-update').waitFor();
    await button.tap();
    await build(page, 'four');
    await says('Updated');
    assert.equal(new URL(page.url()).hash, '#keep-me');
    await context.close();
  });

  await t.test('a plain visit from a friend\'s link keeps nothing on the phone', async () => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    await page.goto(`${site}/${games[0].id}/play/`);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
    assert.equal(await page.locator('.app-update').count(), 0);
    await context.close();
  });

  await t.test('a plain visit: the card ends with "Get the app" for this same game, once; an installed game has none', async () => {
    const card = () => { const over = document.getElementById('dare-over'); const c = document.createElement('div'); c.className = 'dare-card'; over.replaceChildren(c); over.hidden = false; };
    for (const g of games) {
      for (const app of [false, true]) {
        const context = await browser.newContext(PHONE);
        if (app) await context.addInitScript(asApp);
        const page = await context.newPage();
        await page.goto(`${site}/${g.id}/play/`);
        for (let i = 0; i < 2; i += 1) { await page.evaluate(card); await page.evaluate(() => new Promise((r) => { setTimeout(r, 20); })); }
        assert.deepEqual(await page.$$eval('.app-get', (a) => a.map((x) => [x.href, x.target])), app ? [] : [[`${site}/${g.id}/play/get/`, '_blank']], `${g.id} ${app}`);
        assert.equal(await page.locator('.app-get').isVisible(), !app);
        await context.close();
      }
    }
  });

  await t.test('the "Get the app" page: iPhone taps, Android taps, in-app browsers, the install button', async () => {
    const open = async (userAgent, width = 390) => {
      const context = await browser.newContext({ ...PHONE, viewport: { width, height: 800 }, userAgent });
      const page = await context.newPage();
      await page.goto(`${site}/${games[0].id}/play/get/`);
      return page;
    };
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
    const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
    let page = await open(iphone, 320);
    assert.match(await page.innerText('#how'), /Add to Home Screen/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.context().close();
    page = await open(`${iphone} Instagram 400.0`);
    assert.match(await page.innerText('#how'), /in your browser first/);
    await page.context().close();
    page = await open(android);
    assert.match(await page.innerText('#how'), /Install/);
    await page.evaluate(() => {
      const e = Object.assign(new Event('beforeinstallprompt'), { prompt: async () => { globalThis.asked = true; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
      dispatchEvent(e);
    });
    assert.equal(await page.isVisible('#how'), false);
    await page.click('#install');
    await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
    assert.equal(await page.evaluate(() => globalThis.asked), true);
    assert.match(await page.innerText('#done'), /Installed/);
    await page.context().close();
  });
});
