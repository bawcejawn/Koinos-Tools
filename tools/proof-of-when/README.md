# Proof of when

Prove you had a file by a date, without sharing it. Only the file's fingerprint goes on Koinos; the file never leaves
your computer. You get a link anyone can open to check.
Page: https://koinos-tools.pages.dev/proof-of-when/

## How it works

- `src/proof-of-when.js`: fingerprints (SHA-256, Web Crypto), the memo `proof-of-when:v1:sha256:<fingerprint>`, proof links,
  what counts as a stamp (`stampIn`: one KOIN transfer of 0.00000001 KOIN to the stamp address with that memo, paid by its
  sender) and `checkProof` (reads only: transaction_store, block_store, chain.get_head_info).
- `src/stamp.js`: sends a stamp, signed in the person's own wallet. Built and checked with Pay me links' transfer code
  (`buildPayOperation`, `verifyPayTransaction`), Mana sized by a dry run, never a key here.
- The stamp address is the Koinos Tools tip address (`site/tools.json` `donate.koinos`; a test keeps them the same).
- It never reads or sends the file, never stores anything, and never signs anything but the stamp.

## Tests

- `npm test`: the rules (`test/proof-of-when.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:proof-of-when` (Docker + Playwright's Chromium): real stamps on a local chain (sent, read back, every refusal),
  then the page in a real browser: stamp a file with a stand-in wallet, open the proof link, drop the same and another file.
