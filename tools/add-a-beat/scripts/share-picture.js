// Draws site/add-a-beat/share.png (1200 x 630), the picture a sent link shows, from the real game with a full song.
// Run it after changing how the game looks:  node tools/add-a-beat/scripts/share-picture.js  (needs Playwright's Chromium)
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { dareHash } from '../../../site/assets/dare.js';
import { INSTRUMENTS, addTap, emptyLayer, newSong, withLayer, writeSong } from '../src/song.js';

const path = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const GAPS = [[0, 4, 8, 12, 16, 20, 24, 28], [0, 6, 8, 14, 16, 22, 24], [0, 10, 16, 26], [2, 5, 8, 12, 18, 21, 28], [4, 12, 20, 23, 28], [0, 12, 24]];
const song = INSTRUMENTS.slice(0, 6).reduce((s, _, i) => withLayer(s, GAPS[i].reduce((l, step, n) => addTap(l, step, n % 4), emptyLayer(i))), newSong(1, 40));
buildSite();
const server = createSiteServer(path('site/'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 640, height: 630 } });
await page.goto(`http://127.0.0.1:${server.address().port}/add-a-beat/play/#${dareHash(writeSong(song))}`);
await page.evaluate(() => { document.querySelector('main').remove(); for (const id of ['dare-mute', 'dare-score']) document.getElementById(id).hidden = true; });
await page.setViewportSize({ width: 640, height: 1260 }); // a tall page puts the record in the top half
await page.waitForTimeout(400);
const record = (await page.screenshot({ clip: { x: 0, y: 0, width: 640, height: 630 } })).toString('base64');
const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await card.setContent(`<style>body{margin:0;height:630px;overflow:hidden;background:#2b2470;color:#fff;font:700 104px/1 Rubik,Arial Black,Arial,sans-serif}
div{padding:130px 0 0 64px;width:520px}p{font-size:46px;line-height:1.2;margin:28px 0 0;color:#ffc42e}img{position:absolute;right:0;top:0}</style>
<div>Add a Beat<p>Tap your part.<br>Pass the song on.</p></div><img src="data:image/png;base64,${record}">`);
await card.waitForTimeout(300);
await card.screenshot({ path: path('site/add-a-beat/share.png') });
await browser.close();
server.close();
