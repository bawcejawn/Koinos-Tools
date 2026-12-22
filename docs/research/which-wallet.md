# Which wallet should I use?

## Item 85: Which wallet should I use?

**Real-world use.** Choosing a wallet is a beginner's first question, and the backup choice (seed phrase or
passkey) decides whether a lost phone means lost coins.

**What exists (checked 2026-12-09).** GitHub search "koinos wallet":
- Kondor (joticajulian/kondor, browser extension, Chrome Web Store; last change 2026-04): the main wallet; this site's
  Connect wallet uses it.
- KOIN Vault (therexdev/koinos-bio-wallet; README: "Live at buykoin.usekoinos.com"): a passkey smart account built on
  Veive's contracts; the app's server sets the account up with sponsored Mana; our Pocket Signer research notes Veive
  modules can be replaced by their deployer's key.
- Pocket Signer (ours, item 126, pocket-signer.pages.dev): opens a person's own key on their own device to sign. Since
  2026-12-09 it can also make a new key and, only when asked, keep one locked copy on that phone, opened with a
  fingerprint, face or phone PIN (page text corrected 2026-12-22).
- Guest wallet (ours, the picture book at sams-koinos-book.pages.dev; added 2026-12-09 at Carl's ask): a key made in the browser, kept only in that browser's storage, with a backup file and a "Show my key" behind a privacy check. Real BUN and FLOUR claims are paid by the book's Mana sponsor. Picked for "just learn and try Koinos".
- Koinos CLI (koinos/koinos-cli): the official command line wallet, Go.
- Older or developer projects left out: joticajulian/koinos-wallet-webapp (last change 2022), My Koinos Wallet SDK
  (npm @roamin/my-koinos-wallet-sdk, last publish 2023-01, its app's repo is gone), WalletConnect Koinos SDK (a
  library for apps, not a wallet), post-quantum wallet experiments.
No side-by-side comparison exists.

**How it is built.** A read-only guide page: a three-question picker (answers kept in the URL so a pick can be shared),
one card per wallet with its catch, and five safety rules. Fixed text, checked on a date shown on the page.
