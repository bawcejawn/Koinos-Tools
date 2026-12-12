# Token profile page

One page per token (logo, name, about, links), made by the token's owner and signed with the token's own address.
Page: https://koinos-tools.pages.dev/token-profile/

## How it works

- `src/token-profile.js`: the profile message, link and logo checks, signing through the wallet (`signer.signMessage`),
  checking (the signer must be the token's own address; uses `tools/wallet-proof`'s signer check), share links and the
  listed file. No network: nothing is read from the chain, nothing is sent.
- `src/cli.js` (`npm run token-profile -- add "<link>"`, `check`): lists a checked profile in `site/token-profile/profiles.json`.
- Owners ask for a listing with the GitLab issue template `.gitlab/issue_templates/token-profile.md`.

## Tests

- `npm test`: the rules (`test/token-profile.test.js`, keys made at run time) and the page's safety checks (`test/site.test.js`).
- `npm run test:token-profile` (Playwright's Chromium): the page with a stand-in Kondor: listed, tampered, made, shared, refused.
