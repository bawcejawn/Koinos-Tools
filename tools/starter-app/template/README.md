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

Same app, same code: it gets a throwaway wallet with 100 test KOIN, and Connect, balances and Send all work. When you
restart the test chain, restart this too. You still need internet: the preview box comes from the Koinos Tools site.

## Make it yours

- `config.js`: the app name, the node, which tokens to show, and a Mana Station if you have one.
- `index.html` and `style.css`: the page. If you change the node, add it to `connect-src` in the
  Content-Security-Policy line of `index.html`.
- `app.js`: what happens on Connect and Send. `koinos.js`: the helpers, with tests in `test/`.
- **New file?** Add its name to `APP_FILES` in `serve.js`. Only listed files are served and published. Then stop
  the app (Ctrl+C) and start it again.
- **A script, picture or site from somewhere else?** The Content-Security-Policy line in `index.html` blocks it until you add
  that site there.

## Call your own contract

1. Save your contract's ABI (your build makes it) as `my-abi.js`, starting with `export const MY_ABI = `, and add
   `my-abi.js` to `APP_FILES` in `serve.js`. Use your own file: never an ABI read from the chain or typed by a person.
2. In `app.js`, next to the other imports: `import { MY_ABI } from './my-abi.js';`
3. Below `const extra = …`: `const game = new Contract({ id: '1...your contract', abi: MY_ABI, provider });`
4. Read: `const { result } = await game.functions.get_score({ player: me });`
5. Change something. Put this next to `send()` in `app.js` and call it from your button. The person checks the preview, then
   signs in their wallet:

```js
async function play(move) {
  const from = me; // this call is for this account only, even if the person switches meanwhile
  if (!from) return say('send-status', 'Connect your wallet first.');
  try {
    const { operation } = await game.functions.play({ player: from, move }, { onlyOperation: true });
    const done = await sendOperations({
      provider, from, operations: [operation], abis: { [game.getId()]: MY_ABI }, maxManaKoin: CONFIG.maxManaKoin, station,
      stillSame: () => { if (me !== from) throw new Error('The account changed. Nothing was sent.'); },
      onStep: (line) => say('send-status', line),
    });
    say('send-status', `Done (block ${done.block}).`, 'good');
  } catch (e) {
    if (e?.busy) return; // a double click: the first one is still going
    if (e?.station) station = null; // the next try uses the person's own Mana
    if (e?.sentId) say('send-status', `This may have gone through (transaction ${e.sentId}). Check before you try again.`, 'warn');
    else say('send-status', plainSendError(e, window.KoinosTxPreview?.isCancelled(e)), 'bad');
  }
}
```

It says "Done" only after a block shows it worked. Keep the `sentId` line: without it people send twice.

## Let a Mana Station pay

People with no KOIN have no Mana, so they can't do anything on Koinos. A
[Mana Station](https://koinos-tools.pages.dev/mana-sponsor/) can pay it for them. Ask the owner of a station to cover your
contract, or run your own, then set `manaStation` and `usualManaKoin` in `config.js`. The app asks the station first; when it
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
- **"Not found" for your new file**: add it to `APP_FILES` in `serve.js`.

## Safety

- The app never asks for a private key or seed phrase. Kondor signs.
- Before Kondor opens, the [preview before signing](https://koinos-tools.pages.dev/sign-preview/) box
  shows what the send does; Cancel stops it.
- Amounts use exact whole-number math; addresses are checked for typos; each send uses at most `maxManaKoin` of the person's Mana.
- When the node gives no clear answer to a send, the app says it may have gone through instead of asking for a second one.
- "Done" is shown only when the block says the transaction worked.
