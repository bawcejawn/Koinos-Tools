// Draws the hub app's PNG icons from site/assets/favicon.svg in a real browser (Playwright's Chromium).
// Run by hand after changing the icon: node tools/installable-app/scripts/icons.js. The PNGs are kept in the
// repo; tools/installable-app/test checks their sizes.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ASSETS = fileURLToPath(new URL('../../../site/assets/', import.meta.url));
// [file, size, padding, solid]: a maskable icon keeps its drawing inside the middle 80%, on the same purple;
// iPhones fill see-through corners with black, so theirs is solid purple too.
export const ICONS = [
  ['app-icon-192.png', 192, 0, false],
  ['app-icon-512.png', 512, 0, false],
  ['app-icon-maskable-512.png', 512, 0.12, true],
  ['apple-touch-icon.png', 180, 0.06, true],
];

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const svg = readFileSync(`${ASSETS}favicon.svg`, 'utf8');
  const browser = await chromium.launch();
  try {
    for (const [file, size, pad, solid] of ICONS) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const inner = Math.round(size * (1 - 2 * pad));
      await page.setContent(`<body style="margin:0;background:${solid ? '#5b3fd9' : 'transparent'};display:grid;place-items:center;height:${size}px">
        <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${inner}" height="${inner}"></body>`);
      writeFileSync(`${ASSETS}${file}`, await page.screenshot({ omitBackground: !solid }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
