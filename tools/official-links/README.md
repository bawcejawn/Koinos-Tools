# Official links

One checked list of each Koinos project's real website, socials and contracts, as an open file other tools use. Fake sites are the top way people lose coins.
Page: https://koinos-tools.pages.dev/official-links/

## How it works

- `data/projects.json`: the hand-checked projects and their https sites (with where each was checked).
- `src/cli.js` (`npm run official-links`): builds `site/official-links/links.json` (`koinos-official-links/1`) from that
  file, the known contracts list, the upgrade watch list and the verified token list. Commit the result.
- `src/official-links.js`: `buildDirectory`, `validateDirectory`, `checkLink(url, list)` (`official`, `danger`,
  `warning` or `unknown`, with plain text), `projectOfContract(address, list)`.
- No network, no node, no dependencies. The page never opens a pasted link.

To add a project: add it to `data/projects.json` only after checking the site on the project's own channels, run
`npm run official-links`, and commit both files.

## Tests

- `npm test`: the rules (`test/official-links.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:official-links` (Playwright's Chromium): the page in a real browser, reading only its own file.

A project may carry a `warning` (up to 300 characters, starting with what to do): its site is real but not safe to use now,
for example a bridge that was hacked and paused. Such a site is never shown as a plain "real site".
