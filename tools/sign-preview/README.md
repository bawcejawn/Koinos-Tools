# Preview before signing, for apps

One line an app adds so its users see, in plain words, what a transaction will do **before their
wallet signs it**, with **Continue to my wallet** and **Cancel**. Cancel stops the transaction: the
app's call fails with `TX_PREVIEW_CANCELLED` and the wallet is never asked. It never touches keys.

- **Page (with "Try it"):** https://koinos-tools.pages.dev/sign-preview/ ([`site/sign-preview/`](../../site/sign-preview/))
- **The add-on:** [`site/sign-preview/v2/preview.js`](../../site/sign-preview/v2/preview.js) (frozen; fixes go to `v3/`).
  It draws **Continue** and **Cancel** itself, in the app's page (audit AB-141). `v1/` stays, byte for byte, for apps
  that pinned it, but in v1 the box (which can't be pinned) sends Continue: move to v2.
- **The box:** [`site/sign-preview/v2/frame.html`](../../site/sign-preview/v2/frame.html) and `frame.js` (explains only,
  sends a verdict, no buttons), which use the
  [transaction explainer](../tx-explainer/) and the [wallet safety scanner](../wallet-scanner/) checks.

## Add it to an app

Apps that load Kondor with its script tag: add this after it. Copy the exact line, with its current
`integrity` hash, from the page.

```html
<script src="https://koinos-tools.pages.dev/sign-preview/v2/preview.js" integrity="sha384-…" crossorigin="anonymous" data-wrap="kondor"></script>
```

Any other signer (Kondor from npm, other wallets, a koilib `Signer`): load the same script without
`data-wrap`, then wrap the signer once:

```js
signer = KoinosTxPreview.wrapSigner(signer);
// Cancel looks like a person closing the wallet pop-up:
try { await token.functions.transfer({ from, to, value }); }
catch (e) { if (!KoinosTxPreview.isCancelled(e)) throw e; }
```

Options: `data-node="https://…"` (the node the box reads; default `https://api.koinos.io` for mainnet
transactions, `none` for lists only), `data-frame` (where the box is, for a self-hosted copy),
`KoinosTxPreview.preview(tx)` (returns `true` or `false`), `wrapSigner(signer, { ask })` (your own box).

## How it is kept safe

| Risk | What it does |
|---|---|
| The box is skipped by mistake | `signTransaction`, `sendTransaction` and `signHash` all wait for the answer; only a plain `true` (Continue) lets the call through. Errors and odd answers stop it. |
| The wallet signs something other than what was shown | The wallet gets a fresh plain copy of exactly what the box showed, never the app's object (so later changes, `toJSON` or getters cannot swap it). The box also recomputes the transaction id and the fingerprint of its operations (koilib's built-in protocol types): if they do not match, it says so and Continue stays off. |
| One Continue reused | Only a transaction this same signer just signed after a Continue, unchanged (same id, header and operations), may then be sent without a second box, once. |
| Raw signatures | `signHash` signs data nobody can read (it could be a transaction): a plain warning box asks first. |
| The box (not pinned) decides | v2: Continue is a button the pinned add-on draws in the app's page. The frame only sends a verdict (its first one counts; a red one needs a tick in "I read the warning", "not what gets signed" keeps Continue off) and may cancel; its "Continue" message is ignored. Tested, with a forged message from the frame itself. |
| The app's page fakes a Continue | Messages count only from the box's own frame (checked by window and origin) with a random id for that one transaction. Tested. Code in the app's own page could still bypass the add-on entirely, or press the plain fallback box's button: this protects people from mistakes and bad transactions, not from an app that cheats on purpose. |
| The box hides behind the app's pop-up | It is a modal `<dialog>` in the browser's top layer, above the app's own dialogs, with keyboard focus kept inside. |
| Code from this site runs in the app | The explanation runs in a sandboxed frame on this site's origin (scripts only: no pop-ups, no top-level navigation, no forms). The add-on in the app is small, has no imports, and is pinned by its integrity hash. |
| Untrusted ABIs (CVE-2026-41242) | The frame decodes only with the ABI registry and the standard token ABI, never an ABI from the app or the chain (as the explainer). |
| The box cannot load | A plain box (text only) says so, lists the contracts called, and lets the person Cancel or Continue (after a short wait). |
| Double click goes straight through | Continue is enabled only a moment after the answer shows. Red findings make it "Continue anyway". |
| A wrong node | The lists (real tokens, look-alikes) follow the transaction's own network; a node on another network is not read. |

It cannot stop an app that leaves it out or gets around it on purpose: the wallet stays the last word.

**Keep the address working.** Apps pin `v2/preview.js` (older ones `v1/`), which loads the box from
`https://koinos-tools.pages.dev/sign-preview/v2/frame.html` (`v1/frame.html`). Never move the site to another domain
or move `v1/` or `v2/`: pinned apps would fall back to the plain box. Released files never change (the tests pin
`v1/` and `v2/` by hash). The add-on sends its version (`v: 2`) with each request.

Apps with a Content-Security-Policy need `script-src https://koinos-tools.pages.dev` and
`frame-src https://koinos-tools.pages.dev`.

## Tests

- `test/` (part of `npm test`): wrapping signers (Continue, Cancel, errors, odd answers, a changed
  transaction, `toJSON`, sign-then-send and replays, `signHash`, frozen signers, one box at a time,
  Kondor's `getSigner` and `KondorSigner`), and the page and files' safety
  rules, including that the page's integrity hash matches `v1/preview.js` and v1 has not changed.
- `e2e/sign-preview.e2e.js` (`npm run test:sign-preview`, needs Docker): a test app on another origin
  loads the add-on with the page's integrity hash and sends real transactions on the local test chain.
  Continue sends one; sign-then-send shows one box; Cancel on a risky one, Esc, a box over the app's own
  `<dialog>`, swapped operations (Continue stays off), `signHash` and a box that cannot load all stop
  before the wallet is asked (balances checked on chain); fake answers from the app's page are ignored; the box makes only
  read calls to the node.
