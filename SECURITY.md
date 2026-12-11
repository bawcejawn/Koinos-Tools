# Security

If you find a security problem, please **do not** open a public issue. Open a **confidential** issue on GitLab
instead: https://gitlab.com/bawcejawn-group/koinos-tools/-/issues/new, tick "This issue is confidential" (only the
project's owners can read it).

Nothing in this repo should ever ask for, store or send a private key or seed phrase. If you see
anything that does, treat it as a security problem and report it.

## How the website is published

Since 2026-12-10 the code lives on GitLab (`gitlab.com/bawcejawn-group/koinos-tools`) and the three sites are
Cloudflare Pages uploads. Two paths publish, and both pass the same gate (audit AB-046, AB-118, AB-010):

- **Automatic (the usual path):** a jobs runner on the owner's PC takes only GitLab `main`, in a fresh clone, runs
  every test, and publishes only if all of them pass. A commit that fails is never published or retried. Pocket
  Signer is never published automatically: the owner approves each new copy by its fingerprint.
- **By hand:** `npm run build:pages` (scripts/build-pages.js) first checks, with git, that the folder is a clean copy
  of GitLab `main` (no edited, new or deleted files, not another branch, not a local commit), then runs every test,
  and stops before building on any failure. At the end it prints the commit and a SHA-256 fingerprint of each folder
  to upload. `tests/publish-gate.test.js` proves each refusal.

Nothing else should ever be uploaded to the Cloudflare Pages projects.
