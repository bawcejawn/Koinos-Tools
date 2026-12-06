// The picture book in a real browser (Chromium): every page, at desktop and phone width, with no
// sideways scroll and no script error; quizzes give stars that stay; every toy plays; every Try it
// button goes to a live tool page. No network: requests to other sites are answered "offline".
// Run: npm run test:layout (needs Playwright's Chromium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createSiteServer } from '../../scripts/serve.js';
import { CHAPTERS } from '../../site/book/chapters.js';

const SITE = join(fileURLToPath(new URL('../../', import.meta.url)), 'site');
const tools = JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools;
const storyPages = CHAPTERS.flatMap((c) => c.pages);
const TOTAL = storyPages.length + 3; // cover, story, coming soon, the end

let server;
let base;
let browser;

before(async () => {
  server = createSiteServer(SITE);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(width, height, hash = '') {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(`${base}book/${hash}`);
  await page.waitForSelector('.spread');
  return { context, page, problems };
}

for (const [size, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
  test(`book at ${size} width: every page turns, shows its picture and words, never scrolls sideways`, async () => {
    const { context, page, problems } = await open(width, height);
    try {
      assert.match(await page.textContent('#page-count'), new RegExp(`Page 1 of ${TOTAL}`));
      assert.equal(await page.isDisabled('#prev'), true);
      for (let i = 0; i < TOTAL; i++) {
        const state = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          svg: document.querySelectorAll('.art svg.scene').length,
          words: document.querySelector('.words').textContent.trim().length,
          hash: location.hash,
        }));
        assert.ok(state.overflow <= 1, `page ${i + 1} scrolls sideways by ${state.overflow}px`);
        assert.equal(state.svg, 1, `page ${i + 1} has a picture`);
        assert.ok(state.words > 10, `page ${i + 1} has words`);
        if (i >= 1 && i <= storyPages.length) {
          assert.equal(state.hash, `#${storyPages[i - 1].id}`);
          assert.ok((await page.textContent('.story')).includes(storyPages[i - 1].text));
        }
        if (i < TOTAL - 1) await page.click('#next');
      }
      assert.equal(await page.isDisabled('#next'), true);
      assert.match(await page.textContent('.words'), /The end/);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  });
}

test('a link opens its page; arrow keys and the chapter list turn pages', async () => {
  const { context, page } = await open(1280, 900, '#escrow');
  try {
    assert.match(await page.textContent('.story'), /escrow box/);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => location.hash), '#open-deals');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.evaluate(() => location.hash), '#fair-price');
    await page.click('#contents summary');
    await page.click(`#contents-list button:has-text("${CHAPTERS.at(-1).title}")`);
    assert.equal(await page.evaluate(() => location.hash), `#${CHAPTERS.at(-1).pages[0].id}`);
    assert.ok(await page.locator('#contents-list button[aria-current]').count() >= 1);
    // an unknown link starts at the cover
    await page.goto(`${base}book/#no-such-page`);
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#page-count'), /Page 1 of/);
    // a broken link (bad % code) also starts at the cover, with no script error
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}book/#%E0%A4%A`);
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#page-count'), /Page 1 of/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('quiz: a wrong answer asks to try again; the right one gives a star that is kept', async () => {
  const quizPage = storyPages.find((p) => p.quiz);
  const { context, page } = await open(1280, 900, `#${quizPage.id}`);
  try {
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector('.quiz');
    assert.match(await page.textContent('#stars'), /⭐ 0 of/);
    const wrong = quizPage.quiz.answer === 0 ? 1 : 0;
    await page.locator('.quiz-btn').nth(wrong).click();
    assert.match(await page.textContent('.quiz-say'), /Try again/);
    await page.locator('.quiz-btn').nth(quizPage.quiz.answer).click();
    assert.match(await page.textContent('.quiz-say'), /star/);
    assert.match(await page.textContent('#stars'), /⭐ 1 of/);
    await page.reload();
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('#stars'), /⭐ 1 of/, 'stars are kept');
  } finally {
    await context.close();
  }
});

