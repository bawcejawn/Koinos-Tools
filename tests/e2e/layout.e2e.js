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
