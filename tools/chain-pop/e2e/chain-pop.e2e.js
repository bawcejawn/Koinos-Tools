// Chain Pop in a real browser (Chromium). Run it with:  npm run test:chain-pop  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { dareHash, readScoreDare } from '../../../site/assets/dare.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('Chain Pop', { timeout: 4 * 60_000 }, async (t) => {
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
  const game = `${site}/chain-pop/play/`;

  async function open(url, options = {}, before = () => {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, ...options });
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.addInitScript(before);
    await page.clock.install({ time: new Date('2026-12-31T12:00:00Z') });
    await page.goto(url);
    await page.clock.runFor(500);
    return { page, seen, node, context };
  }
  const say = (page) => page.textContent('#dare-title');
  // One tap in each round; the clock runs in steps, so three rounds take a moment.
  async function play(page, press = () => page.touchscreen.tap(195, 400)) {
    for (let i = 0; i < 3; i += 1) {
      await press();
      assert.ok(await page.locator('#dare-hint').isHidden(), 'the words leave with the tap');
      for (let s = 0; s < 40 && await page.locator('#dare-over').isHidden() && (await page.locator('#dare-hint').isHidden() || !new RegExp(`Round ${i + 2}`).test(await say(page))); s += 1) await page.clock.runFor(500);
    }
    await page.waitForSelector('#dare-over:not([hidden])');
    return Number(await page.textContent('#dare-number'));
  }

  await t.test('three taps, a score, and a dare that gives a friend the same dots', async () => {
    const a = await open(game, {}, () => { navigator.share = async (d) => { window.shared = d.text; }; });
    assert.equal(await say(a.page), 'Chain Pop');
    const score = await play(a.page);
    assert.ok(score > 20 && score <= 165, String(score));
    assert.equal(await a.page.locator('.dare-rows li').count(), 3);
    await a.page.click('#dare-send');
    const text = await a.page.evaluate(() => window.shared);
    assert.match(text, /^I popped \d+ on Chain Pop\..* Your turn: http/);
    assert.equal(await a.page.textContent('#dare-status'), 'Sent? Now wait for their score.');
    const link = text.split(' ').at(-1);
    assert.deepEqual(readScoreDare(new URL(link).hash, 165).score, score);

    const b = await open(link);
    assert.equal(await say(b.page), `Beat ${score}`);
    assert.match(await b.page.textContent('#dare-score'), new RegExp(`beat ${score}$`));
    await play(b.page);
    assert.match(await b.page.textContent('#dare-result'), /You beat|A tie|more to win/);
    for (const x of [a, b]) {
      assert.deepEqual(x.seen.errors, []);
      assert.equal(x.node.calls.length, 0);
      await x.context.close();
    }
  });

  await t.test('losing makes Try again the main button, winning makes it Send it back', async () => {
    const lost = await open(`${game}#${dareHash('k3x9a', 165)}`);
    await play(lost.page);
    assert.equal(await lost.page.textContent('.dare-button.is-main'), 'Try again');
    await lost.page.click('.dare-button.is-main');
    assert.equal(await say(lost.page), 'Beat 165', 'the same dare again');
    await lost.context.close();
    const won = await open(`${game}#${dareHash('k3x9a', 1)}`);
    await play(won.page);
    assert.equal(await won.page.textContent('.dare-button.is-main'), 'Send it back');
    assert.equal(await won.page.textContent('#dare-result'), 'You beat 1!');
    await won.page.click('text=New dots');
    assert.equal(await say(won.page), 'Chain Pop', 'new dots are no dare');
    await won.context.close();
  });

  await t.test('no share sheet and no clipboard: the words are there to copy by hand; a cut link is a normal game', async () => {
    const { page, context } = await open(`${game}#k3x9a.12`, { hasTouch: false, isMobile: false }, () => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } });
    });
    assert.equal(await say(page), 'Chain Pop');
    await play(page, () => page.mouse.click(195, 400));
    await page.click('#dare-send');
    assert.match(await page.inputValue('#dare-words'), /I popped \d+/);
    assert.match(await page.textContent('#dare-status'), /Copy this/);
    await context.close();
  });

  await t.test('sound off is remembered; blocked storage still plays; the keyboard plays; it fits 320 pixels', async () => {
    const a = await open(game);
    await a.page.click('#dare-mute');
    await a.page.reload();
    assert.match(await a.page.getAttribute('#dare-mute', 'aria-label'), /^Sound is off/);
    await a.context.close();
    const b = await open(game, { viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' }, () => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
    });
    await b.page.focus('#board');
    await play(b.page, async () => { await b.page.keyboard.press('ArrowUp'); await b.page.keyboard.press('Space'); });
    assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const card = await b.page.locator('.dare-card').boundingBox();
    assert.ok(card.x >= 0 && card.x + card.width <= 320);
    assert.deepEqual(b.seen.errors, []);
    await b.context.close();
  });

  await t.test('the tool page opens the game', async () => {
    const { page, seen, context } = await open(`${site}/chain-pop/`);
    await page.click('#play');
    await page.waitForURL(game);
    await page.waitForSelector('#dare-title');
    assert.deepEqual(seen.errors, []);
    await context.close();
  });
});