test('every toy plays', async () => {
  const at = (toy) => `#${storyPages.find((p) => p.toy === toy).id}`;
  const { context, page, problems } = await open(390, 844, at('notebook'));
  const go = async (toy) => { await page.goto(`${base}book/${at(toy)}`); await page.waitForSelector('.toy'); };
  const said = () => page.textContent('.toy-say');
  try {
    await page.click('text=Rub one out');
    assert.match(await said(), /Write a line first/);
    await page.click('text=Write a line');
    await page.click('text=Rub one out');
    assert.match(await said(), /Nobody can rub out/);

    await go('mana');
    await page.click('text=Swap (−35)');
    await page.click('text=Swap (−35)');
    assert.match(await said(), /Not enough Mana/);
    await page.click('text=Wait an hour');
    assert.match(await page.textContent('.toy-big'), /50 of 100/);

    await go('allowance');
    for (const b of await page.locator('.toy-list button').all()) await b.click();
    assert.match(await said(), /Safe!/);

    await go('lookalike');
    await page.click('.toy-btn:has-text("K0IN")');
    assert.match(await said(), /copy/);
    await page.click('.toy-btn:text-is("KOIN")');
    assert.match(await said(), /real one/);

    await go('escrow');
    await page.click('text=Sam puts in');
    await page.click('text=Lee puts in');
    assert.match(await said(), /swap happened/);
    await page.click('text=Start again');
    await page.click('text=Sam puts in');
    await page.click('text=Time runs out');
    assert.match(await said(), /got back/);

    await go('fairsale');
    await page.click('text=Buy one');
    await page.click('text=Buy one');
    assert.match(await page.textContent('.toy-big'), /costs 3 KOIN \(2 sold\)/);
    await page.click('text=Sell one back');
    assert.match(await said(), /Sold back for 2 KOIN/);

    await go('multisig');
    await page.click('text=Sam agrees');
    assert.match(await said(), /One more needed/);
    await page.click('text=Lee agrees');
    assert.match(await said(), /2 of 3 agreed, so 50 KOIN was sent/);
    assert.equal(await page.isDisabled('text=Ana agrees'), true);

    await go('raffle');
    await page.click('text=Wait for the next block');
    const text = await said();
    const m = text.match(/= (\d+)\. \d+ ÷ 5 leaves (\d), so number \d wins: (\w+)/);
    assert.ok(m, text);
    assert.equal(Number(m[1]) % 5, Number(m[2]));
    assert.equal(['Ana', 'Lee', 'Mia', 'Jo', 'Kim'][Number(m[2])], m[3]);
    assert.equal(await page.locator('.toy-entries li.win').count(), 1);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('every Try it button goes to a live tool page; tools not live are listed as coming soon', async () => {
  const { context, page } = await open(1280, 900);
  try {
    const live = new Map(tools.filter((t) => t.status === 'live').map((t) => [t.id, t]));
    const seen = new Set();
    for (const p of storyPages) {
      await page.goto(`${base}book/#${p.id}`);
      await page.waitForFunction((id) => location.hash === `#${id}` && document.querySelector('.spread'), p.id);
      const hrefs = await page.$$eval('.try-box a.try', (as) => as.map((a) => a.getAttribute('href')));
      const expected = p.tools.filter((id) => live.has(id)).map((id) => `../${live.get(id).page}/`);
      assert.deepEqual(hrefs, expected, p.id);
      for (const h of hrefs) seen.add(h);
    }
    assert.equal(seen.size, live.size, 'every live tool has a Try it button somewhere');
    for (const href of seen) {
      const response = await page.goto(new URL(href, `${base}book/`).href);
      assert.equal(response.status(), 200, href);
    }
    await page.goto(`${base}book/#coming-soon`);
    await page.waitForSelector('.spread');
    for (const t of tools.filter((x) => x.status !== 'live')) assert.ok((await page.textContent('.words')).includes(t.name), t.id);
  } finally {
    await context.close();
  }
});

test('the hub has a way into the book', async () => {
  const { context, page } = await open(390, 844);
  try {
    await page.goto(base);
    await page.click('a.book-banner');
    await page.waitForSelector('.spread');
    assert.match(page.url(), /\/book\/$/);
  } finally {
    await context.close();
  }
});
