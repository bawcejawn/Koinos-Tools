# Pocket Signer (item 126)

Open your own Koinos key on your phone, sign with a check before every signature, then disconnect. An extra
way in for phone users, next to wallets such as Kondor and Koin Vault. Nothing is kept on any server: there is
no server.

It lives on its own site (its own web address), so no other page can read it. The source and tests are here:

- `src/lock.js`: the fingerprint lock (a passkey's WebAuthn `prf` secret encrypts the key, saved on this phone only)
  and password-locked backup files (PBKDF2 + AES-GCM). Only locked copies leave the KeySession (`lockWith`).
- `src/pocket.js`: the key (KeySession: open, new key, backup text, sign a checked send, a page's checked
  transaction or a wallet proof, disconnect wipes it), the idle timer, `prepareSend`.
  A send handed to the node whose answer is lost, or that no block shows in 90 seconds, is "sent, but not confirmed",
  never "nothing was sent"; only the chain's own refusal means it did not go out (koilib-fixes `refusedByChain`).
- `src/send-check.js`: the "Send tokens" checks (Carl, 2026-12-15). KOIN, VHP or any KCS-4 token: its symbol,
  decimals and your balance are read from BOTH public nodes, which must answer, be on the same network and agree
  (`readTokenTwice`; KOIN and VHP must say 8 decimals and their own symbol, a verified token its list decimals);
  refusals for the token's own address, the KOIN and VHP contracts, and more than the balance (`sendProblem`);
  look-alike symbols, known copies and hidden letters from the verified token list (`tokenWarnings`, the token
  list's `checkToken`). A "Do not sign" warning makes Sign wait for an extra tick. After a send, a KoinosScan link.
  The Mana limit is capped at `MAX_RC` (`src/pocket.js`), and Disconnect clears the whole send screen.
- `src/link.js`: the link with Koinos Tools pages (and A Few Pools, Knode Games): who may open Pocket Signer
  (`APP_ORIGINS`), the message protocol, and the checks on a transaction a page asks it to sign. The pages'
  side is `site/assets/pocket-link.js`, used by the "Use Pocket Signer" button in every Connect wallet menu.
- `src/share-memory.js`: fewer taps for a linked site (Knode Games owner test, 2026-12-18). "Address shared with
  <site>" is kept for this tab only (sessionStorage: the site and the public address, never the key), so the same
  key opened again in the same tab (after 5 quiet minutes, say) is shared without the Share step; another key,
  another site, a new tab, "Don't share" or Disconnect asks again. The page also puts a site's request right under
  the link card and scrolls to it whenever the tab comes back to the front, and shows a big "Back to <site>"
  button after Sign and Cancel (it asks the browser to focus that tab; it never closes this one).
- `app/`: the page (`index.html`, `app.js`, `pocket.css`) and `legal.html`: Terms of Use, Privacy Policy, how the
  fingerprint lock works, and Legal notices (Carl, 2026-12-19). It runs no script; the key page links to it in a new
  tab only (leaving the key tab wipes the key). `test/legal.test.js` keeps its claims tied to the code (the nodes it
  names are the CSP's, no attestation, the passkey name never shows the address).
- `src/export.js`: writes the site's files: `npm run pocket-signer:export` puts them in `tools/pocket-signer/out/`.
- `test/`: fast tests. `e2e/pocket-signer-page.e2e.js`: the page in a phone-sized browser with a pretend node
  (`npm run test:pocket-signer`). `e2e/pocket-signer-chain.e2e.js`: real sends on a local test chain (Docker,
  `npm run test:pocket-signer-chain`). `e2e/pocket-link.e2e.js`: a Koinos Tools page and Pocket Signer on two
  addresses, connecting and signing through the link (part of `npm run test:pocket-signer`).

Safety rules (also in CLAUDE.md): the key box exists on this site only; the key is never stored, logged or
sent; nothing is signed before Sign in the "Check before you sign" box; a session signs only sends it built,
transactions a linked page asked for (for this key, on mainnet, id and actions checked) and wallet proofs;
tests use keys made at run time and never touch mainnet.

Apps that use the frozen "Preview before signing" add-on (`site/sign-preview/v1/`, `data-wrap="kondor"`) wrap only
Kondor. That is fine for Pocket Signer: it shows its own "Check before you sign" box for every request.
