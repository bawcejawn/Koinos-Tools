// Draws site/merge-rush/share.png (1200 x 630), the picture a sent link shows, from the real game mid-game.
// Run it after changing how the game looks:  node tools/merge-rush/scripts/share-picture.js  (needs Playwright's Chromium)
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { dareHash } from '../../../site/assets/dare.js';
import { createSiteServer } from '../../../scripts/serve.js';

const path = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
buildSite();
const server = createSiteServer(path('site/'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 690 }, deviceScaleFactor: 2 });
// A board with the yellow table, like the picture around it. Six times as fast, with a drop now and then, stopped before the last ten seconds.
await page.addInitScript(() => { const real = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => real((ms) => f(ms * 6)); });
await page.goto(`http://127.0.0.1:${server.address().port}/merge-rush/play/#${dareHash('gem00', 9200)}`);
await page.waitForTimeout(400);
for (let i = 0; i < 52; i += 1) { await page.mouse.click(40 + ((i * 97) % 340), 400); await page.waitForTimeout(100); }
const game = (await page.locator('#board').screenshot()).toString('base64');
const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
await card.goto(`http://127.0.0.1:${server.address().port}/merge-rush/play/`); // for the site's own font
await card.setContent(`<style>@font-face{font-family:Rubik;src:url(/assets/fonts/rubik.woff2);font-weight:400 700}body{margin:0;height:630px;overflow:hidden;background:#ffc21f;color:#2a1533;font:700 118px/.95 Rubik,Arial,sans-serif;letter-spacing:-.03em}
div{padding:130px 0 0 64px;width:620px}p{font-size:46px;line-height:1.2;letter-spacing:0;margin:32px 0 0;color:#a5160f}img{position:absolute;right:24px;top:-76px;width:480px}</style>
<div>Merge Rush<p>60 seconds.<br>Join the gems.<br>Beat my score.</p></div><img src="data:image/png;base64,${game}">`);
await card.waitForTimeout(400);
await card.screenshot({ path: path('site/merge-rush/share.png') });
await browser.close();
server.close();
