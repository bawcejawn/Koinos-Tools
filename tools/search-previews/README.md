# Found in search, nice when shared

A sitemap, a clear title and description for every page, preview pictures when a link is shared, and RSS feeds for New on Koinos and This week, all made by the build.
Page: https://bawcejawn.github.io/Koinos-Tools/search-previews/

## How it works

- `src/search-previews.js`: the preview tags for a page (Open Graph title, description and picture),
  the sitemap, and the two RSS feeds. No network: everything comes from `site/tools.json` and the site's own lists.
- `npm run search-previews` writes the tags into every page, between two marked comments, right after `<title>`, and
  writes `site/sitemap.xml`. Commit the result. A page's own `<meta name="description">` is the description a shared
  link shows. `npm run search-previews -- --check` (and `npm test`) fail when a page is out of date: run it whenever
  `site/tools.json` gains a live page.
- `npm run search-previews -- feeds` writes `site/new-on-koinos/feed.xml` and `site/this-week/feed.xml` from the
  lists the Pages build has just made (git-ignored; the Pages build runs it every 30 minutes).
- `npm run search-previews:image` redraws `site/assets/share-card.png` (1200 x 630) with Playwright's Chromium.

## Tests

- `npm test`: the tags, sitemap, feeds and picture size (`test/search-previews.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:search-previews` (Playwright's Chromium): the page in a real browser, reading only the test's own site.
