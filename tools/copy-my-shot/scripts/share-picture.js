// Draws site/copy-my-shot/share.png (1200 x 630), the picture a sent link shows, from the real game with a shot in the air.
// Run it after changing how the game looks:  node tools/copy-my-shot/scripts/share-picture.js  (needs Playwright's Chromium)
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { dareHash } from '../../../site/assets/dare.js';
import { shotFields } from '../src/copy-my-shot.js';

const path = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
buildSite();
const server = createSiteServer(path('site/'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 600, height: 1080 }, deviceScaleFactor: 2 });
// The friend's replay on Pinball, just before it drops: off the right wall, the roof and the left wall.
await page.goto(`http://127.0.0.1:${server.address().port}/copy-my-shot/play/#${dareHash(...shotFields({ court: 11, pull: [-48, 84] }))}`);
await page.waitForFunction(() => document.querySelectorAll('#path .yes').length === 3);
await page.waitForTimeout(60);
const game = (await page.locator('#c').screenshot()).toString('base64');
const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await card.setContent(`<style>body{margin:0;height:630px;overflow:hidden;background:#b8324a;color:#fff;font:700 96px/1 Rubik,Arial Black,Arial,sans-serif}
div{padding:120px 0 0 60px;width:600px}p{font-size:46px;line-height:1.2;margin:28px 0 0;color:#ffd23f}img{position:absolute;right:-6px;top:-105px;width:606px;clip-path:inset(0 0 0 14px)}</style>
<div>Can you copy my shot?<p>Same bounces.<br>Five balls.</p></div><img src="data:image/png;base64,${game}">`);
await card.waitForTimeout(300);
await card.screenshot({ path: path('site/copy-my-shot/share.png') });
await browser.close();
server.close();

