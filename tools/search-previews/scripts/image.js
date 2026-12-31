#!/usr/bin/env node
// npm run search-previews:image   redraws site/assets/share-card.png (1200 x 630), the picture a shared link shows.
// Needs Playwright's Chromium. Commit the result; the test checks its size.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../../', import.meta.url);
const font = readFileSync(new URL('site/assets/fonts/rubik.woff2', ROOT)).toString('base64');
const { GROUPS } = await import(new URL('site/assets/topics.js', ROOT).href);
const { SIGNS } = await import(new URL('site/assets/signs.js', ROOT).href);
const look = readFileSync(new URL('site/assets/look.css', ROOT), 'utf8');
const colour = (id, name) => look.match(new RegExp(`\\[data-cat="${id}"\\] \\{[^}]*--${name}: (#[0-9a-f]{6})`))[1];
// The name, then the twelve categories in their own colours: what the site looks like.
const tiles = GROUPS.map(({ id }) => {
  const [lines, fill] = SIGNS[id];
  return `<svg viewBox="0 0 24 24" style="background: linear-gradient(104deg, ${colour(id, 'cat')} 64%, ${colour(id, 'cat-d')} 64.1%); color: ${colour(id, 'cat-on')}"><path fill="${colour(id, 'cat-sun')}" d="${fill}"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="${lines}"/></svg>`;
}).join('');
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: Rubik; src: url(data:font/woff2;base64,${font}); font-weight: 400 700; }
  body { margin: 0; width: 1200px; height: 630px; box-sizing: border-box; padding: 64px 70px; background: linear-gradient(104deg, #5b3cc4 64%, #472ca6 64.1%); font-family: Rubik; color: #fff; }
  h1 { font-size: 104px; line-height: 1; margin: 0 0 22px; letter-spacing: -.012em; }
  p { font-size: 38px; margin: 0; line-height: 1.3; max-width: 900px; }
  div { display: grid; grid-template-columns: repeat(6, 1fr); gap: 14px; margin-top: 44px; }
  svg { width: 100%; height: 118px; box-sizing: border-box; padding: 24px; border-radius: 18px; }
</style></head><body><h1>Koinos Tools</h1><p>Free tools for everyone on Koinos. Nothing to install, no sign-up.</p><div>${tiles}</div></body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: fileURLToPath(new URL('site/assets/share-card.png', ROOT)) });
  console.log('Wrote site/assets/share-card.png');
} finally {
  await browser.close();
}
