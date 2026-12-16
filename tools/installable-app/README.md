# Install the hub as an app

Koinos Tools on a phone's home screen, opening like an app, with pages you opened still working offline.
Page: https://koinos-tools.pages.dev/installable-app/

## How it works

- `site/app.webmanifest`: name, colors, start and scope at the site root, icons (`site/assets/app-icon-*.png`,
  `apple-touch-icon.png`, drawn from `favicon.svg` by `node tools/installable-app/scripts/icons.js`).
- `site/assets/install.js` (loaded by `shell.js` on every hub page, never on the book's pages): adds the manifest and
  iPhone icon links, registers `site/sw.js`, keeps the browser's install prompt for the page. Off in browser tests
  (`navigator.webdriver`) unless a test sets `globalThis.__koinosToolsSwTest`, so other tests' fake answers still work.
- `site/sw.js`: network first for this site's own GET requests; the copy is used only when the device is offline (never on
  a passing error), from its own cache only (the origin is shared), and pages then show a "saved copy" line. Data files
  (`.json`) are never kept; pages are kept by path without their ?query (link contents stay out); at most 300 files.
  `offline.html` when a page was never saved. Never touches other sites (nodes, wallets), `sign-preview/` or `book/`.
- Every hub page's CSP has `manifest-src 'self'; worker-src 'self'` (the kit's templates too). Frozen
  `sign-preview/v1/` files are unchanged.
- "📲 Get the app" in the top bar of every hub page (`appButton()` in `install.js`, placed by `shell.js`): one tap opens
  the browser's install box where there is one (Chrome, Edge, Samsung Internet on Android install a real app in the app
  list), else shows the 3 taps (iPhone Safari: Share, Add to Home Screen). Hidden when the site is opened as the app;
  only the 📲 on small phones.
- The page (`site/installable-app/`): Install (browser prompt, or the 3 taps for Safari/Firefox), saved-copy count,
  Clear the saved copy, the link to share.

## Tests

- `npm test` (`test/site.test.js`): manifest and icon sizes, the offline copy's rules (run in a pretend worker), every
  page's CSP, install.js and the page's safety rules.
- `npm run test:installable-app` (Playwright's Chromium): manifest linked and served; offline, a visited page opens and
  an unvisited one shows "No internet"; the "saved copy" line; no data files or link contents kept; a file changed on the
  server arrives at once while online; preview add-on never saved; off in tests that did not ask; the page's steps,
  count and Clear.
