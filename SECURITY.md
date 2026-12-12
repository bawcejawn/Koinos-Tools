# Security

If you find a security problem, please **do not** open a public issue. Open a **confidential** issue on GitLab
instead: https://gitlab.com/bawcejawn-group/koinos-tools/-/issues/new, tick "This issue is confidential" (only the
project's owners can read it).

No page should ever ask for the private key or seed phrase of your own wallet. Three places hold a key on purpose,
only in your browser, and each says so on the page:

- **Pocket Signer** (pocket-signer.pages.dev): a phone wallet. You make or open a key there; it is kept locked
  (fingerprint or password) on that device only and never sent anywhere.
- **The picture book's guest wallet** (sams-koinos-book.pages.dev): a new practice key made for the reader and kept in
  that browser, so the book can claim its free BUN and FLOUR. The book asks the reader to back it up or move the coins
  to their own wallet.
- **Gift links**: a one-time key made for one gift travels inside the link. It can only claim that gift.

Anything else that asks for, stores or sends a key is a security problem: please report it.

## How the website is published

The code lives on GitHub (`github.com/bawcejawn/Koinos-Tools`, with a backup copy on GitLab) and the three sites are
Cloudflare Pages uploads. The repo has no GitHub Actions and no CI of any kind (2026-12-12). Two paths publish, and both pass the same gate (audit AB-046, AB-118, AB-010):

- **Automatic (the usual path):** a jobs runner on the owner's PC takes only `main`, in a fresh clone from GitHub, runs
  every test, and publishes only if all of them pass. A commit that fails is never published or retried. Pocket
  Signer is never published automatically: the owner approves each new copy by its fingerprint.
- **By hand:** `npm run build:pages` (scripts/build-pages.js) first checks, with git, that the folder is a clean copy
  of `main` (no edited, new or deleted files, not another branch, not a local commit), then runs every test,
  and stops before building on any failure. At the end it prints the commit and a SHA-256 fingerprint of each folder
  to upload. `tests/publish-gate.test.js` proves each refusal.

Nothing else should ever be uploaded to the Cloudflare Pages projects.
