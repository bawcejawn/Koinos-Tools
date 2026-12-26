# Sponsor spots

A "Featured project" spot on Home and on token pages, always labelled Sponsored. A project books weeks with a Pay me link; a check run by hand sees the payment on chain and shows the banner for the weeks paid. Paid up front, so every spot earns; no ad networks. Paying never changes a grade, warning or verified mark. Empty weeks show A Few Pools and Knode Games.
Page: https://koinos-tools.pages.dev/sponsor-spots/

## How it works

- `src/sponsor-spots.js`: booking ids, the booking form's answers, payments (with pay links' `paymentsInMany`), the queue,
  the spot shown at a time and the checks the pages run on the file. `PRICE_PER_WEEK_KOIN` is the only place
  the price is set (10 KOIN a week since 2026-12-26; null closes bookings). A booking keeps the price it was approved at.
- `src/cli.js` (`npm run sponsor-spots -- --issues <file> --out site/sponsor-spots/spots.json`): run by hand, READ ONLY; the new file comes in by pull request. It reads the issues labelled `sponsor-approved` (saved with `gh api`) and the tip address's history on the
  public nodes.
- `site/assets/sponsor-spot.js` fills every `[data-sponsor-spot]` box (Home and the token pages) from the file, as text,
  with `rel="sponsored noopener noreferrer"`. It never touches a grade, warning or verified mark.
- Labels on GitHub: `sponsor-request` (every new booking) and `sponsor-approved` (added by Carl after reading it).

## One booking, step by step

1. The project fills in the form. Carl reads it and adds `sponsor-approved`.
2. Save the approved issues and run the check. It copies the booking's words, weeks and price into the file's `waiting`
   list and prints them: read them again in the pull request, since an issue can be edited after the label was added.
   ```sh
   gh api --paginate --slurp "repos/bawcejawn/Koinos-Tools/issues?labels=sponsor-approved&state=all&per_page=100" > approved.json
   npm run sponsor-spots -- --issues approved.json --out site/sponsor-spots/spots.json
   ```
3. Once published, the booking page shows its Pay me link. The project pays.
4. Run the same two commands again. A booking paid in full joins the queue from the first Monday at least two days later, for its full weeks, and
   its number goes in `done`, so it is never taken twice. Then its issue can be closed.

To stop a booking, take the `sponsor-approved` label away: it is never queued, and the run says if money was already sent.
Closing the issue alone does not stop a booking that has been paid. Every "Look at" line needs a person before merging.
Money sent back is not seen: after a refund, remove that entry from `waiting` in the pull request and leave the label off.
Payments that arrive after a booking joined the queue are not watched either.

An independent review (2026-12-10) asked for three things before a price was set, all done with tests: a spot never starts
in the past and never moves once queued; a booking already queued never shows as waiting again, however old its payment;
and text edited after approval is never shown.
A second one (2026-12-26) found that a part payment was taken off twice, that a paid booking could vanish when its issue
was closed, and that a payment whose time did not load looked like not paid. All fixed with tests.

## Tests

- `npm test`: the rules (`test/sponsor-spots.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:sponsor-spots` (Playwright's Chromium): the page in a real browser, with no node read: a paid week, our own projects, Home, a damaged file.
