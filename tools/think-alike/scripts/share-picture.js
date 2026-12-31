// Draws site/think-alike/share.png (1200 x 630), the picture a sent link shows, in the game's own look.
// Run it after changing how the game looks:  node tools/think-alike/scripts/share-picture.js  (needs Playwright's Chromium)
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const path = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
buildSite();
const server = createSiteServer(path('site/'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' });
await page.goto(`http://127.0.0.1:${server.address().port}/think-alike/play/`);
await page.evaluate(() => {
  const put = (id, pic, name) => {
    document.querySelector(`#${id} .pic`).textContent = pic;
    document.querySelector(`#${id} .name`).textContent = name;
  };
  put('a', '🐶', 'Dog');
  put('b', '🐱', 'Cat');
  document.getElementById('how').textContent = 'Do we pick the same?';
  document.getElementById('dots').hidden = true;
  document.getElementById('dare-mute').hidden = true;
});
await page.waitForTimeout(300);
await page.screenshot({ path: path('site/think-alike/share.png') });
await browser.close();
server.close();
