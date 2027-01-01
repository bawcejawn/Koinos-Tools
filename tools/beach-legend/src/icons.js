// Draws Operation Beach Legend's PNG icons from site/apps/beach-legend/icon.svg (Playwright's Chromium).
// Run by hand after changing the icon: node tools/beach-legend/src/icons.js
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const APP = new URL('../../../site/apps/beach-legend/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', APP)).toString('base64');
const browser = await chromium.launch();
try {
  for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<body style="margin:0"><img src="data:image/svg+xml;base64,${svg}" width="${size}" height="${size}" style="display:block"></body>`);
    writeFileSync(new URL(file, APP), await page.screenshot());
    await page.close();
  }
} finally {
  await browser.close();
}
