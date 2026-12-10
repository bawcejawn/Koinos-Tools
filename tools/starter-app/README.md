# Starter app

A small, tested Koinos app to build on: connect Kondor, read balances, send KOIN with a preview before signing.
Page: https://koinos-tools.pages.dev/starter-app/ (with a live demo).

## Start your own (needs Node.js 22+)

Windows PowerShell (`npx.cmd`/`npm.cmd`, because PowerShell's default policy blocks `npx.ps1`/`npm.ps1`):

```powershell
npx.cmd --yes degit@2.8.4 gitlab:bawcejawn-group/koinos-tools/tools/starter-app/template my-koinos-app; cd my-koinos-app; npm.cmd install; npm.cmd start
```

Mac or Linux:

```sh
npx --yes degit@2.8.4 gitlab:bawcejawn-group/koinos-tools/tools/starter-app/template my-koinos-app; cd my-koinos-app; npm install; npm start
```

Then open http://127.0.0.1:8080 in the browser where Kondor is installed, and change `config.js`.

## How it works

- `template/`: the app a builder copies (its own README, `npm start`, `npm test`, `npm run build`).
  - `config.js` settings; `app.js` the page; `koinos.js` tested helpers (amounts, addresses, Mana limit, plain errors);
    `connect-button-kit.js` an exact copy of [the kit](../connect-button-kit/); `serve.js` serves only the app's files on
    127.0.0.1 and writes `dist/`.
  - koilib 10.0.0, kondor-js 1.3.0 and long 5.3.2 come from npm at exact versions (`.npmrc` turns install scripts off),
    the same versions this site pins. The preview add-on loads from this site with its integrity hash.
  - It never asks for a key: Kondor signs, after the preview box. With no preview box (it did not load) it does not send.
  - It sends its own prepared transaction with the wallet's signatures, only when the wallet's id matches (Kondor may
    re-encode operations); the account is fixed for the whole send; a send that was submitted but not confirmed says so
    instead of inviting a second send.
- `src/starter-app.js`: the page's copy-paste command (folder name checked) and file list.
- `scripts/build-site.js` copies the template and the libraries into `site/lib/starter-app/` as the demo.

## Tests

- `npm test`: the template's own tests (`template/test/`), the page's rules and that the template matches the page,
  the site's library versions, the kit and the preview hash (`test/`).
- `npm run test:starter-app` (Playwright's Chromium): the page and the demo in a browser.
- `npm run test:starter-app-chain` (Docker): the template on a local chain: connect, balances, a send through the real
  preview box and a stand-in Kondor, Cancel, the wallet saying no, a wallet that hands back another transaction, no preview box, typos and too-big amounts stopped first.
