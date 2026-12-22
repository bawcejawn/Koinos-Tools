# DAO wallet

A community's own wallet with no key: holders lock tokens to vote on one payment at a time, and after a passed vote and a waiting time anyone can press Pay. Caps per payment and per 30 days, sealed for good.
Page: https://koinos-tools.pages.dev/dao-wallet/ (mainnet off until its audits pass: `MAINNET_READY` in `src/dao-wallet.js`)

## How it works

- `contract/`: the AssemblyScript contract (`koinos-tools-dao-wallet/1`). `messages.js` lists its messages and methods;
  `node scripts/contract-codegen.js tools/dao-wallet/contract` writes the generated files. `npm run build:dao-wallet-contract`
  builds it; `contract/wasm.sha256` is the fingerprint the page accepts.
- `src/dao-wallet.js`: reads a DAO wallet (code fingerprint, the three switches, the set-up proof), its rules, proposals,
  ballots, treasury and 30-day payments; the same math as the contract (stages, caps); the forms; the checks before the
  wallet opens; and set-up, propose, vote, withdraw and pay through the escrow's checked send pipeline. It reads only
  Koinos nodes, decodes with the ABI built into this repo, and never sees a key.
- Research and design notes: `docs/research/dao-wallet.md`.

## Tests

- `npm test`: the rules (`test/dao-wallet.test.js`), the contract's generated files and the rules its code must keep
  (`test/contract.test.js`), and the page's safety checks (`test/site.test.js`).
- `npm run test:dao-wallet` (Docker and Playwright's Chromium): the contract and this code on a local test chain (set-up,
  bond, votes, the waiting time, Pay, both caps, late flips, attack tokens, the upload key locked out), then the page.
