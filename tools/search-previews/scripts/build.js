#!/usr/bin/env node
// npm run search-previews            puts the preview tags in every page and writes site/sitemap.xml (commit the result)
// npm run search-previews -- --check fails when a page or the sitemap is out of date (npm test runs this check)
// npm run search-previews -- feeds   writes the RSS feeds from the published lists and makes the pages load faster (the last step of every publish; no network)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { applyMeta, pagesOf, sitemap, newOnKoinosFeed, thisWeekFeed } from '../src/search-previews.js';
import { speedUpSite } from '../../../scripts/page-speed.js';
import { writeLists } from '../../game-apps/src/files.js';
import { summarizeWeek } from '../../this-week/src/this-week.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const pageFile = (path) => join(SITE, path, 'index.html');

/** Every file the build would write, with what it would hold: [[file, text]]. */
export function planned(site = SITE) {
  const registry = JSON.parse(readFileSync(join(site, 'tools.json'), 'utf8'));
  const pages = pagesOf(registry);
  const out = [];
  for (const page of pages) {
    const file = join(site, page.path, 'index.html');
    if (!existsSync(file)) throw new Error(`no page at site/${page.path}/index.html`);
    out.push([file, applyMeta(readFileSync(file, 'utf8'), page)]);
  }
  out.push([join(site, 'sitemap.xml'), sitemap(pages)]);
  return out;
}

function feeds() {
  const made = [];
  const newList = join(SITE, 'new-on-koinos/new.json');
  if (existsSync(newList)) {
    writeFileSync(join(SITE, 'new-on-koinos/feed.xml'), newOnKoinosFeed(JSON.parse(readFileSync(newList, 'utf8'))));
    made.push('new-on-koinos/feed.xml');
  }
  const week = join(SITE, 'this-week/data/week.json');
  if (existsSync(week)) {
    writeFileSync(join(SITE, 'this-week/feed.xml'), thisWeekFeed(summarizeWeek(JSON.parse(readFileSync(week, 'utf8')), Date.now())));
    made.push('this-week/feed.xml');
  }
  // The last step of every publish, here and on Carl's PC runner (whose own list of steps ends with this one), so
  // the pages are made faster here: scripts/page-speed.js.
  console.log(`Faster loading: ${speedUpSite(SITE)} pages.`);
  // Last of all: the pages are now as they will be published, so installed games can check them (docs/game-apps.md).
  console.log(`Games as phone apps: ${writeLists(pathToFileURL(SITE)).length} lists.`);
  console.log(made.length ? `Wrote ${made.join(', ')}` : 'No lists to make feeds from.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args[0] === 'feeds') feeds();
  else {
    const stale = [];
    for (const [file, text] of planned()) {
      const now = existsSync(file) ? readFileSync(file, 'utf8') : null;
      if (now === text) continue;
      if (args.includes('--check')) stale.push(file.slice(SITE.length));
      else writeFileSync(file, text);
    }
    if (stale.length) {
      console.error(`Out of date: ${stale.join(', ')}\nRun: npm run search-previews`);
      process.exit(1);
    }
    console.log(args.includes('--check') ? 'Previews and sitemap are up to date.' : 'Previews and sitemap written.');
  }
}
export { pageFile };
