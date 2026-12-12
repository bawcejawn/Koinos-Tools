# Starter app

## Item 101: Starter app

**Real-world use.** A new builder (or a project that wants a simple send page for its community) wants a working
Koinos app on their own computer in minutes, then changes the name and tokens in one settings file.

**What exists (checked 2026-12-09).** [koinos/todos-front-end](https://github.com/koinos/todos-front-end) is an official
example front end for a sample contract (Vue, a full build chain). [kondor-js](https://github.com/joticajulian/kondor-js)
documents single wallet calls, and docs.koinos.io/resources lists libraries, not a ready app. Nothing small, tested and
copy-and-run was found. We build on koilib, kondor-js and long (pinned, from npm) and our own Connect button kit and
preview before signing; we copy no one's app.

**How it is built.** A plain HTML and JavaScript folder (`tools/starter-app/template/`), no bundler, so a beginner can read
every line. One PowerShell line downloads `tools/starter-app/get.mjs` from one pinned commit (checked by SHA-256),
which copies the template from that commit only if every file matches the pinned fingerprint (degit was dropped:
2.8.4 cannot read this GitLab repo), installs the three libraries at exact versions with
install scripts off, and starts `serve.js`, which serves only the app's own files on 127.0.0.1. Sends: transfer operation
from koilib's built-in token ABI, Mana limit = the account's Mana capped by `maxManaKoin`, Kondor gets plain data plus the
ABI, the preview add-on (v1, integrity-pinned) shows the send first. Amounts are exact integer math (no floats, no commas),
addresses are checksum-checked, and every refusal is one plain line. The UP balance and the A Few Pools swap link are a light
example of reading any token, easy to change or remove. The same files run as a demo on this site (`lib/starter-app/`).
Tests: the template's own `npm test`, repo tests that pin library versions and the preview hash, the page in a browser, and the
template sending on a local chain through the real preview box and a stand-in Kondor.
