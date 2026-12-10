# The picture book's own site

Carl, 2026-12-06: the picture book lives at **https://sams-koinos-book.github.io/**, its own site
(repository `sams-koinos-book/sams-koinos-book.github.io`). Then no other page can read the guest wallet
the book keeps in the browser. Every page on one site shares that storage.

- The book's source and all its tests stay here, in `site/book/`.
- `npm run book:export` writes the site's files to `tools/book-site/out/` (git-ignored). That is the book,
  the wallet bar, the styles, `tools.json` and the pinned koilib/kondor-js/long bundles. Links to tools
  go to https://bawcejawn.github.io/Koinos-Tools/ (`site/book/where.js`).
- Publishing is automatic: the book repo's workflow (`.github/workflows/publish.yml`) checks out this repo's
  `main`, runs `npm run book:export` and publishes `out/`, when Carl runs it by hand (Actions tab, Run workflow) and on every push there. No timer (2026-12-10: GitHub Actions only test and publish our own code).
- The book is an app: `site/book/app.webmanifest` and its icons (`npm run book:icons` redraws the PNGs from
  `icon.svg`), "Get the app" and "Share" (`site/book/app.js`). The export adds `sw.js`, which keeps a copy of
  every file so the book opens without internet; its cache name is a fingerprint of the files, so each new
  version replaces the old copy. Pages are fetched fresh first, so online readers always get the newest book.
  It only keeps this site's own files. `npm run test:book-app` checks all of it in a browser.
- App stores (Google Play, Apple App Store) are not used: they cost money and need Carl's own accounts. The
  home screen app needs neither.
- The Koinos Tools Pages build runs `npm run book:forward`, so the old address
  (bawcejawn.github.io/Koinos-Tools/book/) forwards to the new site.

Never add another page to the book's site: the guest wallet relies on being alone on its origin.
