// Draws every game's icons from src/games.js in a real browser. Run by hand after changing a drawing: node tools/game-apps/scripts/icons.js
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { GAMES, icon } from '../src/games.js';

const SITE = new URL('../../../site/', import.meta.url);
const RES = new URL('../android/icons/', import.meta.url);
/** [where, size, how it is drawn]. Android cuts its two layers down to the middle two thirds. */
export const iconFiles = (g) => [
  [new URL(`${g.id}/play/icon-180.png`, SITE), 180, { zoom: 1.04 }],
  [new URL(`${g.id}/play/icon-192.png`, SITE), 192, { zoom: 1.04 }],
  [new URL(`${g.id}/play/icon-512.png`, SITE), 512, { zoom: 1.04 }],
  [new URL(`${g.id}/play/icon-maskable-512.png`, SITE), 512, { zoom: 1.12 }],
  [new URL(`${g.id}/front.png`, RES), 432, { zoom: 1.7, layer: 'art' }],
  [new URL(`${g.id}/back.png`, RES), 432, { zoom: 1.7, layer: 'ground' }],
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const font = readFileSync(new URL('assets/fonts/rubik.woff2', SITE)).toString('base64');
  const browser = await chromium.launch();
  try {
    for (const g of GAMES.filter((x) => existsSync(new URL(`${x.id}/play/index.html`, SITE)))) {
      for (const [file, size, how] of iconFiles(g)) {
        const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
        await page.setContent(`<style>@font-face{font-family:Rubik;font-weight:400 700;src:url(data:font/woff2;base64,${font})}*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${icon(g, how)}`);
        await page.evaluate(() => document.fonts.ready);
        mkdirSync(new URL('./', file), { recursive: true });
        writeFileSync(file, await page.screenshot({ omitBackground: true }));
        await page.close();
      }
    }
  } finally { await browser.close(); }
}
