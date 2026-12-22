# Contract safety check

For any contract, not only tokens: can someone mint, pause, block wallets or upgrade it, and who. Read before you approve or deposit (read only).
Page: https://koinos-tools.pages.dev/contract-safety/

## How it works

- `src/contract-safety.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- One read: `reader.contractCode(address)` (the kit's read-only `get_contract_metadata`), giving the code fingerprint
  the address runs now and its upload switches.
- `checkContract({ address, live, memory, audit })` (pure) answers five questions from the contract audit's powers
  (`site/known-contracts/code-audit.json`) and the live switches; `verdictLine(result)` gives one plain line;
  `checkAddress(reader, address, { audit, memoryIndex })` does both.
- `src/alerts.js`: `listAlerts(result, knowledge, { symbol })` adds what this site's lists say (checked scam reports, code
  shared with a reported scam, copied names), and `moodOf` picks the colour. Code one key can replace is never green.
- Fails closed: unread code, or no audit, gives `unknown`, never "not found". It never signs or sends anything.

## Tests

- `npm test`: the rules (`test/contract-safety.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:contract-safety` (Playwright's Chromium): the page in a real browser, with a pretend node.
