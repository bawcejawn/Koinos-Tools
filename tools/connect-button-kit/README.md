# Connect button kit

A connect button for Koinos apps that never hangs. Page: https://koinos-tools.pages.dev/connect-button-kit/

## How it works

- `src/connect-button-kit.js` (one file, no dependencies; copy it next to your app):
  - `connect({ ask, waitMs, signal })`: asks the wallet for its accounts (default `window.kondor.getAccounts()`), with an
    8-second limit and an AbortSignal for Cancel. Never throws: `{ ok: true, address, accounts }` or
    `{ ok: false, reason }` with reason `no-kondor-js`, `slow`, `no-account`, `refused` or `cancelled`.
  - `explain(reason)`: the plain line, its tone, and whether to show the Install Kondor link.
  - `mountConnectButton(box, { onConnect, onDisconnect, more })`: the whole button: Connect, Cancel while waiting,
    the short address and Disconnect, and the plain line, all as text. `onConnect(address, accounts, wallet)`.
  - `more: [{ name, ask, waitMs }]`: a button for each other wallet your app supports (`ask` returns the accounts). For
    Pocket Signer, `ask` is `pocketAccounts` from [pocket-link.js](../../site/assets/pocket-link.js); it answers only the
    sites in `APP_ORIGINS` ([link.js](../pocket-signer/src/link.js)), so a new site must be added there first.
  - On a phone, where Kondor cannot run, the "did not answer" line says to open the app from inside a wallet.
- The page also needs `kondor.min.js` (kondor-js 1.3.0) loaded first, and an `http` address, not a double-clicked file.
- Why: kondor-js sets `window.kondor` even when the Kondor extension is missing, and `getAccounts()` then never answers.
- It only gets public addresses. It never asks for a key, never signs or sends, and keeps nothing.
- The page's demo asks through this site's wallet spot (`kondorAccounts()` from `site/assets/wallet.js`), as every page here must.

## Tests

- `npm test`: every ending (`test/connect-button-kit.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:connect-button-kit` (Playwright's Chromium): the page with a stand-in Kondor: answers, never answers, Cancel, refuses.
