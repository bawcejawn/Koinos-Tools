// Gem Minute in a real browser (Chromium), reading nothing but this site.
// Not part of "npm test". Run it with:  npm run test:gem-minute  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { watchPage } from '../../kit/testing/pretend-node.js';
import { dareHash, readDare } from '../../../site/assets/dare.js';
import { readPace } from '../src/gem-minute.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PHONE = { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true };
const SLOW = Array.from({ length: 12 }, () => '001').join(''); // a friend who had 5 points all along
const CARD = '#dare-over:not([hidden])';
const number = async (page) => Number((await page.textContent('#dare-number')).replace(/\D/g, ''));

test('gem-minute', { timeout: 5 * 60_000, concurrency: true }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;

  /** Opens the game. `fast`: its clock runs six times as fast, so a minute takes ten seconds. */
  async function open(options, hash = '', { fast = true } = {}) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const seen = watchPage(page);
    const outside = [];
    await page.route('**/*', (route) => { if (route.request().url().startsWith(site)) return route.continue(); outside.push(route.request().url()); return route.abort(); });
    if (fast) await page.addInitScript(() => { const real = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => real((ms) => f(ms * 6)); });
    await page.goto(`${site}/gem-minute/play/${hash}`);
    await page.waitForSelector('#dare-hint:not([hidden])');
    return { page, context, clean: () => { assert.deepEqual(seen.errors, []); assert.deepEqual(seen.dialogs, []); assert.deepEqual(outside, []); } };
  }
  /** Taps all over the tray until the card comes. */
  async function playOn(page, tap) {
    const { width, height } = page.viewportSize();
    for (let i = 0; !(await page.locator(CARD).count()); i += 1) {
      assert.ok(i < 400, 'the game ends');
      await tap(width * (0.1 + ((i * 37) % 80) / 100), height * 0.5);
      await page.waitForTimeout(70);
    }
  }

  /** The score line, written down each time it changes. */
  const follow = (page) => page.evaluate(() => { window.lines = []; new MutationObserver(() => window.lines.push(document.querySelector('#dare-score').innerText)).observe(document.querySelector('#dare-score'), { childList: true, characterData: true, subtree: true }); });

  // Each part has a browser window of its own, so they run side by side.
  const parts = [];
  parts.push(t.test('a phone: a whole game by touch, then dare a friend, who gets the same gems and sends it back', async () => {
    const { page, context, clean } = await open({ ...PHONE, permissions: ['clipboard-read', 'clipboard-write'] });
    assert.match(await page.textContent('#dare-hint'), /Gem Minute/);
    // Nothing runs before the first drop.
    await page.waitForTimeout(500);
    assert.equal(await page.textContent('#dare-score'), '0');
    await playOn(page, (x, y) => page.touchscreen.tap(x, y));
    const score = await number(page);
    assert.ok(score > 500, String(score));
    assert.equal(await page.textContent('#dare-result'), 'Your best yet!');
    assert.match(await page.textContent('.dare-rows'), /(?: to |Top rank!).*Biggest gem.*Longest chain/, 'the next rank (a lucky game reaches the top one), the biggest gem and the longest chain');
    await page.evaluate(() => { navigator.share = undefined; });
    await page.click('#dare-send');
    await page.waitForFunction(() => /Copied/.test(document.querySelector('#dare-status').textContent));
    const words = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(words, /^I made an? [A-Z][a-z ]+ and got [\d,]+ on Gem Minute in 60 seconds\.\n(💎|⬜){5} [A-Z][a-z ]+\nSame gems, your turn:\n/u);
    const link = new URL(words.match(/https?:\S+$/)[0]);
    assert.equal(link.pathname, '/gem-minute/play/');
    const [board, sent, pace] = readDare(link.hash);
    assert.equal(Number(sent), score);
    const noted = readPace(pace);
    assert.ok(noted.at(-1) > 0 && noted.at(-1) <= score, 'the link holds how the score grew');
    clean();
    await context.close();

    const friend = await open(PHONE, `#${dareHash(board, 5, SLOW)}`);
    assert.match(await friend.page.textContent('#dare-hint'), /Beat 5.*Same gems/);
    assert.match(await friend.page.textContent('#dare-score'), /Even/, 'nobody leads yet');
    await follow(friend.page);
    await playOn(friend.page, (x, y) => friend.page.touchscreen.tap(x, y));
    assert.ok((await friend.page.evaluate(() => window.lines)).some((l) => /\d ahead$/.test(l)), 'then it says how far ahead you are');
    assert.equal(await friend.page.textContent('#dare-result'), 'You beat 5!');
    assert.equal(await friend.page.textContent('.dare-button.is-main'), 'Send it back');
    await friend.page.getByText('Same gems again').click();
    assert.match(await friend.page.textContent('#dare-hint'), /Beat 5/);
    await friend.page.waitForSelector(CARD, { state: 'detached' });
    friend.clean();
    await friend.context.close();
  }));

  parts.push(t.test('links that are odd: a broken pace is a normal game, a board of its own colour each time', async () => {
    const { page, context, clean } = await open(PHONE, `#${dareHash('k3x9a', 700, 'not-a-pace')}`);
    assert.match(await page.textContent('#dare-hint'), /Gem Minute/);
    const table = () => page.evaluate(() => document.body.style.getPropertyValue('--field'));
    const seen = new Set();
    for (const board of ['aaaaa', 'bbbbb', 'ccccc', 'ddddd', 'eeeee', 'fffff']) {
      await page.evaluate((h) => { location.hash = h; }, dareHash(board, 700));
      await page.waitForFunction(() => /Beat 700/.test(document.querySelector('#dare-hint').textContent));
      await page.waitForTimeout(50);
      seen.add(await table());
    }
    assert.ok(seen.size >= 2, 'the table changes with the board');
    clean();
    await context.close();
  }));

  parts.push(t.test('small screen, less motion, losing: Try again is the filled button, and all of it can be reached', async () => {
    const { page, context, clean } = await open({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' }, `#${dareHash('k3x9a', 400000)}`);
    await playOn(page, (x, y) => page.mouse.click(x, y));
    const score = await number(page);
    assert.equal(await page.textContent('#dare-result'), `${(400005 - score).toLocaleString('en-US')} more to win`);
    assert.equal(await page.textContent('.dare-button.is-main'), 'Try again');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByText('New gems').click();
    assert.match(await page.textContent('#dare-hint'), /Gem Minute/);
    clean();
    await context.close();
  }));

  parts.push(t.test('keyboard: arrows aim, Space drops, the clock starts, sound off is remembered', async () => {
    const { page, context, clean } = await open({ viewport: { width: 1200, height: 800 } }, '#not-a-dare');
    assert.match(await page.textContent('#dare-hint'), /Gem Minute/, 'a broken link is a normal game');
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(100);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.press('Space');
    await page.waitForSelector('#dare-hint', { state: 'hidden' });
    await page.click('#dare-mute');
    await page.focus('#board');
    for (let i = 0; !(await page.locator(CARD).count()); i += 1) {
      assert.ok(i < 400, 'the game ends');
      await page.keyboard.press('Space');
      await page.waitForTimeout(70);
    }
    await page.reload();
    assert.match(await page.getAttribute('#dare-mute', 'aria-label'), /Sound is off/);
    clean();
    await context.close();
  }));

  parts.push(t.test('the tool page opens the game', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await page.goto(`${site}/gem-minute/`);
    await page.click('#play');
    await page.waitForURL('**/gem-minute/play/');
    assert.deepEqual(seen.errors, []);
    await page.close();
  }));
  await Promise.all(parts);
});
