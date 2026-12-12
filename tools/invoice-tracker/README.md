# Invoice tracker

For freelancers and small shops: make an invoice or receipt to print or send, with or without crypto (a Pay me link is optional), and keep a list of the ones you sent, with due dates and paid or unpaid read from the chain.
Page: https://koinos-tools.pages.dev/invoice-tracker/

## How it works

- `src/invoice-tracker.js`: checks invoices (exact totals: prices to 8 places, quantities to 2), makes the optional
  Pay me link (KOIN, request id = invoice id), plain text and CSV (no spreadsheet formulas), the saved list file
  (`koinos-invoices/1`), and `checkPayments`: one read of each payee's newest history with the Pay me links check
  (`paymentsInMany`: KOIN transfers with that memo that did not fail, taxes taken off once).
- The page keeps the list in this browser's localStorage (`koinos-tools.invoices`) and in files the person saves.
  Nothing goes to a server; links from a file are never used, they are made again from this site. Read only: it never
  signs or sends anything.

## Tests

- `npm test`: the rules (`test/invoice-tracker.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:invoice-tracker` (Playwright's Chromium): the page in a real browser, with a pretend node.
