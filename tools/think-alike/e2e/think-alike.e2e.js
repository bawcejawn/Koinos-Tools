// Think Alike in a real browser (Chromium), with real taps. It must never read anything from outside: every request that is
// not this test's own site is blocked. Run it with:  npm run test:think-alike  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { dareHash, readDare, rng } from '../../../site/assets/dare.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { QUESTIONS } from '../src/questions.js';
import { fieldsOf, questionsOf, readFields } from '../src/think-alike.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const GAME = '0abcde';
const PICKS = [0, 1, 1, 0, 0, 1, 0, 1, 0, 2];

test('think-alike', { timeout: 3 * 60_000, concurrency: 3 }, async (t) => {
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
  const base = `${site}/think-alike/play/`;

  /** A page that may only read this site, and whose clipboard keeps what was copied (or refuses). */
  async function open(url, { size = { width: 390, height: 760 }, clipboard = true, context } = {}) {
    const page = await (context ?? await browser.newContext({ viewport: size })).newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.addInitScript((ok) => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { if (!ok) throw new Error('refused'); window.copied = text; } } });
    }, clipboard);
    await page.goto(url);
    return { page, done: () => { assert.equal(node.calls.length, 0); assert.deepEqual(seen, { errors: [], dialogs: [] }); } };
  }
  const turn = (page, i) => page.waitForFunction((n) => [...document.querySelectorAll('#dots li')].findIndex((li) => li.className === 'now') === n, i);
  async function play(page, picks, press = (pick) => page.click(pick ? '#b' : '#a')) {
    for (const [i, pick] of picks.entries()) {
      await turn(page, i);
      if (pick < 2) await press(pick);
    }
    await page.waitForSelector('#dare-send');
  }
  const settled = (page) => page.waitForFunction(() => document.querySelectorAll('#rows .show').length === 10 && !/^(Do you two|Do they|Your friend)/.test(document.getElementById('dare-result').textContent));
  const linkIn = (text) => text.slice(text.indexOf('http'));

  // Side by side: each part has a browser window of its own.
  await Promise.all([
  t.test('the whole circle: pick ten, a friend answers, the result comes back', async () => {
    const mine = await browser.newContext({ viewport: { width: 390, height: 760 } });
    const a = await open(base, { context: mine });
    assert.equal(await a.page.locator('#ring').isVisible(), false, 'no time limit on the first pair');
    assert.equal(await a.page.textContent('#how'), 'Tap the one you like');
    await play(a.page, Array(10).fill(0));
    await a.page.waitForFunction(() => /^You think like a [A-Z]\w+ /.test(document.getElementById('dare-result').textContent));
    assert.equal(await a.page.locator('#rows li').count(), 10);
    await a.page.click('#dare-send');
    const invite = linkIn(await a.page.evaluate(() => window.copied));
    assert.ok(invite.startsWith(`${base}#`), invite);

    const b = await open(invite);
    assert.match(await b.page.textContent('#how'), /A friend picked/);
    const asked = await b.page.textContent('#a .name');
    assert.equal(asked, questionsOf(readFields(readDare(new URL(invite).hash)).game, rng)[0].sides[0].name, 'the same first pair');
    await play(b.page, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0]);
    await settled(b.page);
    assert.equal(await b.page.textContent('#dare-number'), '8');
    assert.equal(await b.page.textContent('#dare-result'), 'Great minds');
    assert.equal(await b.page.locator('#rows .yes').count(), 8);
    await b.page.click('#dare-send');
    const words = await b.page.evaluate(() => window.copied);
    assert.match(words, /^We matched 8 of 10 on Think Alike\n🟩🟩🟩⬜🟩🟩🟩⬜🟩🟩\n/);

    const back = await open(linkIn(words), { context: mine });
    assert.equal(await back.page.textContent('#dare-result'), 'Your friend played!');
    await settled(back.page);
    assert.equal(await back.page.textContent('#dare-number'), '8');
    await back.page.getByText('Pick ten more for them').click();
    await turn(back.page, 0);
    assert.match(await back.page.textContent('#how'), /argue/, 'the next ten are of another kind');
    assert.equal(new URL(back.page.url()).hash, '', 'a reload does not bring the old result back');
    for (const x of [a, b, back]) x.done();
  }),

  t.test('a match, a miss and being too slow each say so, and the friend’s pick is shown', async () => {
    const { page, done } = await open(`${base}#${dareHash(...fieldsOf(GAME, PICKS))}`);
    const shouted = async (i, pick) => {
      await turn(page, i);
      if (pick !== null) await page.click(pick ? '#b' : '#a');
      await page.waitForSelector('#shout:not([hidden])');
      return page.textContent('#shout');
    };
    assert.equal(await shouted(0, 0), 'Match!');
    assert.equal(await shouted(1, 0), 'Really?');
    assert.equal(await page.textContent('.tag:not([hidden])'), 'Your friend’s pick');
    assert.equal(await page.locator('#b .tag').isVisible(), true);
    assert.equal(await shouted(2, null), 'Too slow!');
    assert.equal(await shouted(3, 0), 'Yes!');
    assert.equal(await shouted(4, 0), 'Match!');
    assert.equal(await shouted(5, 1), '3 in a row!');
    done();
  }),

  t.test('pass the phone, with the keyboard only', async () => {
    const { page, done } = await open(base);
    const keys = (pick) => page.keyboard.press(pick ? 'ArrowRight' : 'ArrowLeft');
    await play(page, Array(10).fill(1), keys);
    await page.getByText('Pass the phone').press('Enter');
    await turn(page, 0);
    assert.match(await page.textContent('#how'), /Your turn/);
    await play(page, Array(10).fill(0), keys);
    await settled(page);
    assert.equal(await page.textContent('#dare-number'), '0');
    assert.equal(await page.locator('#meet.apart').count(), 1);
    assert.equal(await page.textContent('#dare-result'), 'Total opposites');
    done();
  }),

  t.test('somebody else opens a result; broken links start a normal game; no copying allowed shows the words', async () => {
    const link = dareHash(...fieldsOf(GAME, PICKS, PICKS));
    const other = await open(`${base}#${link}`, { clipboard: false });
    assert.equal(await other.page.textContent('#dare-result'), 'Do they match?');
    await settled(other.page);
    assert.equal(await other.page.locator('#meet.love').count(), 1);
    assert.equal(await other.page.textContent('#dare-number'), '9', 'both too slow is not a match');
    await other.page.click('#dare-send');
    assert.ok((await other.page.inputValue('#dare-words')).endsWith(`#${link}`));
    // With earlier friends in this browser, the result says how this one compares; junk there is ignored.
    await other.page.evaluate(([game, key]) => localStorage.setItem(key, JSON.stringify({ sent: [game], matched: [{ id: 'x', n: 3, animal: 'Clever Fox 🦊' }, 'junk'] })), [fieldsOf(GAME, PICKS).join('.'), 'koinos-tools.think-alike.v1']);
    await other.page.reload();
    await other.page.locator('.dare-card').evaluate((card) => Promise.all(card.getAnimations().map((x) => x.finished)));
    const button = await other.page.locator('.dare-button').first().boundingBox();
    await other.page.waitForSelector('#record:not(.wait)');
    assert.deepEqual(await other.page.locator('.dare-button').first().boundingBox(), button, 'nothing under your thumb moves while the matches come in');
    assert.match(await other.page.textContent('#record'), /closest match so far/);
    assert.equal(await other.page.evaluate(() => JSON.parse(localStorage['koinos-tools.think-alike.v1']).matched.length), 2);
    other.done();
    for (const bad of [link.slice(0, -4), dareHash(GAME, 'zzzz'), dareHash('zabcde', '0000'), '<img src=x>']) {
      const { page, done } = await open(`${base}#${bad}`);
      assert.equal(await page.textContent('#how'), 'Tap the one you like', bad);
      await page.context().close();
      done();
    }
  }),

  t.test('small phone, wide screen, less motion: both names in sight, nothing sticks out', async () => {
    for (const size of [{ width: 320, height: 480 }, { width: 1280, height: 640 }, { width: 740, height: 340 }]) {
      const { page, done } = await open(base, { size });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const i of [0, 1]) {
        await turn(page, i);
        const clear = await page.evaluate(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const mid = [...document.querySelectorAll('#hello, #ring')].map((e) => e.getBoundingClientRect()).find((r) => r.width);
          const apart = (r) => r.bottom <= mid.top + 2 || r.top >= mid.bottom - 2 || r.right <= mid.left + 2 || r.left >= mid.right - 2;
          return document.documentElement.scrollWidth <= innerWidth && ['#a .name', '#b .name'].every((s) => apart(box(s)) && box(s).bottom <= innerHeight && box(s).top >= 0);
        });
        assert.ok(clear, `${size.width} x ${size.height}, question ${i + 1}`);
        await page.click('#a');
      }
      done();
    }
  }),

  t.test('every name fits on a small phone', async () => {
    const { page, done } = await open(base, { size: { width: 320, height: 568 } });
    const wide = await page.evaluate((names) => {
      const el = document.querySelector('#a .name');
      const room = document.querySelector('#a').clientWidth - 32;
      return names.filter((name) => { el.textContent = name; return el.scrollWidth > room || el.offsetHeight > 60; });
    }, QUESTIONS.flat().map((side) => side.name));
    assert.deepEqual(wide, []);
    done();
  }),

  t.test('on a phone, Send opens the phone’s own share sheet', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
    await context.addInitScript(() => { navigator.share = async ({ text }) => { window.shared = text; }; });
    const { page, done } = await open(`${base}#${dareHash(...fieldsOf(GAME, PICKS, PICKS))}`, { context });
    await page.tap('#dare-send');
    await page.waitForFunction(() => document.getElementById('dare-status').textContent.startsWith('Sent?'));
    assert.match(await page.evaluate(() => window.shared), /^We matched 9 of 10/);
    done();
  }),

  t.test('the tool page leads to the game', async () => {
    const { page, done } = await open(`${site}/think-alike/`);
    await page.click('#play');
    await turn(page, 0);
    assert.equal(page.url(), base);
    done();
  }),
  ]);
});
