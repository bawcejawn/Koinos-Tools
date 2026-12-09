# Starter app

A small, tested Koinos app to build on: connect Kondor, read balances, send KOIN with a preview before signing.
Page: https://bawcejawn.github.io/Koinos-Tools/starter-app/ (with a live demo).

## Start your own (Windows PowerShell, or any terminal; needs Node.js 22+)

```sh
npx --yes degit@2.8.4 bawcejawn/Koinos-Tools/tools/starter-app/template my-koinos-app; cd my-koinos-app; npm install; npm start
```

Then open http://127.0.0.1:8080 in the browser where Kondor is installed, and change `config.js`.

## How it works

- `template/`: the app a builder copies (its own README, `npm start`, `npm test`, `npm run build`).
  - `config.js` settings; `app.js` the page; `koinos.js` tested helpers (amounts, addresses, Mana limit, plain errors);
    `connect-button-kit.js` an exact copy of [the kit](../connect-button-kit/); `serve.js` serves only the app's files on
    127.0.0.1 and writes `dist/`.
  - koilib 10.0.0, kondor-js 1.3.0 and long 5.3.2 come from npm at exact versions (`.npmrc` turns install scripts off),
    the same versions this site pins. The preview add-on loads from this site with its integrity hash.
  - It never asks for a key: Kondor signs, after the preview box.
- `src/starter-app.js`: the page's copy-paste command (folder name checked) and file list.
- `scripts/build-site.js` copies the template and the libraries into `site/lib/starter-app/` as the demo.

## Tests

- `npm test`: the template's own tests (`template/test/`), the page's rules and that the template matches the page,
  the site's library versions, the kit and the preview hash (`test/`).
- `npm run test:starter-app` (Playwright's Chromium): the page and the demo in a browser.
- `npm run test:starter-app-chain` (Docker): the template on a local chain: connect, balances, a send through the real
  preview box and a stand-in Kondor, Cancel, the wallet saying no, typos and too-big amounts stopped first.
