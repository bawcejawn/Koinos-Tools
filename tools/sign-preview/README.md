# Preview before signing, for apps

One line an app adds so its users see, in plain words, what a transaction will do **before their
wallet signs it**, with **Continue to my wallet** and **Cancel**. Cancel stops the transaction: the
app's call fails with `TX_PREVIEW_CANCELLED` and the wallet is never asked. It never touches keys.

- **Page (with "Try it"):** https://bawcejawn.github.io/Koinos-Tools/sign-preview/ ([`site/sign-preview/`](../../site/sign-preview/))
- **The add-on:** [`site/sign-preview/v1/preview.js`](../../site/sign-preview/v1/preview.js) (frozen; fixes go to `v2/`)
- **The box:** [`site/sign-preview/v1/frame.html`](../../site/sign-preview/v1/frame.html) and `frame.js`, which use the
  [transaction explainer](../tx-explainer/) and the [wallet safety scanner](../wallet-scanner/) checks.

## Add it to an app

Apps that load Kondor with its script tag: add this after it. Copy the exact line, with its current
`integrity` hash, from the page.

```html
<script src="https://bawcejawn.github.io/Koinos-Tools/sign-preview/v1/preview.js" integrity="sha384-…" crossorigin="anonymous" data-wrap="kondor"></script>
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
| The box is skipped by mistake | `signTransaction` and `sendTransaction` both wait for the answer; only a plain `true` (Continue) lets the call through. Errors, timeouts and odd answers stop it. |
| The transaction changes after it is shown | A copy is taken before; if the object differs after Continue, it is stopped. |
| The app's page fakes a Continue | Answers count only from the box's own frame (checked by window and origin) with a random id for that one transaction. Tested. |
| Code from this site runs in the app | The explanation runs in a sandboxed frame on this site's origin (scripts only: no pop-ups, no top-level navigation, no forms). The add-on in the app is small, has no imports, and is pinned by its integrity hash. |
| Untrusted ABIs (CVE-2026-41242) | The frame decodes only with the ABI registry and the standard token ABI, never an ABI from the app or the chain (as the explainer). |
| The box cannot load | After a few seconds a plain box (text only) says so, lists the contracts called, and offers Cancel or Continue. |
| Double click goes straight through | Continue is enabled only a moment after the answer shows. Red findings make it "Continue anyway". |

It cannot stop an app that leaves it out on purpose: the wallet stays the last word. It is for honest
apps that want their users to know what they sign.

Apps with a Content-Security-Policy need `script-src https://bawcejawn.github.io` and
`frame-src https://bawcejawn.github.io`.

## Tests

- `test/` (part of `npm test`): wrapping signers (Continue, Cancel, errors, odd answers, a changed
  transaction, sign-then-send, one box at a time, Kondor's `getSigner`), and the page and files' safety
  rules, including that the page's integrity hash matches `v1/preview.js` and v1 has not changed.
- `e2e/sign-preview.e2e.js` (`npm run test:sign-preview`, needs Docker): a test app on another origin
  loads the add-on with the page's integrity hash and sends real transactions on the local test chain.
  Continue sends one; Cancel on a risky one, Esc, and a box that cannot load stop them before the wallet
  is asked (balances checked on chain); fake answers from the app's page are ignored; the box makes only
  read calls to the node.
