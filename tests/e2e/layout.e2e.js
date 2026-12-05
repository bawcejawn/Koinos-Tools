// Every page of the website in a real browser (Chromium), at desktop and phone width:
//  - the page never scrolls sideways (wide tables scroll inside themselves instead);
//  - the browser reports no Content-Security-Policy block and no script error;
//  - each tool page shows What it is / Why it matters / How to use it first.
// Nothing leaves this computer: every request to another site is answered "offline" (pages must
// cope with a node that does not answer). Run: npm run test:layout (needs Playwright's Chromium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createSiteServer } from '../../scripts/serve.js';
import { buildSite } from '../../scripts/build-site.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SITE = join(ROOT, 'site');
const toolPages = new Set(JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools.map((t) => t.page).filter(Boolean));
const pages = ['', ...readdirSync(SITE, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !['lib', 'assets'].includes(d.name) && existsSync(join(SITE, d.name, 'index.html')))
  .map((d) => `${d.name}/`)];

const SIZES = [['desktop', 1280, 900], ['phone', 390, 844]];
let server;
let base;
let browser;

before(async () => {
  buildSite();
  server = createSiteServer(SITE);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

for (const [size, width, height] of SIZES) {
  for (const path of pages) {
    test(`${path || 'hub'} at ${size} width: no sideways scroll, no blocked or broken script`, async () => {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort('internetdisconnected')));
      const page = await context.newPage();
      const problems = [];
      page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
      page.on('pageerror', (e) => problems.push(String(e)));
      try {
        await page.goto(base + path, { waitUntil: 'load' });
        await page.waitForTimeout(800);
        const { overflow, headings } = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          headings: [...document.querySelectorAll('main h2')].slice(0, 3).map((h) => h.textContent.trim()),
        }));
        assert.deepEqual(problems, []);
        assert.ok(overflow <= 1, `the page scrolls sideways by ${overflow}px`);
        if (toolPages.has(path.replace(/\/$/, ''))) assert.deepEqual(headings, ['What it is', 'Why it matters', 'How to use it']);
      } finally {
        await context.close();
      }
    });
  }
}

test('Copy buttons copy: the ones in the page and the ones a script makes', async () => {
  const context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.slice(0, -1) });
  const page = await context.newPage();
  try {
    await page.goto(`${base}koilib-fixes/`);
    const first = page.locator('button.copy[data-copy]').first();
    const id = await first.getAttribute('data-copy');
    await first.click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator(`#${id}`).textContent());
    assert.equal(await first.textContent(), 'Copied ✓');
    // A button made by copyButton(): the text is kept as text, never as HTML.
    await page.evaluate(async () => {
      const { copyButton } = await import('../assets/copy.js');
      const b = copyButton('<img src=x>1AbC', 'Copy address');
      b.id = 'made';
      document.body.append(b);
    });
    await page.click('#made');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '<img src=x>1AbC');
    assert.equal(await page.locator('img').count(), 0);
  } finally {
    await context.close();
  }
});

test('hub: every tool once, search hides what does not match, jump links go to their group', async () => {
  const tools = JSON.parse(readFileSync(join(SITE, 'tools.json'), 'utf8')).tools;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await page.goto(base);
    await page.waitForSelector('#hub-search');
    const ids = await page.$$eval('.tool-card', (cards) => cards.map((c) => c.dataset.id));
    assert.equal(ids.length, tools.length);
    assert.equal(new Set(ids).size, tools.length);
    await page.fill('#hub-search', 'mana');
    const shown = await page.$$eval('.tool-card:not([hidden])', (cards) => cards.map((c) => c.dataset.id));
    assert.ok(shown.includes('mana-calculator'));
    assert.ok(shown.length < tools.length);
    assert.ok(await page.locator('.tool-card[data-id="allowances"]').isHidden());
    assert.match(await page.textContent('#hub-count'), new RegExp(`Showing ${shown.length} of ${tools.length}`));
    await page.fill('#hub-search', 'qqqq-nothing');
    assert.match(await page.textContent('#hub-count'), /No tools match/);
    assert.equal(await page.locator('.group:visible').count(), 0);
    assert.equal(await page.locator('.jump a:visible').count(), 0);
    await page.fill('#hub-search', '');
    assert.equal(await page.locator('.tool-card:visible').count(), tools.length);
    // a search can come in the link
    await page.goto(`${base}?q=price`);
    await page.waitForSelector('#hub-search');
    assert.equal(await page.inputValue('#hub-search'), 'price');
    assert.ok((await page.locator('.tool-card:visible').count()) < tools.length);
    // a jump link scrolls to its group, below the sticky search bar
    await page.goto(base);
    await page.waitForSelector('.jump a');
    const last = page.locator('.jump a').last();
    const group = (await last.getAttribute('href')).slice(1);
    await last.click();
    await page.waitForTimeout(300);
    const top = await page.$eval(`#${group}`, (el) => el.getBoundingClientRect().top);
    const bar = await page.$eval('.hub-bar', (el) => el.getBoundingClientRect().bottom);
    assert.ok(top >= bar - 2 || (await page.evaluate(() => window.innerHeight + window.scrollY >= document.body.scrollHeight - 2)), `group top ${top} hidden under the bar ending at ${bar}`);
  } finally {
    await context.close();
  }
});
