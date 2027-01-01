// Copy My Shot in a real browser (Chromium). Nothing may be read from outside the test's own site.
// Not part of "npm test". Run it with:  npm run test:copy-my-shot  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { boardOfDay, dareHash, rng } from '../../../site/assets/dare.js';
import * as E from '../src/copy-my-shot.js';
import { fingerprint } from '../scripts/fingerprint.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const GOOD = [36, 90];  // first court: left wall, roof, in
const MISS = [0, 40];   // first court: straight up and down

test('copy-my-shot page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;
  const base = `${site}/copy-my-shot/play/`;
  const dare = (pull, me = 0, you = 0, court = 0) => `${base}#${dareHash(...E.shotFields({ court, pull, me, you }))}`;

  async function open(url, options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
    const page = await context.newPage();
    const wrong = [];
    page.on('pageerror', (e) => wrong.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); });
    await page.route('**/*', (r) => { if (r.request().url().startsWith(site)) return r.continue(); wrong.push(r.request().url()); return r.abort(); });
    await page.goto(url);
    const title = (text) => page.waitForFunction((x) => document.getElementById('title').textContent.includes(x), text, { timeout: 20_000 });
    /** Pulls back with the mouse or finger by whole units, and lets go. */
    const shoot = async (pull) => {
      const { width, height } = page.viewportSize();
      const low = height <= 620;
      const k = Math.min((width - 22) / E.W, (height - (low ? 78 + 66 : 104 + 84) - 22) / E.H) * 1.25;
      const [x, y] = [width / 2, height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (pull[0] + Math.sign(pull[0]) * 0.4) * k, y + (pull[1] + 0.4) * k, { steps: 3 });
      await page.mouse.up();
    };
    const close = async () => { assert.deepEqual(wrong, []); await context.close(); };
    return { page, context, title, shoot, close };
  }

  await t.test('the browser plays every shot as Node does, to the last bit', async () => {
    const { page, close } = await open(base);
    const print = await page.evaluate(`import('/lib/tools/copy-my-shot/src/copy-my-shot.js').then((E) => (${fingerprint})(E))`);
    assert.equal(print, fingerprint(E));
    await close();
  });

  await t.test('open and play: a miss, a shot that goes in, and one press sends it', async () => {
    const { page, context, title, shoot, close } = await open(base);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await title('Make a trick shot');
    assert.equal(await page.isVisible('#dare'), false, 'nothing to send yet');
    await shoot(MISS);
    await title('Again!');
    await shoot(GOOD);
    await title('Off the left wall and roof, and in!');
    assert.equal(await page.textContent('#sub'), '★★☆ New star! 2 of 60');
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.copy-my-shot.stars.v1')), `2${'0'.repeat(19)}`);
    await page.click('#dare');
    await page.waitForSelector('#dare-status:has-text("Copied")');
    assert.equal(await page.textContent('#dare-number'), '2 bounces');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `Off the left wall and roof, and in. You get five balls. Copy my shot: ${dare(GOOD)}`);
    await page.click('button:has-text("Make a trickier one")');
    assert.equal(await page.isVisible('#dare'), true, 'the good shot can still be sent');
    await page.click('#court');
    await title('Make a trick shot');
    assert.equal(await page.isVisible('#dare'), false);
    await page.reload();
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.copy-my-shot.court.v1')), '1', 'the court is remembered');
    await close();
  });

  await t.test('a friend copies it, then sets the next one on a new court', async () => {
    const { page, title, shoot, close } = await open(dare(GOOD, 1, 1));
    await title('Your friend’s shot');
    assert.equal(await page.textContent('#sub'), 'You 1, friend 1');
    await title('Now copy it');
    assert.deepEqual(await page.locator('#path li span').allTextContents(), ['left wall', 'roof']);
    await shoot(MISS);
    await title('That was the floor');
    assert.equal(await page.textContent('#sub'), 'It had to be the left wall');
    await title('Ball 2 of 5');
    assert.equal(await page.locator('#balls .used').count(), 1);
    await shoot(GOOD);
    await page.waitForSelector('#dare-result:has-text("You copied it!")');
    assert.equal(await page.textContent('#dare-number'), 'You 2, friend 1');
    assert.equal(await page.locator('#dare-over canvas.shot').count(), 1, 'the shot is drawn on the card');
    await page.click('button:has-text("Set the next shot")');
    await title('Your turn to set one');
    assert.equal(await page.textContent('#sub'), 'You 2, friend 1');
    assert.equal(await page.isVisible('#today'), false);
    assert.equal(await page.isVisible('#balls'), false);
    // what goes back to the friend says which ball copied theirs
    let reply = null;
    for (let x = -60; x <= 60 && !reply; x += 3) for (let y = 40; y <= 80 && !reply; y += 5) { const p = E.cleanPull(x, y); if (p && E.play(1, p).made) reply = p; }
    await shoot(reply);
    await page.waitForSelector('#dare:visible', { timeout: 20_000 });
    await page.click('#dare');
    await page.waitForSelector('#dare-words:not([hidden])');
    const words = await page.inputValue('#dare-words');
    assert.ok(words.startsWith('I copied yours on ball 2. '), words);
    assert.ok(words.endsWith(dare(reply, 2, 1, 1)), words);
    await close();
  });

  await t.test('five misses: they got you, five more balls, or a shot of your own', async () => {
    const { page, title, shoot, close } = await open(dare(GOOD, 2, 1));
    await page.mouse.click(195, 420); // a tap skips the replay
    await title('Now copy it');
    for (let i = 0; i < 5; i += 1) {
      if (i) await title(`Ball ${i + 1} of 5`);
      await shoot(MISS);
      await title('That was the floor');
    }
    await page.waitForSelector('#dare-result:has-text("They win the match")');
    assert.equal(await page.textContent('#dare-number'), 'You 1, friend 3');
    await page.click('button:has-text("Five more balls")');
    await title('Now copy it');
    assert.equal(await page.locator('#balls .used').count(), 0);
    await close();
  });

  await t.test("today's shot: watch it, copy it, and it is marked done", async () => {
    const { page, title, shoot, close } = await open(base);
    await page.click('#today');
    await title('Today’s shot');
    const shot = E.dailyShot(rng(`copy-my-shot:${boardOfDay()}`));
    await title('Now copy it');
    await shoot(shot.pull);
    await page.waitForSelector('#dare-result:has-text("You copied it!")', { timeout: 20_000 });
    assert.equal(await page.textContent('#dare-number'), 'First ball!');
    assert.match(await page.textContent('.dare-more'), /^Next game: /);
    await page.click('#dare-send');
    await page.waitForSelector('#dare-words:not([hidden])');
    assert.match(await page.inputValue('#dare-words'), /^Today’s shot, copied on ball 1\n🟩\nYour turn: http/);
    await page.click('button:has-text("Set my own shot")');
    await page.waitForSelector('#today:has-text("✓")');
    await close();
  });

  await t.test('a finger that slips as it lifts does not spoil the aim', async () => {
    const { page, title, close } = await open(base);
    const k = (368 / E.W) * 1.25;
    await page.mouse.move(195, 420);
    await page.mouse.down();
    await page.mouse.move(195 + 36.4 * k, 420 + 90.4 * k, { steps: 3 });
    await page.waitForTimeout(250);
    await page.mouse.move(195 + 33.4 * k, 420 + 88.4 * k);
    await page.mouse.up();
    await title('Off the left wall and roof, and in!');
    await page.click('#dare');
    await page.waitForSelector('#dare-words:not([hidden])');
    assert.ok((await page.inputValue('#dare-words')).endsWith(dare(GOOD)));
    await close();
  });

  await t.test('every court is drawn and played without an error', async () => {
    const { page, title, shoot, close } = await open(base);
    for (let i = 0; i < E.COURTS.length; i += 1) {
      await shoot([(i * 17) % 60 - 30, 80]);
      await page.waitForTimeout(500);
      await page.click('#court');
      await title('Make a trick shot');
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.copy-my-shot.court.v1')), '0', 'round to the first again');
    await close();
  });

  await t.test('a link that was cut off, made up, or holds a miss starts a normal game', async () => {
    for (const url of [dare(GOOD).slice(0, -3), `${base}#<b>x</b>`, dare(MISS), `${base}#${dareHash(99, 136, 190, 0, 0)}`]) {
      const { title, close } = await open(url);
      await title('Make a trick shot');
      await close();
    }
  });

  await t.test('320 pixels wide, keyboard only, less motion', async () => {
    const { page, title, close } = await open(base, { viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.focus('#c');
    // From the first aim, 0,66, to 36,90, in steps of 3. Going down first keeps it inside the longest pull.
    for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowDown');
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await title('Off the left wall and roof, and in!');
    const [d, c] = [await page.locator('#dare').boundingBox(), await page.locator('#court').boundingBox()];
    assert.ok(d.x >= 0 && d.x + d.width <= c.x && c.x + c.width <= 320, 'both buttons fit side by side');
    await page.click('#dare');
    await page.waitForSelector('#dare-words:not([hidden])'); // no share sheet and no clipboard: the words to copy by hand
    assert.equal(await page.inputValue('#dare-words'), `Off the left wall and roof, and in. You get five balls. Copy my shot: ${dare(GOOD)}`);
    await close();
  });

  await t.test('the tool page leads to the game, and holds no game of its own', async () => {
    const { page, close } = await open(`${site}/copy-my-shot/`);
    await page.click('#play');
    await page.waitForURL(base);
    await close();
  });
});
