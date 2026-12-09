# Install the hub as an app

## Item 128: Install the hub as an app

**Real-world use.** People who check the same tools every day (Mana, wallet, prices) want them one tap away on their
phone, like an app, without an app store.

**What exists (checked 2026-12-09).** Any website with a web app manifest can be installed (a progressive web app);
browsers show "Install" (Chrome, Edge, Android) or "Add to Home Screen" (Safari). Our picture book already does this
on its own site. No Koinos tool hub was installable. We use the browsers' standard features; nothing copied.

**How it is built.** One manifest at the site root and a small network-first service worker: online, every page is
fresh (tools must never show old chain data); a copy is kept only for offline use, and a plain "No internet" page
covers pages never opened. It never handles other sites, the preview add-on that other apps load (`sign-preview/`),
or the book's forwarding page, and nothing private is in requests (wallet addresses live in localStorage). The
manifest and worker links come from `assets/install.js`, so no page needed new HTML apart from two CSP words.
It is switched off in automated browser tests unless asked, so other tools' tests keep answering requests themselves.
