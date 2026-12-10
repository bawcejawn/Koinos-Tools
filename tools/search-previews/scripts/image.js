#!/usr/bin/env node
// npm run search-previews:image   redraws site/assets/share-card.png (1200 x 630), the picture a shared link shows.
// Needs Playwright's Chromium. Commit the result; the test checks its size.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../../', import.meta.url);
const icon = readFileSync(new URL('site/assets/favicon.svg', ROOT), 'utf8');
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body { margin: 0; width: 1200px; height: 630px; background: #5b3cc4; font-family: system-ui, "Segoe UI", Arial, sans-serif; color: #fff; }
  .card { position: absolute; inset: 40px; background: #fff; color: #1c1c22; border-radius: 36px; padding: 70px 80px; box-sizing: border-box; }
  .icon { width: 150px; height: 150px; float: right; }
  h1 { font-size: 96px; margin: 10px 0 24px; letter-spacing: -2px; }
  p { font-size: 44px; margin: 0 0 18px; color: #3c3c48; max-width: 820px; line-height: 1.25; }
  .facts { position: absolute; left: 80px; right: 60px; bottom: 60px; font-size: 26px; color: #5b3cc4; white-space: nowrap; font-weight: 600; }
</style></head><body><div class="card"><div class="icon">${icon}</div>
  <h1>Koinos Tools</h1><p>Free tools for everyone on Koinos. Nothing to install, no sign-up.</p>
  <div class="facts">🔒 Never asks for your keys  ·  ✍️ You sign in your own wallet  ·  📖 Open source</div>
</div></body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.screenshot({ path: fileURLToPath(new URL('site/assets/share-card.png', ROOT)) });
  console.log('Wrote site/assets/share-card.png');
} finally {
  await browser.close();
}
