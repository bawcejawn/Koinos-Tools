# The picture book's own site

Carl, 2026-12-06: the picture book lives at **https://sams-koinos-book.github.io/**, its own site
(repository `sams-koinos-book/sams-koinos-book.github.io`). Then no other page can read the guest wallet
the book keeps in the browser. Every page on one site shares that storage.

- The book's source and all its tests stay here, in `site/book/`.
- `npm run book:export` writes the site's files to `tools/book-site/out/` (git-ignored). That is the book,
  the wallet bar, the styles, `tools.json` and the pinned koilib/kondor-js/long bundles. Links to tools
  go to https://bawcejawn.github.io/Koinos-Tools/ (`site/book/where.js`).
- To publish a book change: merge it here, run `npm run book:export`, copy `out/` over the book repo's
  files on a `claude/*` branch, and open a pull request there. GitHub publishes its `main` branch.
- The Koinos Tools Pages build runs `npm run book:forward`, so the old address
  (bawcejawn.github.io/Koinos-Tools/book/) forwards to the new site.

Never add another page to the book's site: the guest wallet relies on being alone on its origin.
