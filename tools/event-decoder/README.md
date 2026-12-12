# Event decoder

Decodes any contract's events with ABIs built into the site (never ABIs from the chain in the browser), for apps and alerts.
Page: https://koinos-tools.pages.dev/event-decoder/

## How it works

- `src/event-decoder.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- What it reads: a contract's own history (`account_history.get_account_history`, newest first, 50 entries a call,
  only events the contract itself sent), one transaction's receipt (`transaction_store` + `block_store`), or one
  block's receipts (`block_store.get_blocks_by_height`). Reverted transactions sent no events and are skipped.
- How it decodes: through the transaction explainer's `explainEvent`, with ABIs from the site's checked ABI registry
  and the standard token ABI only. It never decodes with an ABI read from the chain (CVE-2026-41242 in koilib's
  protobufjs); such events are listed with their name and raw data.
- `eventsFile()` writes `koinos-events/1` (tx, contract, name, raw data, decoded values, plain-words line) for apps.
- Read only: nothing is signed or sent.

## Tests

- `npm test`: the rules (`test/event-decoder.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:event-decoder` (Playwright's Chromium): the page in a real browser, with a pretend node.
