// Draws the book app's PNG icons from site/book/icon.svg in a real browser (Playwright's Chromium).
// Run by hand after changing the icon: node tools/book-site/src/icons.js. The PNGs are kept in the repo
// because the book's site is built without a browser. tools/book-site/test/export.test.js checks their sizes.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BOOK = fileURLToPath(new URL('../../../site/book/', import.meta.url));
// [file, size, padding]: a maskable icon keeps its drawing inside the middle 80%, on the same purple.
const ICONS = [
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['icon-maskable-512.png', 512, 0.12],
  ['apple-touch-icon.png', 180, 0],
];

const svg = readFileSync(`${BOOK}icon.svg`, 'utf8');
const browser = await chromium.launch();
try {
  for (const [file, size, pad] of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const inner = Math.round(size * (1 - 2 * pad));
    await page.setContent(`<body style="margin:0;background:#5b3cc4;display:grid;place-items:center;height:${size}px">
      <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${inner}" height="${inner}"></body>`);
    writeFileSync(`${BOOK}${file}`, await page.screenshot({ omitBackground: false }));
    await page.close();
  }
} finally {
  await browser.close();
}
