# Pocket Signer (item 126)

Open your own Koinos key on your phone, sign with a check before every signature, then disconnect. An extra
way in for phone users, next to wallets such as Kondor and Koin Vault. Nothing is kept on any server: there is
no server.

It lives on its own site (its own web address), so no other page can read it. The source and tests are here:

- `src/pocket.js`: the key (KeySession: open, new key, backup text, sign a checked send or a wallet proof,
  disconnect wipes it), the idle timer, `prepareSend`.
- `app/`: the page (`index.html`, `app.js`, `pocket.css`).
- `src/export.js`: writes the site's files: `npm run pocket-signer:export` puts them in `tools/pocket-signer/out/`.
- `test/`: fast tests. `e2e/pocket-signer-page.e2e.js`: the page in a phone-sized browser with a pretend node
  (`npm run test:pocket-signer`). `e2e/pocket-signer-chain.e2e.js`: real sends on a local test chain (Docker,
  `npm run test:pocket-signer-chain`).

Safety rules (also in CLAUDE.md): the key box exists on this site only; the key is never stored, logged or
sent; nothing is signed before Sign in the "Check before you sign" box; a session signs only sends it built
and wallet proofs; tests use keys made at run time and never touch mainnet.
