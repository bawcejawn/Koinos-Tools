# Pocket Signer: research

## Item 126: Pocket Signer

Carl, 2026-12-08: phone users need an easy way into his apps and onto Koinos when browser wallets do not
work. An extra tool next to Koin Vault and Kondor, never a replacement. Carl never runs or holds anyone's
keys or wallets: the key stays only on the person's own phone, and there is no server.

What the community already has (checked 2026-12-08):

- **Kondor** (browser extension): the main Koinos wallet. Does not run on phones.
- **Koin Vault** ([therexdev/koinos-bio-wallet](https://github.com/therexdev/koinos-bio-wallet)): a
  fingerprint (passkey) smart wallet built on Veive's contracts. The fingerprint is the wallet; there is no
  plain key to take to other wallets. Pocket Signer copies nothing from it (no code, no design, no name).
- **Veive** ([github.com/veive-io](https://github.com/veive-io)): modular smart accounts. package.json files
  say MIT, but no repo has a LICENSE file, and the core account and P-256 verifier are only on npm. Module
  code last changed in 2025; no public audit. On mainnet (our chain scan, block 41,649,700): 397 Veive smart
  accounts, one shared WebAuthn module, every module replaceable by its deployer's key. Not used here.
- **Web wallets that take a pasted key** are a common, decades-old pattern (MyEtherWallet on Ethereum).
  Pocket Signer is our own code, built from this repo's existing parts.

What it reuses from this repo: the KeySession wraps koilib's Signer; sends use `tools/pay-links`
(`buildPayOperation`, `verifyPayTransaction`); the "Check before you sign" box uses `tools/tx-explainer`
with this site's lists; wallet proofs use `tools/wallet-proof`. The book's guest wallet backup file opens in
it.

Design decisions:

- Own site (its own origin), like the picture book: no other page shares its storage or can script it.
- The key is held in memory only, inside a private field; Disconnect, leaving the page or 5 quiet minutes
  zero its bytes. The only thing written to browser storage is the optional fingerprint lock (below).
- Fingerprint lock (Carl, 2026-12-09): "Save with fingerprint" makes a passkey on the phone and uses the WebAuthn
  `prf` extension: the passkey gives back a secret only after the fingerprint (or face, or phone PIN) check, and
  that secret (through HKDF) encrypts the key with AES-GCM, bound to its address. Only the locked copy is stored,
  on Pocket Signer's own site. Without `prf` (older phones) it says so and keeps the backup file as the way in.
  No server, no Veive or smart-wallet contract: the key stays a plain Koinos key that works in any wallet.
- Backup files are locked with a password by default (PBKDF2-SHA256, 600,000 rounds, AES-GCM; A Few Pools review,
  2026-12-09); the plain file is under Advanced.
- Nothing is signed before the person presses Sign in the box, not even a Mana dry run: a dry-run signature
  handed to a node could be broadcast by that node. The Mana limit is the account's Mana (only what is
  needed is used).
- A session signs only transactions it built and checked, and "Koinos wallet proof" messages. No raw hash
  or free-form message signing.
- Strict CSP: only its own files and two public nodes. Refuses to run inside a frame.
- In every Connect wallet menu (Carl, 2026-12-08: "use it with every tool"): a page opens Pocket Signer in its own
  tab (`window.open` from a click, not `noopener`, so Pocket Signer can see its opener) and talks to it only with
  postMessage, both sides naming the exact other origin. Pocket Signer stays hidden until its opener answers from
  an allowed site (Koinos Tools, A Few Pools, Knode Games); anything else gets the refusal, because an opener can
  later swap the tab for a look-alike key box. The person shares the address with a tap, and checks and signs each
  request in the same box as its own sends. It says hello every 2 seconds, so the next page in the same tab links
  up again with no new tab. The same approach as other web wallets that use a pop-up (no extension needed).
