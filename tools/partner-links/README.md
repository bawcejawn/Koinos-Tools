# Partner links

Trusted outside services we recommend, each clearly marked with how it is tied to Koinos Tools.
Page: https://bawcejawn.github.io/Koinos-Tools/partner-links/

## How it works

- `src/partner-links.js`: the list (`SERVICES`), the three labels (`TIES`: made by us, partner link, recommended and
  paying nothing) and `PARTNER_CODES`. No network.
- A service with `tie: 'partner'` shows as a partner link only once its code is in `PARTNER_CODES`; until then it is a
  plain link labelled "Recommended, pays us nothing". Codes are public parts of a link, never secrets.
- Adding a code (Carl, after joining a partner program, e.g. https://koinly.io/affiliate/): set it in
  `PARTNER_CODES`, run `npm test`, open a pull request.

## Tests

- `npm test`: the list's rules (`test/partner-links.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:partner-links` (Playwright's Chromium): the page in a real browser, reading only its own site.
