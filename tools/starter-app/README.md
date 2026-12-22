# Starter app

A small, tested Koinos app to build on: connect Kondor, read balances, send KOIN with a preview before signing.
Page: https://koinos-tools.pages.dev/starter-app/ (with a live demo).

## Start your own (needs Node.js 22+)

Windows PowerShell (`npx.cmd`/`npm.cmd`, because PowerShell's default policy blocks `npx.ps1`/`npm.ps1`):

```powershell
$c='ba8c6a735e1dba54b777561efba3f23aa13e0eb5'; irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/starter-app/get.mjs') -OutFile get-starter.mjs; if ((Get-FileHash get-starter.mjs).Hash -ne '52a93ac89cbe65356aa57a84e8ea11cb28bcd29c63ba4b5000e202835df4eb06') { Remove-Item get-starter.mjs; throw 'This is not the pinned get-starter.mjs. Nothing was run.' }; node get-starter.mjs $c e450fd6d7fc7257ecb0a624f7794fe9d2b83b6a299d1f20f3322ce5c06885e12 my-koinos-app
```

Mac or Linux:

```sh
c=ba8c6a735e1dba54b777561efba3f23aa13e0eb5; curl -fsSL -o get-starter.mjs "https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/$c/tools/starter-app/get.mjs" && echo "52a93ac89cbe65356aa57a84e8ea11cb28bcd29c63ba4b5000e202835df4eb06  get-starter.mjs" | shasum -a 256 -c - && node get-starter.mjs "$c" e450fd6d7fc7257ecb0a624f7794fe9d2b83b6a299d1f20f3322ce5c06885e12 my-koinos-app
```

Then open http://127.0.0.1:8080 in the browser where Kondor is installed, and change `config.js`.

## How it works

- `template/`: the app a builder copies (its own README, `npm start`, `npm test`, `npm run build`).
  - `npm run practice` (`practice.js`, `practice-wallet.js`): the same app on the local test chain kit with a throwaway key and
    fake coins. Refuses mainnet, and is never in `npm run build`.
  - `send.js`: any contract call through the preview, the wallet, who pays the Mana, and the block's receipt.
    `mana-station.js`: asks a Mana Station if it pays (`would_pay`), before the person signs.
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
  preview box and a stand-in Kondor, Cancel, the wallet saying no, a wallet that hands back another transaction, no preview box, typos and too-big amounts stopped first, a Mana Station paying or refusing,
  a lost answer after sending, and practice mode.
