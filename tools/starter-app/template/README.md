# My Koinos app

A small Koinos app: connect Kondor, see balances, send KOIN with a plain-words preview before your wallet signs.
Made from the [Koinos Tools starter app](https://bawcejawn.github.io/Koinos-Tools/starter-app/) (MIT).

## Run it

Needs Node.js 22 or newer and the Kondor wallet in your browser.

```sh
npm install
npm start
```

Open http://127.0.0.1:8080. `npm test` checks the helpers. `npm run build` writes `dist/`, ready for GitHub Pages
or any static host.

## Make it yours

- `config.js`: the app name, the node, and which tokens to show.
- `index.html` and `style.css`: the page. If you change the node, add it to `connect-src` in the
  Content-Security-Policy line of `index.html`.
- `app.js`: what happens on Connect and Send. `koinos.js`: the helpers, with tests in `test/`.

## Safety

- The app never asks for a private key or seed phrase. Kondor signs.
- Before Kondor opens, the [preview before signing](https://bawcejawn.github.io/Koinos-Tools/sign-preview/) box
  shows what the send does; Cancel stops it.
- Amounts use exact whole-number math; addresses are checked for typos; each send uses at most `maxManaKoin` of Mana.
