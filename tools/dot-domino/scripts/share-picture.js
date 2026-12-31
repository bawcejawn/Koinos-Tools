// Draws site/dot-domino/share.png (1200 x 630), the picture a sent link shows, from the real game mid-chain.
// Run it after changing how the game looks:  node tools/dot-domino/scripts/share-picture.js  (needs Playwright's Chromium)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const path = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
buildSite();
const server = createSiteServer(path('site/'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 600, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(`http://127.0.0.1:${server.address().port}/dot-domino/play/`);
await page.waitForTimeout(700);
await page.mouse.click(300, 500);
await page.waitForTimeout(1500);
const game = (await page.locator('#board').screenshot()).toString('base64');
const font = readFileSync(path('site/assets/fonts/rubik.woff2')).toString('base64');
const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await card.setContent(`<style>@font-face{font-family:Rubik;src:url(data:font/woff2;base64,${font});font-weight:400 700}body{margin:0;height:630px;overflow:hidden;background:#4a1750;color:#fff;font:700 84px/1 Rubik,sans-serif;display:flex}
div{padding:140px 0 0 56px;width:560px}p{font-size:46px;line-height:1.2;margin:28px 0 0;color:#ffc928}img{position:absolute;right:0;top:-190px;width:600px}</style>
<div>Dot Domino<p>One tap.<br>How many<br>can you pop?</p></div><img src="data:image/png;base64,${game}">`);
await card.waitForTimeout(300);
await card.screenshot({ path: path('site/dot-domino/share.png') });
await browser.close();
server.close();
