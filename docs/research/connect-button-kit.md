# Connect button kit

## Item 109: Connect button kit

**Real-world use.** Every Koinos app and game needs a connect button. Players without Kondor (or with it locked) press
it and wait forever, then leave. This button stops after 8 seconds and says what to do.

**What exists (checked 2026-12-08).** kondor-js (the Kondor page script) gives `getAccounts()` with no time limit, and
sets `window.kondor` even when the extension is missing, so a plain await never ends. koilib has no wallet UI. Our own
`site/assets/wallet.js` fixed the same hang for this site's pages, but it is tied to this site (header, memory,
shell). Nothing on npm or the GitHub topic `koinos` offers a small stand-alone button. Koin Vault is a separate wallet
an app can't detect from a page, so the button names "another Koinos wallet" instead of guessing.

**How it is built.** One dependency-free ES module: a `connect()` that never throws and maps every ending to a reason,
plain lines in one table, and a small DOM button built with textContent only. Tests drive every ending with stand-in
wallets; the page demo goes through the site's wallet spot so the site's own rule (no direct `getAccounts`) holds.
