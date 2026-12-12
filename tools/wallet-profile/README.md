# Wallet profile

Type or search any address to see its profile: KOIN, VHP, Mana and tokens, liquidity in A Few Pools and KoinDX pools, its @names, the Koinos Tools contracts it runs (with a link to manage each) and whether it makes blocks. Your own wallet gets buttons to act; everyone else's is read only.
Page: https://koinos-tools.pages.dev/wallet-profile/

## How it works

- `src/wallet-profile.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- It reads KOIN, VHP and Mana, the wallet's newest 200 history entries (contracts used, blocks signed) and, for each
  contract whose code is a Koinos Tools template (Mana Station, poll, game kit, egg basket, shared wallet), that
  contract's owner. Fingerprints live in `TEMPLATES`; a test checks them against each tool's own build.
- The page adds other tokens (portfolio), pool shares (liquidity-positions) and @names (names), and the producer list.
- Read only: it never signs or sends. "Your wallet" is the public address the connected wallet shared; the owner's
  buttons open the tool page where the person signs in their own wallet.
- The site search box opens this page for an address, and offers "My profile" when a wallet is connected.

## Tests

- `npm test`: the rules (`test/wallet-profile.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:wallet-profile` (Playwright's Chromium): the page in a real browser, with a pretend node.
