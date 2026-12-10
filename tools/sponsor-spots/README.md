# Sponsor spots

A "Featured project" spot on Home and on token pages, always labelled Sponsored. A project books weeks with a Pay me link; a check run by hand sees the payment on chain and shows the banner for the weeks paid. Paid up front, so every spot earns; no ad networks. Paying never changes a grade, warning or verified mark. Empty weeks show A Few Pools and Knode Games.
Page: https://bawcejawn.github.io/Koinos-Tools/sponsor-spots/

## How it works

- `src/sponsor-spots.js`: booking ids, the booking form's answers, payments (with pay links' `paymentsInMany`), the queue,
  the spot shown at a time and the checks the pages run on the file. `PRICE_PER_WEEK_KOIN` is null until Carl sets it:
  bookings stay closed and no history is read.
- `src/cli.js` (`npm run sponsor-spots -- --issues <file> --out site/sponsor-spots/spots.json`): run by hand (GitHub Actions only test and publish our own code), READ ONLY; the new file comes in by pull request. It reads the issues labelled `sponsor-approved` (saved with `gh api`) and the tip address's history on the
  public nodes.
- `site/assets/sponsor-spot.js` fills every `[data-sponsor-spot]` box (Home and the token pages) from the file, as text,
  with `rel="sponsored noopener noreferrer"`. It never touches a grade, warning or verified mark.
- Setting up (Carl): create the labels `sponsor-request` and `sponsor-approved`, then set the price in
  `src/sponsor-spots.js`.

## Tests

- `npm test`: the rules (`test/sponsor-spots.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:sponsor-spots` (Playwright's Chromium): the page in a real browser, with no node read: a paid week, our own projects, Home, a damaged file.
