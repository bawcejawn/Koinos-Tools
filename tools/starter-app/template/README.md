# My Koinos app

A small Koinos app: connect Kondor, see balances, send KOIN with a plain-words preview before your wallet signs.
Made from the [Koinos Tools starter app](https://koinos-tools.pages.dev/starter-app/) (MIT).

On Windows PowerShell, type `npm.cmd` instead of `npm` in every command below (PowerShell blocks plain `npm` by default).

## Run it

Needs Node.js 22 or newer.

```sh
npm install
npm start
```

Open the address it prints (http://127.0.0.1:8080, or the next free number) in the browser where Kondor is installed.
This is Koinos mainnet: real coins.

## Practise first, with fake coins

No Kondor and no KOIN needed. Start the [local test chain](https://koinos-tools.pages.dev/local-chain/) (free, needs Docker),
leave its window open, then in a second window:

```sh
npm run practice
```

Same app, same code: it gets a throwaway wallet with 100 test KOIN, and Connect, balances and Send all work. To see what
somebody with no KOIN sees, run `npm run practice -- --no-koin`; add `--station <address>` for a Mana Station you set up on the test
chain. When you restart the test chain, restart this too. You still need internet: the preview box comes from the Koinos Tools site.

## Make it yours

- `config.js`: the app name, the node, which tokens to show, and a Mana Station if you have one.
- `index.html` and `style.css`: the page. If you change the node, add it to `connect-src` in the
  Content-Security-Policy line of `index.html`.
- `app.js`: what happens on Connect and Send. `guestbook.js` and `contract/`: a contract of your own (below). `koinos.js`: the helpers, with tests in `test/`.
- **New file?** Add its name to `APP_FILES` in `serve.js`. Only listed files are served and published. Then stop
  the app (Ctrl+C) and start it again.
- **A script, picture or site from somewhere else?** The Content-Security-Policy line in `index.html` blocks it until you add
  that site there.

## Write your own contract

`contract/` holds a small, complete contract to start from: a guestbook. With the
[local test chain](https://koinos-tools.pages.dev/local-chain/) running, put it there, then open the app:

```sh
npm run contract:deploy
npm run practice
```

The app now shows a Guestbook card that signs your own contract. To make it yours:

1. `contract/messages.js`: what goes in, what comes out, what is stored, and the list of methods.
2. `contract/assembly/Guestbook.ts`: the rules ([AssemblyScript](https://www.assemblyscript.org/), which looks like TypeScript).
   Add a method to both files under the same name.
3. `guestbook.js`: how the app calls it. `guestbook-abi.js` is made for you: never edit it.
4. Run `npm run contract:deploy` again, then reload the page. Each deploy is a new, empty contract at a new address. After you
   restart the test chain, run it again too.

You don't need the KOIN card? Delete its section (Send KOIN) in `index.html`; the rest keeps working. A read calls
`contract.functions.name(args)`; an empty field can be missing from the answer, so always give a default. A change goes through `sendCalls`, which says "Done" only
after a block shows it worked. Keep its "may have gone through" line: without it people send twice.

**A contract somebody else made, or built with the Koinos SDK's own tool?** Its `…-abi.json` uses older names, and koilib 10 then
treats reads as sends ("signer not found"). In each method rename `input` to `argument`, `output` to `return`, `entryPoint` to
`entry_point` and `readOnly` to `read_only`. Use a file you trust: never an ABI read from
the chain or typed by a person.

**Before real coins:**

- Run your files through the [pre-deploy checklist](https://koinos-tools.pages.dev/predeploy-check/), and have somebody else read them.
- Test chain Mana is far cheaper than mainnet's: never copy a Mana number from here. The checklist shows what the upload needs.
- A contract lives at an account's own address: use a new account for it. Whoever has that account's key can replace the code.
- Nothing here uploads to mainnet: that needs a real key, which this project never touches. The
  [Koinos CLI](https://docs.koinos.io/) uploads `contract/build/contract.wasm` from an account you open there. Then put the
  contract's address in `guestbook` in `config.js`.
- The preview box doesn't know your contract, so it shows the contract's address and says there is no description. That is expected.

## Let a Mana Station pay

People with no KOIN have no Mana, so they can't do anything on Koinos. A
[Mana Station](https://koinos-tools.pages.dev/mana-sponsor/) can pay it for them. Ask the owner of a station to cover your
contract (they need its address and the `entry_point` number of each method, from `guestbook-abi.js`), or run your own, then set
`manaStation` and `usualManaKoin` in `config.js`. The app asks the station first; when it
says no, the person's own Mana pays. A station covers the contracts and wallets its owner picked, so it usually says no to a
plain KOIN send: that is normal. This app asks about each call on its own, so an approval that a station pays only together
with the next call is paid by the person.

## People without Kondor

Kondor is an add-on for computer browsers, so it does not run on phones. Some Koinos wallets can open apps from inside the
wallet; the Connect button says so to people on a phone. [Pocket Signer](https://koinos-tools.pages.dev/connect-button-kit/#pocket-signer) also signs on
phones, but it answers only sites on its own short list.

## Publish it

`npm test` checks the helpers. `npm run build` writes `dist/`. Upload that folder to any host for plain web files, such as
Cloudflare Pages or GitHub Pages. Practice mode is never in it.

## Something wrong?

- **`npm` "cannot be loaded because running scripts is disabled"**: type `npm.cmd`.
- **"Could not read lib/…"**: run `npm install` in this folder.
- **"Kondor did not answer"**: install or unlock Kondor, and use the browser it is in.
- **"The preview box did not load"**: check your internet, or an ad blocker. The app does not send without it.
- **"This account has no Mana"**: Mana comes from holding KOIN. Put a little KOIN in the wallet, or use a Mana Station.
- **The Guestbook card is missing in practice mode**: run `npm run contract:deploy`, and again after each restart of the test chain.
- **"Not found" for your new file**: add it to `APP_FILES` in `serve.js`.

## Safety

- The app never asks for a private key or seed phrase. Kondor signs.
- Before Kondor opens, the [preview before signing](https://koinos-tools.pages.dev/sign-preview/) box
  shows what the send does; Cancel stops it.
- Amounts use exact whole-number math; addresses are checked for typos; each send uses at most `maxManaKoin` of the person's Mana.
- When the node gives no clear answer to a send, the app says it may have gone through instead of asking for a second one.
- "Done" is shown only when the block says the transaction worked.
