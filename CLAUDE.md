# Rules for Claude in this repo

This repo (github.com/bawcejawn/Koinos-Tools, with a backup copy at gitlab.com/bawcejawn-group/koinos-tools) is **public** and MIT licensed. It holds free tools
and standards for the whole Koinos community. Its owner is Carl (`bawcejawn`), a beginner on
Windows.

## Hard rules (never break these)

1. **Branches and merging.** Push only to `claude/*` branches, and change `main` only by merging a
   pull request. Never push directly to `main`, never force-push, never rewrite published history.
   Carl has allowed Claude to merge its own pull requests, but only after:
   - every test passed in Claude's cloud workspace (`npm test`, plus `npm run full-check` or the `test:*` scripts the
     change touches), and the pull request says which runs passed,
   - Claude has audited the full diff (see "Audit before every merge" below), and
   - for anything that builds, signs or sends transactions, an **independent review** (a separate
     reviewer that did not write the code) has passed, and its findings are fixed.
2. **No secrets, ever.** Never read, ask for or handle private keys, seed phrases, passwords or
   access tokens, including test-chain keys typed by a person. Commit nothing private: the repo
   is public. Test keys must be generated at run time or come from the local chain's published
   dev defaults, and must never be real mainnet keys. `npm test` scans every file for secrets.
3. **No spending.** Use only free resources (GitHub for the code, Cloudflare Pages' free plan, Carl's own PC runner,
   free public data). Ask Carl before anything that costs money: paid services, servers, API plans.
4. **No mainnet actions.** Never sign, send, upload, deploy or vote on Koinos mainnet. Reading
   public mainnet data is fine. Anything that writes goes to a local test chain only. Carl does
   anything on mainnet himself.
5. **Every change has tests.** No pull request without tests for what it changes. `npm run full-check` must run them
   (every e2e file has a `test:*` script; `tests/ci-runs-every-e2e.test.js` checks it).
6. **No GitHub Actions, no CI anywhere** (Carl, 2026-12-12: "NO ACTIONS! all the testing gets done here first. I dont
   want any risk of suspension or exile"). GitHub suspended Carl's account on 2026-12-10 over Actions use. Never add
   `.github/workflows/`, `.github/dependabot.yml` or `.gitlab-ci.yml`, here or in the book's and Pocket Signer's repos,
   and never ask Carl to turn Actions back on. Tests run in Claude's cloud workspace before a pull request merges, and
   on Carl's PC runner (site-jobs, `projects/koinos-tools/update.mjs`) before anything is published. Anything that used
   to be a scheduled job runs on Carl's PC runner and his own nodes, in its own lane when it needs one; chain data is
   refreshed there or by hand (`docs/ops/data-refresh.md`). `tests/no-ci.test.js` checks it; `scripts/test-plan.js`
   says where each test runs.

## How work is done

- Build order and status live in `README.md` (roadmap) and `site/tools.json`. Keep both in sync;
  a test enforces it. One pull request per roadmap item.
- Carl's rule: add an item to both as `planned` as soon as it is planned (new items go at the end,
  numbered one after the last with no gaps), mark it `building` when its pull request opens, and
  switch it to `live` (with its `page`) in the pull request that builds it. Keep its id, name and
  number stable. `tests/roadmap.test.js` checks all of this.
- Roadmap kinds: `tool`, `standard`, `research`, `guide`, and `upgrade` (a numbered change to a tool we
  already have, named in its `upgrades` field; once live its `page` is that tool's page and the hub shows no
  card of its own, so no tool is listed twice). Items 58 to 107 are Carl's picks from
  `docs/chain-memory/next-100.md` (2026-12-06); the other ideas there are phase 2.
- Before building an item, check whether something like it already exists in the Koinos community
  (official repos, docs.koinos.io/resources, npm, GitHub topic `koinos`). Say what was found, and
  link to or build on it instead of copying.
- Never change Carl's other repos from here. `bawcejawn/A-Few-Pools` and `bawcejawn/KnodeGames2`
  may be read as examples only.
- After each pull request is merged, stop and report to Carl in plain words.
- When Carl needs to do something, give numbered, click-by-click steps in plain words, written for
  Windows.

## Tool pages (Carl's rule)

Every tool page (`site/<id>/index.html`) opens with three short, plain sections, in this order, as
`<h2>` headings: **What it is, Why it matters, How to use it**. Write them for a beginner: a few
sentences each, numbered steps under "How to use it". Details for developers go further down, in a
`<details>` block. Every command shown on a page has its own Copy button. `tests/tool-pages.test.js`
checks every page listed in `site/tools.json`.

How a page should feel, its colours, the five marks every tool must score 9 in, and the ready-made pieces: `docs/page-design.md`. Filters, tabs and
sorting stay in the address (`site/assets/url-state.js`, `keepInAddress`), so a refresh or a shared link shows the same view.
Carl wants pages visual and short, not walls of text (2026-12-05). Every tool page uses the same layout:
a header with the tool's drawing (`site/assets/signs.js`) and its `tagline` from `site/tools.json` and 2 to 4 quick facts
(`ul.facts`); What it is and Why it matters as two cards (`div.intro`), Why ending with a plain-words
`p.example` ("Example: you ..."); How to use it as `ol.steps` (2 to 7 short steps); then the tool
itself, then a "Code example" with a Copy button where the tool has a code API. Choices most people
never change, like the network on read-only pages, go in `details.advanced`. Home is "Find a tool" (one search box, then
twelve coloured category tiles with their number of tools), spotlight tools and project spots; tools not live yet show in the search and the contents. Pages that are an
app (escrow, airdrop, templates, raffle, cross-chain) put the tool in one `section.app-card` with a plain
`.where` line (which network, and what to do when a contract is not on mainnet yet), then one
`section.step-card` per step (escrow: the wallet on top, then tabs). Pages with two or more step cards load
`site/assets/wizard.js` (class `app-card steps-app`), which shows one step at a time with a progress
bar, step buttons and Back / Next; `?steps=all` shows every step (chain e2e tests use it), `?step=N`
opens step N, `data-wizard-param` on a card opens it for links with that parameter, and
`data-wizard-go` on a review or share box opens its step when it fills after a click. A page where different people come for different jobs (vote, ask, set up) opens with `nav.paths.jobs` tiles
(`data-name`, `data-steps="1 3"`; parts for some jobs only carry `data-job`), and shows only the picked job's steps. Show what a
result looks like before there is one with a `.sample` card, always labelled as an example (`data-until="<id>"` hides it when the
real one shows). Never say "Works on mainnet" when the contract is not there. Say a thing once:
safety notices hold only the "never asks for a key" line and what is special to the page. Every page loads
`site/assets/wallet.js`: one "Connect wallet" spot in the header (Kondor for Koinos; MetaMask or similar
for every EVM chain the cross-chain swap supports, listed in `EVM_CHAINS`). On a page with its own
connect button it opens that step and presses it; elsewhere it connects itself and fills
`input[data-wallet-fill="koinos"]`; a box that says where coins GO uses `data-wallet-fill="koinos-receiver"`, which a
remembered address never fills, only a fresh connect (audit AB-039). The connection is remembered across pages, tabs and reloads until
Disconnect (Carl, 2026-12-06): only the public addresses, in localStorage. The header shows the short address
(or @name), an account switcher, Copy, Share other accounts and Disconnect. Pages never call
`kondor.getAccounts()` or `eth_requestAccounts` themselves: they use `kondorAccounts()` / `evmAccounts()` from
`site/assets/wallet.js`, which on load reconnects the page's own step from memory with no pop-up. Public nodes
rate-limit bursts with no CORS header, so a browser read sees only "Failed to fetch": retry those with
growing waits, and show a failed read as "did not load, scan again", never as a finding.
`tests/wallet-bar.test.js` checks it. `wallet.js` also loads `site/assets/shell.js`, the website around every tool (Carl, 2026-12-06: "more like a
website with the tool"): a slim top bar in the page's colour with ONE "All tools" menu (`toolBrowser`
in shell.js: the twelve categories down the side, the open one's tools beside them; every page two clicks from anywhere, Carl 2026-12-09),
a search box and the wallet button; "Home › Category › Tool" crumbs, where the category links to its own page
(`contents/?group=<id>`: a spotlight tool, its sections as cards, one project); Home shows the picture book and the tour, "Find a tool", Spotlight, Fresh on Koinos, Friends (A Few Pools, Knode Games)
and Support (Carl, 2026-12-26: "all the tools just listed out like that is too much"); the tool first, with What / Why / How, the quick facts, "Technical details and sources" and "Code example"
as one list of closed lines under it ("How it works" is one press from the tagline; it is open when its steps hold a command to copy or the page has nothing to press; "Advanced: network" below the button; same on
phones; the HTML keeps its order); "More like this" cards, one project spot and a footer with every category. It reads the tool
list from `site/assets/site-map.js`: **run `node scripts/site-map.js` whenever `site/tools.json` changes**
(`tests/shell.test.js` fails until you do); it also puts the look on every page (`scripts/site-look.js`: `look.css`, the category's colour, Home's counts).
The twelve categories and their sections are in `site/assets/topics.js` (the six groups of tools.json are only for the README): when a tool goes live, add its id to the section it fits (otherwise it lands under "More"), draw its sign in `site/assets/signs.js`, and give it a line of plain words people
would type in `WORDS` of `site/assets/search.js` (the search box, Home and the table of contents; `tests/search.test.js`). The
sections drive the menu, Home and the table of contents page (`site/contents/`). Tools that do one job together are one page with
tabs (Carl, 2026-12-08, fix 20): `site/assets/families.js` lists each family; every tab keeps its own page and address
(old links still work), the shell draws the tab strip on each of them, and "More like
this" shows one entry per family. Put a new tool in a family when it overlaps one (`tests/families.test.js`). The hub's
"Support this project" spot shows `donate.koinos` from `site/tools.json` (null until Carl sets it).

Games you send to a friend (Dot Domino and its sisters, Carl 2026-12-31: "instant viral play") have two pages: the usual tool page, and the game
alone at `site/<id>/play/`, full screen with no header, wallet or crypto words; dare links open that one. They share `site/assets/dare.js` and
`dare.css`; the rules are in `docs/dare-games.md` (`tests/dare.test.js`). Each is also a phone app (Carl 2026-12-31): own icon, works offline,
takes a new version by itself after a publish. How: `docs/game-apps.md`; after changing a game's play page run `npm run game-apps:pages`. No play counter until Carl says yes.

The picture book (`site/book/`) is a story for beginners, not a list of every tool (Carl, 2026-12-06): when a tool
a beginner would use goes live, add a page for it to `site/book/chapters.js` in the same pull request, ideally with
a "Your turn" step; leave advanced and developer tools out, or put them in an extra chapter at the end (how-to at
the top of that file; `tests/book.test.js` checks pages stay at most 32 words, name only live tools, and pictures
and quizzes are valid). The story opens chapter by chapter: a chapter opens when every step before it is done,
finishing a chapter opens a bonus airdrop (`CHAPTER_BONUS` in `site/book/ledger.js`, once per wallet), and extra
chapters open when the story is done. The book's "Chapters" list is its table of contents (steps done, open or
locked, bonus waiting). Tools not live yet show up by themselves on the book's "Coming soon" page.

Every step in the book is done inside the book (Carl, 2026-12-06), on a practice chain that lives only in the
browser (`site/book/ledger.js`; actions in `site/book/actions.js`, each with a "Check before you sign" box).
The reader first makes a guest wallet (`site/book/guest-wallet.js`): a key made with `crypto.getRandomValues`,
never typed in, shown only after the "this is private" check on "Show my key" (with Copy, hidden again after a minute) or in the backup file, kept in localStorage, and checked against its
address on load. The book's CSP allows `connect-src 'self' https://api.koinos.io` only: the node is for real claims
(`site/book/real.js`, Carl 2026-12-07): after a practice claim the reader can claim the same airdrop of real BUN or FLOUR on
mainnet, signed by the guest key in the browser, Mana paid by the book's sponsor contract. Because every page on one origin can read
localStorage, the book is published on its own site, https://sams-koinos-book.pages.dev/ (Carl, 2026-12-06; no passcode):
`tools/book-site` exports it (`npm run book:export`, part of `npm run build:pages`) and the export is uploaded to
Cloudflare Pages from `main` on GitHub (Carl's PC jobs runner, or by hand): no GitHub workflow (2026-12-12). The Koinos Tools Pages build turns the old `book/`
address into a forwarding page (`npm run book:forward`). The book is also an app (Carl, 2026-12-06): readers add
it to their home screen (`site/book/app.webmanifest`, icons, "Get the app" and "Share" in `site/book/app.js`), and
on its own site a service worker made by the export (`sw.js`) keeps a copy so it opens without internet. Never add another page to the
book's site (one exception: its `404.html`, which runs no script). No other page may read
the guest wallet (`tests/book-practice.test.js`). The fair launch is off the site (Carl, 2026-12-06). Pools: say "get a share of swap fees", never "earn" (A Few Pools wording); A Few Pools links carry `ref=book`;
every link in the book opens a new tab.

## Pocket Signer (`tools/pocket-signer/`, item 126)

Carl, 2026-12-08: an extra way in for phone users, next to Kondor and Koin Vault (never a replacement; copy nothing
from Koin Vault, not its code, design or name). A person opens THEIR OWN key on THEIR OWN phone, signs, then
disconnects. Carl never runs or holds anyone's keys: there is no server, and Claude never sees a key (tests make
keys at run time). It is the only place with a key box, and it lives alone on its own site (like the book), never
on koinos-tools.pages.dev: its source is in `tools/pocket-signer/app/`, `npm run pocket-signer:export` writes the site.
Its rules, checked by its tests: the key stays in a KeySession's private field, never stored in the clear, logged or sent;
the only copies that leave it are locked ones (`src/lock.js`, Carl 2026-12-09: "the finger print just make easy connect"):
one copy saved on the person's own phone, encrypted with a secret only their passkey gives back (WebAuthn `prf`,
fingerprint, face or phone PIN), and the backup file, locked with a password by default (PBKDF2 600,000 rounds +
AES-GCM; the plain file only under Advanced). Both are bound to the address and checked before anything is replaced;
Disconnect, leaving the page or 5 quiet minutes zero it (the only other thing kept is "address shared with <site>"
for that tab, in sessionStorage: the site and the public address, so the same key opened again in the same tab
skips the Share step, `src/share-memory.js`); nothing is signed before Sign in its own "Check before you
sign" box, not even a Mana dry run; a session signs only sends it built and checked, transactions a linked page asked
for (below), and wallet proofs, never a raw hash; its CSP allows only its own files and the public nodes; it refuses to run in a frame. Its only other pages are `404.html` and `legal.html` (Terms, Privacy, how the fingerprint lock works, Legal notices; Carl 2026-12-19), and neither runs a script; keep `legal.html` true whenever the page changes what it stores or contacts. Every change to it gets
the independent review.

Pocket Signer is also in every page's Connect wallet menu ("Use Pocket Signer", Carl 2026-12-08: "use it with every
tool"). `site/assets/pocket-link.js` opens it in its own tab from a click and talks to it only with postMessage
(protocol in `tools/pocket-signer/src/link.js`): the page gets the address the person shares, and transactions the
person checked in Pocket Signer's own box and signed there; the key never comes to this site. Pocket Signer answers
only the exact sites in `APP_ORIGINS` (Koinos Tools, A Few Pools, Knode Games), refuses any other opener, and signs a
page's transaction only when it is for the open key, on mainnet, with an id and action fingerprint that match.
Same-origin rules (A Few Pools review, 2026-12-09): a page on the same origin can script the key tab, so Pocket Signer
has an origin of its own (`https://pocket-signer.pages.dev`, one Cloudflare Pages project, Carl the only uploader, 2FA
on) and its page refuses to run at any other address, including Cloudflare's `<hash>.` copies of each upload.
Since 2026-12-10 (GitHub suspended Carl's account) all three sites are Cloudflare Pages direct uploads, each its own
origin: Koinos Tools `https://koinos-tools.pages.dev`, the book `https://sams-koinos-book.pages.dev`, Pocket Signer
`https://pocket-signer.pages.dev`. Only `https://koinos-tools.pages.dev` is allowed for Koinos Tools (never the old
`https://bawcejawn.github.io`, never a `<hash>.` preview copy). Keys saved on phones at the old address stay there:
the new site says "Moved here. Open your key again with your backup." A linked page may ask only for contract calls, never
a contract upload. The key page is exported from `main` (`npm run pocket-signer:export`, part of
`npm run build:pages`) but never published automatically: Carl's PC runner holds each new copy until he approves its
fingerprint (`approve-pocket-signer.bat`), so a merge here changes nothing live until he does; its export checks the
koilib and long builds against `LIB_SHA256` and writes `version.json` (every file's sha256).

Pages that sign never call `window.kondor.getSigner` themselves: they use `walletSigner(address)` and
`walletReady()` from `site/assets/wallet.js` (Kondor or Pocket Signer, whichever the person connected;
`tests/wallet-bar.test.js` checks every page).

## Starting a new tool: the starter kit (`tools/kit/`)

Every new tool starts from the kit, so it follows the rules above from its first commit (Carl, 2026-12-06):

1. Not on the roadmap yet? `npm run new-tool -- plan <id> --name "..." --icon 🧰 --tagline "..." --category wallet --summary "..."`
   adds it as `planned` at the end of `site/tools.json` and the README table.
2. `npm run new-tool -- <id>` makes a read-only page; `npm run new-tool -- <id> --type app` makes a page where people
   sign (app card, step cards, Connect Kondor, "Check before you sign"). It writes the page in the layout above,
   `site/<id>/app.js`, `tools/<id>/` (README, `src/`, unit test, page safety test, browser e2e with a pretend node),
   `docs/research/<id>.md`, a book page, the npm script, the command line below and `TOOL_SOURCES`, adds app
   pages to `ACTION_PAGES`, puts the tool in a menu section of `site/assets/topics.js` (`--topic <section id>`, default the
   first of its group's category), runs `scripts/site-map.js` when it exists, and switches the item to `live`. `--dry-run`
   lists the changes; `--chapter <id>` picks the book chapter. It never overwrites a file and refuses `upgrade` items
   (build those inside the tool they upgrade).
3. Fill in every `TODO(new-tool)`: `tests/new-tool-todos.test.js` lists them and fails until none is left. Check what
   the community already has first (research note), and publish the book after merging.
4. Read the chain only through `tools/kit/src/chain-read.js` (`createReader`): read methods only, padded base64, checked
   addresses, node failover and time limits, errors that `site/assets/errors.js` turns into plain words. Don't write
   another JSON-RPC helper. Decode answers with fixed code (`readFields`, `uint64Of`) or a built-in ABI, never one from
   the chain or a person.
5. Page tests use `tools/kit/testing/pretend-node.js`, which blocks every request that is not the test's own site.
   The app template leaves signing as a TODO: build it with koilib-fixes (`TimeoutProvider`, `estimateMana`,
   `explainError`), the person's own wallet, a built-in ABI, e2e on the local test chain, and the independent review.

When a shared rule changes (page layout, wallet spot, site shell), change the kit's templates in the same pull request.
`npm run test:kit` builds two tools on a copy of the repo and proves they pass every guard test and their own browser tests.

## Quality steps for every pull request

Carl's bar: fully tested, secure, audited and safe, then tested again. For every pull request,
in this order:

1. **Test**: run `npm test` (and `npm run test:chain` when chain code changed). All must pass.
2. **Security review**: look for key or secret handling, injection (HTML, shell, paths), unsafe
   network exposure (bind to 127.0.0.1), unpinned downloads, and anything that could reach mainnet.
3. **Audit**: go through the checklist below, plus an independent review where rule 1 asks for one.
4. **Fix** every finding, adding a test for each one that was a bug.
5. **Test again**: the full suite in the cloud workspace (`npm test`, and `npm run full-check` for chain, page or
   contract changes), then merge. There is no CI: Carl's PC runner tests main again before it publishes.

Carl may also run the repo through his own audit program; treat its findings like any others.

## Audit before every merge

Check, and fix anything found, before merging:

- The diff contains only what the pull request says, and nothing private.
- Tests cover the new behaviour, including failure cases, and pass in the cloud workspace (Linux) and on Carl's PC runner (Windows) before publishing.
- Web pages: never give an ABI or protobuf types read from the chain or typed by a person to koilib's
  `Serializer` or `Contract` in the browser: koilib 10.0.0's browser bundle has a protobufjs open to
  code injection from crafted type names (CVE-2026-41242). Use ABIs built into the repo or checked
  files on this site. `tests/browser-abi-safety.test.js` lists every file allowed to decode.
- Web pages: all text shown from chain or user data is escaped; no key or seed input fields (one exception:
  Pocket Signer, on its own site, below); transactions are signed only in the user's wallet (three exceptions:
  the picture book's guest wallet, below, a gift link's free claim, signed by the one-time gift key in the
  link and paid by the gift contract (Carl approved keeping gift links, 2026-12-06), and Pocket Signer); no third-party scripts beyond what the tool
  needs, pinned to an exact version.
- Transaction-building code: the independent review passed, amounts and units (satoshi vs KOIN)
  are checked, and every test ran on the local test chain only.
- README, `site/tools.json` and docs are updated.

## Commands

```sh
npm test              # all tests, including the secret scan
npm run check-secrets # secret scan only
npm run full-check    # EVERY test, one after another, with a plain pass/fail summary in test-results/ (needs Docker; 1-2 hours, or add `-- --jobs 3` to run three at a time in under an hour)
npm run full-check -- --at 2027-01-01T00:03:00Z # the tests with no local chain as if it were that moment (finds tests that fail at midnight or month end)
npm run serve         # preview site/ at http://localhost:8080
npm run chain         # start the local test chain (tools/local-chain/)
npm run chain:fund    # send test coins to an address on the local test chain
npm run chain:stop    # stop the local test chain
npm run test:chain    # end-to-end test on a real local chain, plus the ignored-failure check every busy lock relies on (needs Docker)
npm run test:koilib-fixes # koilib fixes end to end on a real local chain (needs Docker)
npm run test:allowances # allowance checker end to end, plus its page in a browser (needs Docker)
npm run test:tx-explainer # transaction explainer end to end on a real sent transaction, plus its page (needs Docker)
npm run test:sign-preview # preview before signing: a test app sends real transactions on a local chain; Continue sends, Cancel stops (needs Docker)
npm run test:wallet-scanner # wallet safety scanner end to end, plus its page in a browser (needs Docker)
npm run test:source-verification # source verification end to end, plus its page (needs Docker and git)
npm run verify-source -- rebuild-all # rebuild every verification record in Docker (by hand; it downloads other people's sources)
npm run test:token-list # token list chain reader end to end, plus its page in a browser (needs Docker)
npm run token-list:recheck # compare site/token-list/mainnet.json with mainnet (read only)
npm run contract-scan -- --node http://127.0.0.1:8080 # every contract on chain, from your own node (read only, resumable)
npm run test:swap-quote # swap quotes end to end: real swaps on a local chain, plus its page (needs Docker)
npm run test:twap-price # price feed reference contract end to end, plus its page (needs Docker)
npm run twap-price:check-mainnet # check the fair price page's A Few Pools pools on mainnet (read only)
npm run test:upgrades # upgrade watcher end to end, plus its page in a browser (needs Docker)
npm run upgrades:recheck # compare site/upgrade-transparency/watchlist.json with mainnet (read only)
npm run health-board  # check the public mainnet nodes and producers now (read only)
npm run producer-names # names for the producer report cards (Fogata and other burn pools from the contract audit) into site/health-board/producers.json (no network)
npm run test:producer-cards # producer report cards on the health page in a browser, with a pretend mainnet node: blocks, VHP, verdicts, two weeks of checks (needs Playwright's Chromium)
npm run test:health-board # health board end to end, plus its page in a browser (needs Docker)
npm run governance    # open governance proposals on mainnet now, in plain words (read only)
npm run test:governance # governance tracker end to end with the real governance contract, plus its page (needs Docker)
npm run rpc-nodes     # public node order for apps, and a check of each node now (read only)
npm run test:rpc-nodes # public node list end to end: failover on a local chain, plus its part of the health page (needs Docker)
npm run test:fast-tx  # back-to-back transactions research end to end (needs Docker)
npm run abi-registry -- check # check the ABI registry files (show <address>, from-index, normalize: see tools/abi-registry)
npm run abi-registry:recheck # call each registry contract's probe functions on mainnet (read only)
npm run test:abi-registry # ABI registry end to end, plus its page in a browser (needs Docker)
npm run token-holders -- <token> # holders and supply of a token, saved to a file (read only, resumable; --at-block <height> for who held it at a past block)
npm run test:token-holders # token holders end to end, plus its page in a browser (needs Docker)
npm run test:holder-snapshot # holder snapshot at a past block on the token holders page, with a pretend node: the right block, JSON and CSV, checked against now (needs Playwright's Chromium)
npm run event-alert -- --recipe mana-below --address 1... --below 10 # try an alert recipe (read only, prints)
npm run test:event-recipes # alert recipes end to end on a local chain (the page was taken off the site, 2026-12-16; needs Docker)
npm run burn-rewards  # what burning KOIN and producing blocks earns now, checked against real blocks (read only)
npm run test:burn-rewards # burn and block reward page in a browser, with a fake node (needs Playwright's Chromium)
npm run test:koincity-stakes # KoinCity stakes page in a browser with a pretend node, plus claim, unstake and unlock on a local chain (needs Docker)
npm run test:liquidity-positions # liquidity positions page in a browser, with a pretend node in A Few Pools' and KoinDX's real layouts (needs Playwright's Chromium)
npm run test:koin-usd-price # KOIN price page in a browser, with a pretend node giving real mainnet pool answers (needs Playwright's Chromium)
npm run test:token-report-card # token report card page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:swap-links # swap links page in a browser: links, the swap box snippet, nothing loaded from afewpools.com unasked (needs Playwright's Chromium)
npm run pool-depth    # how much KOIN is in every KOIN pool on A Few Pools and KoinDX now, with drain warnings (read only)
npm run test:pool-depth # pool depth page in a browser, with a pretend node giving real mainnet pool answers (needs Playwright's Chromium)
npm run known-contracts:recheck # compare site/known-contracts/mainnet.json with mainnet code fingerprints (read only)
npm run koindx-pairs -- --memory <folder> --out <file> # every KoinDX pair and its two tokens, new ones read from mainnet (read only; run by hand: docs/ops/data-refresh.md)
npm run test:known-contracts # known contracts page in a browser, with a pretend node (needs Playwright's Chromium)
npm run contract-audit -- build --code <folder> # what every code on mainnet can do, from the code `src/fetch-code.js` read (see tools/contract-audit; `check` validates)
npm run test:chain-memory # chain memory page in a browser: overview, look-ups, nothing read from outside the site (needs Playwright's Chromium)
npm run test:contract-finder # contract finder page in a browser: search as you type, look-alikes flagged, filters (needs Playwright's Chromium)
npm run chain-memory:refresh -- --out <folder> # add the newest irreversible mainnet blocks to the chain memory (read only; run by hand: docs/ops/data-refresh.md)
npm run ai-facts      # Koinos facts for AI helpers (koinos-facts.json and .md) from the chain memory and our lists (no network; the Pages build runs it)
npm run test:chain-memory-refresh # chain memory refresh on a real local chain: an upload and an upgrade, irreversible blocks only (needs Docker)
npm run test:contract-diff # contract diff end to end: real uploads on a local chain, plus its page (needs Docker)
npm run new-tool -- <id> # start a planned roadmap item from the starter kit (plan <id> adds one; see tools/kit)
npm run test:upgrade-rule # the open upgrade rule on a local chain for gift links, airdrop claims, egg basket and Mana Station: announce, 2-day notice, upload, 7-day window, cancel, hand over, seal; set up with no upgrade wallet = sealed (needs Docker)
npm run test:kit      # starter kit end to end: two new tools on a copy of the repo pass every test, then their pages in a browser (needs Playwright's Chromium)
npm run build:pages   # publish gate (clean copy of main + every test), then all three sites (no network); prints the fingerprints to upload
npm run build:site    # copy browser bundles and tool code into site/lib/ (git-ignored)
npm run test:wallet-history # wallet history end to end, plus its page in a browser (needs Docker)
npm run test:portfolio # portfolio end to end, plus its page in a browser with real mainnet pool data (needs Docker)
npm run test:spam-filter # junk tokens hidden in the portfolio and wallet history, Show hidden, Not junk, in a browser with a pretend local chain (needs Playwright's Chromium)
npm run test:address-book # address book and address check end to end, plus its page in a browser, plus the poisoning alarm with a pretend node (needs Docker)
npm run test:wallet-connect # one wallet connection for the whole site in a browser: remembered, account switcher, Disconnect; plus the scanner's busy-node line (needs Playwright's Chromium)
npm run test:when-things-fail # what pages say when storage is blocked or full, nodes are down, a wallet never answers or the phone is too old, in a browser (needs Playwright's Chromium)
npm run test:layout   # every page in a real browser at desktop and phone width, plus the picture book page by page (needs Playwright's Chromium)
npm run mana-costs    # measure what common actions cost in Mana from recent mainnet blocks (read only)
npm run test:mana-calculator # Mana calculator end to end, plus its page in a browser (needs Docker)
npm run names:recheck # check the Nicknames contract on mainnet still answers as expected (read only)
npm run test:pay-links # pay me links end to end: real payments with a memo on a local chain, a tampering wallet caught, plus its page and QR codes for any text (needs Docker)
npm run test:split-bill # split the bill page in a browser, with a pretend node: split, who has paid, Pay my share links (needs Playwright's Chromium)
npm run test:tip-jar # tip jar page in a browser, with a pretend node: the one-line button, picking a tip, the Pay me link it opens (needs Playwright's Chromium)
npm run supporters-wall # the tip jar's supporters wall: who tipped the donate address 1 KOIN or more in the last 30 days, with @names (read only; Carl's PC runner runs it: docs/ops/data-refresh.md)
npm run test:wallet-proof # prove I own this wallet in a browser, with a stand-in Kondor: ask, sign, check, tampered proofs caught (needs Playwright's Chromium)
npm run test:names    # name lookup and @name creation end to end, plus its page (needs Docker)
npm run test:airdrop  # airdrop end to end: audit gate, batches sent on a local chain, plus its page (needs Docker)
npm run build:claims-contract # build the shared airdrop claims contract (used by test:airdrop-claims)
npm run test:airdrop-claims # airdrop claims end to end: contract, claims, end dates, plus its pages (needs Docker)
npm run token-list:discover # find token contracts on mainnet for the token list (read only)
npm run token-list:same-names # every token on chain that shares a name or borrows a famous coin's name, from chain memory, into site/token-list/same-names.json
npm run token-logos   # the open token logo list (site/token-list/logos.json + logos/) from signed token profiles (no network; --check in npm test)
npm run test:token-logos # token logos on the token list page in a browser: a signed logo on its own token only, damaged lists ignored (needs Playwright's Chromium)
npm run build:twap-contract # build the price feed test contract (used by test:twap-price)
npm run build:governance-contract # build the governance test contract (used by test:governance)
npm run build:escrow-contract # build the escrow contract (used by test:escrow and the escrow page)
npm run build:gift-contract # build the gift links contract (used by test:gift-links and the gift links page)
npm run test:gift-links # gift links end to end: make, claim, take back, expiry, attacks, a random run on a local chain, plus its page (needs Docker)
npm run test:escrow   # escrow end to end: deploy, make, take, cancel on a local chain, plus its page (needs Docker)
npm run build:token-contract # build the launch token template (used by test:token-launch and the Pages build)
npm run test:token-launch # launch token end to end: launch, real pool buys and sells with taxes, owner actions, its page (needs Docker)
npm run build:tax-splitter-contract # build the tax splitter (used by test:tax-splitter and the Pages build)
npm run test:tax-splitter # tax splitter end to end: a launch token's tax split into a staking pool, a wallet and a burn, set up paid by another wallet, the hourly limit, every way to take the tax refused (needs Docker)
npm run test:ember-rehearsal # a whole token launch in mainnet order on a local chain (token, lock, pool, splitter, liquidity, airdrop), with each step's disk/network/compute in test-results/ember-rehearsal.json (needs Docker)
npm run build:dao-contract # build the DAO voting contract (used by test:dao-voting and the DAO voting page)
npm run test:dao-voting # DAO voting end to end: set up, propose, vote, withdraw, results on a local chain, plus its page (needs Docker)
npm run build:htlc-contract # build the Koinos swap lock contract (used by test:cross-chain-swap)
npm run build:htlc-evm # build the EVM swap lock contract with the pinned Solidity compiler (used by test:cross-chain-swap)
npm run test:cross-chain-swap # cross-chain swaps end to end: a local Koinos chain and a local EVM chain, swaps both ways, refunds, attacks, plus its page (needs Docker)
npm run test:evm-fuzz  # EVM swap contract random-action stress test: thousands of random locks, claims, refunds, freezes, every coin checked (FUZZ_SEED, FUZZ_STEPS)
npm run scan:evm      # Slither static scan of the EVM swap contract (needs Python: pip install slither-analyzer, solc-select; run it before merging EVM contract changes)
npm run raffle -- lock --list entries.txt # provably fair raffle: fingerprint and start block to publish, then `draw` (read only)
npm run test:raffle   # raffle end to end: lock and draw with real blocks of a local chain, plus its page (needs Docker)
npm run test:secret-santa # Secret Santa draw on the raffle page in a browser with a pretend node: lock, wait for final blocks, one link per person, the check link (needs Playwright's Chromium)
npm run test:bracket-maker # Bracket maker on the raffle page in a browser with a pretend node: lock, wait for final blocks, byes for top seeds, ticks to a champion, the share link (needs Playwright's Chromium)
npm run build:token-lock-contract # build the token lock template (used by test:token-lock and the Pages build)
npm run test:token-lock # token lock end to end: locks, vesting, staking pools with rewards, every rule, its page (needs Docker)
npm run build:book-rewards-contract # build the picture book's reward token (BUN, FLOUR; used by test:book-rewards)
npm run test:book-rewards # book reward token end to end: set up, claims once per wallet, holders-only and capped airdrops, every refusal (needs Docker)
npm run build:book-sponsor-contract # build the picture book's Mana sponsor (and the reward token it pays claims for)
npm run book:export   # the picture book's own site (sams-koinos-book.pages.dev) into tools/book-site/out/
npm run book:forward  # (Pages build only) turn site/book/ into a page that forwards to the book's own site
npm run book:icons    # redraw the book app's PNG icons from site/book/icon.svg (needs Playwright's Chromium)
npm run test:book-app # the book as an app in a browser: install details, opens offline after one visit, Get the app, Share (needs Playwright's Chromium)
npm run test:book-sponsor # book Mana sponsor end to end: new wallets with no KOIN claim, the sponsor pays for nothing else (needs Docker)
npm run build:mana-sponsor-contract # build the Mana sponsor (Mana Station) contract (used by test:mana-sponsor and its page)
npm run test:mana-sponsor # Mana sponsor end to end: senders with a daily Mana limit, plans paid in a token, gifts, big-upload tickets, every refusal, on a local chain (needs Docker)
npm run test:mana-sponsor-page # Mana Station page when answers come late: another station, wallet, network or job picked meanwhile, a warning found by a new read (needs Playwright's Chromium)
npm run build:book-flour-contract # build FLOUR, the picture book's taxed reward token (used by test:book-flour and the book set-up page)
npm run test:book-flour # FLOUR end to end next to BUN and A Few Pools' real pool: claims, 2% taxes, runs that add the tax to the FLOUR/BUN pool with the shares locked, attacks, stress (needs Docker)
npm run build:multisig-contract # build the 2-of-3 multisig wallet (used by test:multisig and the Pages build)
npm run build:polls-contract # build the community polls contract (used by test:community-polls and the Pages build)
npm run test:community-polls # community polls end to end: set up, questions, votes, recounts, owner hand-over, two-key upgrade, its page (needs Docker)
npm run test:multisig # multisig end to end: set up, propose, approve and send, swap an owner, every rule and attack, its page (needs Docker)
npm run token-grades  # grade the next tokens for the Every token, graded list (--grade N; read only; run by hand: docs/ops/data-refresh.md)
npm run test:token-grades # Every token, graded: the grade wall page in a browser with a known list: filters, search, links, nothing read from a node (needs Playwright's Chromium)
npm run new-on-koinos # the last 30 days of new contracts and tokens from chain memory into site/new-on-koinos/new.json (no network; the Pages build runs it)
npm run pocket-signer:export # Pocket Signer's own site into tools/pocket-signer/out/
npm run test:pocket-signer # Pocket Signer's page on a phone-sized browser with a pretend node: open, check box, Cancel, Sign, Disconnect, no storage, no frames; "Use Pocket Signer" from a Koinos Tools page: share, sign, Cancel, next page, Disconnect; the fingerprint lock with a virtual fingerprint reader and the password-locked backup (needs Playwright's Chromium)
npm run test:pocket-signer-chain # Pocket Signer's sends on a local chain, its page sending there, and a Koinos Tools page's transfer signed through the link (needs Docker)
npm run test:new-on-koinos # New on Koinos: the page in a browser with a known list: days, picks, warning signs, links, nothing read from a node (needs Playwright's Chromium)
npm run this-week     # the last 7 days of the whole chain and the Koinos Fund into site/this-week/data/week.json (read only; run by hand: docs/ops/data-refresh.md)
npm run auto-post -- --week <week.json> --dry-run # the weekly Telegram and Discord post from This week on Koinos (run by hand; never a GitHub workflow)
npm run test:this-week # This week on Koinos: the page in a browser with a known week file: fund, busiest contracts, KoinDX, nothing read from a node (needs Playwright's Chromium)
npm run test:contract-safety # Contract safety check: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run official-links # rebuild site/official-links/links.json from the checked lists (no network; commit the result)
npm run test:official-links # Official links: paste a link (real, fake, unknown), project cards, reading only its own file, in a browser (needs Playwright's Chromium)
npm run test:predeploy-check # Pre-deploy checklist in a browser: code findings, a .wasm file, the upload address's Mana with a pretend node (needs Playwright's Chromium)
npm run test:glossary # Plain-word glossary: the page in a browser: search, topics, See it links, a link to one word, nothing read from a node (needs Playwright's Chromium)
npm run build:game-kit-contract # build the game kit contract (used by test:game-kit)
npm run test:game-kit # game kit end to end: set up, check-ins and streaks, scores and the top 10, badges, the seal, attacks on a local chain, plus its page (needs Docker)
npm run test:why-wont-it-send # Why won't it send? in a browser: a waiting send that clears while watching, low Mana, no node, with a pretend node (needs Playwright's Chromium)
npm run test:mana-budget # Mana budget helper in a browser with a pretend node: moves left now and a day, out of Mana and the wait, bad costs (needs Playwright's Chromium)
npm run test:fair-game-helpers # Fair game helpers in a browser with a pretend node: lock and check a move, a future block, dice that match the library (needs Playwright's Chromium)
npm run test:koinos-card # My Koinos card in a browser: make a card, open it, faked @names never shown, Pay me link, with a pretend node (needs Playwright's Chromium)
npm run test:which-wallet # Which wallet should I use? in a browser: wallet cards, the three-question picker, a shared pick link, no node read (needs Playwright's Chromium)
npm run test:get-koin # Get KOIN safely in a browser: pick a way in, its links, the traps, the address check (real, old and look-alike KOIN, typos, Ethereum), no node read (needs Playwright's Chromium)
npm run test:connect-button-kit # Connect button kit in a browser with a stand-in Kondor: connected, never answers, Cancel, refused (needs Playwright's Chromium)
npm run test:site-tour # Guided tour in a browser: every stop, Back / Next, links to live tools only, the Connect stop opens the wallet menu, nothing read or saved (needs Playwright's Chromium)
npm run test:spot-the-fake # Spot the fake in a browser: play all ten rounds, replay a seed, a missing token list, nothing read from a node (needs Playwright's Chromium)
npm run test:trivia-daily # Koinos trivia daily in a browser: a perfect five, a wrong pick, today's five and a random five, nothing read from a node (needs Playwright's Chromium)
npm run test:koin-clicker # Koin clicker daily in a browser with a fake clock: taps, an empty Mana bar, gold taps, today's best, nothing read from a node (needs Playwright's Chromium)
npm run test:streak-garden # Streak garden in a browser with a fake clock: water day by day, a rain day, a wilt, broken saved data, nothing read from a node (needs Playwright's Chromium)
npm run build:egg-hunt-contract # build the egg hunt basket contract (used by test:egg-hunt and the Pages build)
npm run test:egg-hunt # Easter egg hunt end to end: a basket on a local chain (eggs, refills, finds, shrinking rewards, caps, secret words, attacks, stress), its page finding and refilling there, hidden eggs on pages (needs Docker)
npm run egg-hunt:eggs # where this site's eggs hide, into site/egg-hunt/eggs.json (read only; run by hand: docs/ops/data-refresh.md)
npm run scam-reports -- --issues <file.json> # checked scam reports (GitHub issues labelled scam-confirmed) into site/report-scam/reports.json (no network; the Pages build runs it)
npm run test:report-scam # Report a scam: the page in a browser with a known list: search, the filled-in GitHub form link, a tampered list refused (needs Playwright's Chromium)
npm run test:starter-app # Starter app: the page in a browser: the copy-paste command, the file list, the demo opens (needs Playwright's Chromium)
npm run build:starter-app-contract # build the starter app's example contract, a guestbook (used by test:starter-app-chain)
npm run test:starter-app-chain # the starter app itself on a local chain: connect, balances, a send through the preview box, Cancel, refusals, its example contract built, uploaded and signed (needs Docker)
npm run code-cookbook # rebuild site/code-cookbook/recipes.json from tools/code-cookbook/recipes/recipes.js (no network; commit the result)
npm run test:code-cookbook # Code cookbook: every chain recipe on a local chain, then the page in a browser: groups, search, Copy (needs Docker)
npm run build:boss-raid-contract # build the boss raid contract (used by test:boss-raid)
npm run test:boss-raid # boss raid end to end: set up, hits checked against their block, slaying and new bosses, the top 10, the seal, attacks on a local chain, plus its page (needs Docker)
npm run test:word-of-the-block # Word of the block in a browser with a fake clock and a pretend node: a miss, a win, the squares, the streak, the word still being locked (needs Playwright's Chromium)
npm run test:scavenger-hunt # Chain scavenger hunt: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run search-previews # put link-preview tags in every page and write site/sitemap.xml (--check checks; `feeds` writes the RSS feeds in the Pages build)
npm run search-previews:image # redraw site/assets/share-card.png, the picture a shared link shows (needs Playwright's Chromium)
npm run test:search-previews # Found in search, nice when shared: the page in a browser, reading only its own site (needs Playwright's Chromium)
npm run test:installable-app # Install the hub as an app: manifest, offline copy (opened pages offline, No internet page, never the preview add-on), the page, in a browser (needs Playwright's Chromium)
npm run test:beach-legend # Operation Beach Legend (site/apps/beach-legend/, a workout app, not a Koinos tool) in a browser: a guided workout, reminders, install steps, opens offline (needs Playwright's Chromium)
npm run test:partner-links # Partner links: the page in a browser: every service labelled, links open safely, nothing read from outside (needs Playwright's Chromium)
npm run weekly-challenge # set or keep this week's shared goal from This week on Koinos's file into site/weekly-challenge/data/challenge.json (no network; Carl's PC runner runs it: docs/ops/data-refresh.md)
npm run test:weekly-challenge # Weekly challenge in a browser with known files and a fake clock: goal, bar, help buttons, past weeks, a missing file, nothing read from a node (needs Playwright's Chromium)
npm run test:classroom-pack # Classroom pack in a browser: three lessons, their links, Copy as text, printing one lesson, no node read (needs Playwright's Chromium)
npm run sponsor-spots -- --issues <file> # the sponsor spots file: approved bookings and which are paid, from the tip address's history (read only; run by hand: docs/ops/data-refresh.md)
npm run test:sponsor-spots # Sponsor spots in a browser: a paid week labelled Sponsored, our own projects in empty weeks, the booking page, no node read (needs Playwright's Chromium)
npm run test:got-hacked # I think I got hacked: the plan in a browser: every step in order, links filled in for an address, ticks, nothing read from outside (needs Playwright's Chromium)
npm run test:proof-of-when # Proof of when: real stamps on a local chain, then the page with a stand-in wallet (needs Docker and Playwright's Chromium)
npm run test:vortex-exploit # Vortex bridge exploit replay: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run top-tokens    # add one snapshot of every token's KOIN price to site/top-tokens/snapshots.json (read only; run by hand or a job on your own computer, never GitHub Actions)
npm run test:top-tokens # Top tokens this week: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run token-profile -- add "<link>" # list a signed token profile on the site after checking it, and rewrite the logo list (check: check every listed one; no network)
npm run test:token-profile # Token profile page: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:tax-report # Yearly tax report: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:event-decoder # Event decoder: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run big-holder-moves -- <token> [--min 1] # the token's big recent moves, sells into pools flagged (read only)
npm run test:big-holder-moves # Big holder moves: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run bug-bounty -- check # check site/bug-bounty/bounties.json (bounties are added by hand from GitHub issues; no network)
npm run test:bug-bounty # Bug bounty board: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:contract-playground # Contract playground: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:invoice-tracker # Invoice tracker: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run test:wallet-profile # Wallet profile: the page in a browser, with a pretend node (needs Playwright's Chromium)
npm run build:dao-wallet-contract # build the DAO wallet contract (used by test:dao-wallet and the Pages build)
npm run test:dao-wallet # DAO wallet end to end: set up, bond, votes, the waiting time, Pay, both caps, late flips, attack tokens on a local chain, plus its page (needs Docker)
npm run build:dig-game-contract # build The Big Dig's token (used by test:dig-game and the Pages build)
npm run dig-game      # The Big Dig on this computer: a local test chain, the token, five checkers and the shared world (needs Docker)
npm run dig-game:load -- 1000 # how many players one game server carries, on a local chain (needs Docker)
npm run test:dig-game # The Big Dig end to end: token, curve, checkers, attacks, many players and the page, on a local chain (needs Docker)
npm run test:dot-domino # Dot Domino in a browser: three rounds, a dare link both ways, Copy and Share, sound off remembered, keyboard, 320 pixels wide, nothing read from outside (needs Playwright's Chromium)
npm run test:gem-minute # Gem Minute in a browser: a whole game by touch, a dare link both ways, the keyboard, 320 pixels wide, less motion, nothing read from outside (needs Playwright's Chromium)
npm run test:think-alike # Think Alike in a browser: ten picks, a friend's answer, the result sent back, pass the phone, too slow, keyboard, 320 pixels wide, nothing read from outside (needs Playwright's Chromium)
npm run test:copy-my-shot # Copy My Shot in a browser: a shot, a dare link both ways, points, today's shot, every court, keyboard, 320 pixels wide, nothing read from outside; the same path as in Node (needs Playwright's Chromium)
npm run test:add-a-beat # Add a Beat in a browser: tap a layer, pass the song on by link, a full song, picking a song, listening and mixing, signing, undo, a phone with late sound, fever, a held pad, the saved video, sound off, and how loud every sound is (needs Playwright's Chromium)
npm run game-apps:pages # the phone-app parts of every full-screen game: tags, app details, worker, "Get the app" page (`-- --check` only looks)
npm run game-apps:android # every game's Android app file, unsigned, into tools/game-apps/out/ (`-- --try`: signed with a throwaway key, to try on a phone; `-- --for-signing`: the folder Carl signs on his PC; needs Ubuntu's Android tools)
npm run test:game-apps # games as phone apps in a browser: installable, offline, a new version taken by itself, the "Get the app" page (needs Playwright's Chromium)
```

Node 22 or newer. Run `npm ci` first (`.npmrc` disables install scripts). Pin dependencies to
exact versions. Tests use Node's built-in test runner (`node --test`), so a new test file only
needs to end in `.test.js`. Tests that need a running chain go in `tools/<id>/e2e/` and end in `.e2e.js` (so `npm test`
skips them; note that `node --test` runs every file inside a `test/` folder), use
`tools/local-chain/src/index.js` with their own project name and ports, and get an `npm run`
script (`test:<id>`): `npm run full-check` runs every one.

There is no CI (2026-12-12). Where tests run: `scripts/test-plan.js`. Before a pull request merges, run `npm test` in
the cloud workspace, and `npm run full-check` (every `test:*` script, needs Docker; `--only a,b` for the ones a change
touches) for chain, page or contract changes; say in the pull request what passed. Carl's PC runner runs every step of
`scripts/publish-steps.json` (`npm test` among them, on Windows) on each new `main` commit and publishes nothing that
fails. Nothing builds on a timer anywhere on GitHub (see SECURITY.md).

## Layout

Keep the repo organized like a professional project: **no new files at the top level** except
standard project files (README, LICENSE, CLAUDE.md, CONTRIBUTING, SECURITY, package files,
dotfiles). Everything else goes in a folder:

- `site/` website served by GitHub Pages; `site/index.html` is the hub, `site/<id>/` each tool's page,
  `site/assets/` shared styles and scripts.
- `tools/<id>/` one tool: `README.md`, `src/`, `test/` (fast tests), `e2e/` (tests on a real
  local chain), and any launcher (like a Windows `.cmd`).
- `standards/<id>/` written standards. `docs/` guides and research notes.
- `scripts/` repo helper scripts. `tests/` repo-level tests.
- Generated or downloaded files go in a git-ignored folder inside the tool (e.g.
  `tools/local-chain/local-chain-data/`), never in the repo.
- Publishing runs ONE list, `scripts/publish-steps.json` (AB-144): every contract build, then every test, then the sites. `npm run build:pages` and Carl's PC runner (site-jobs `update.mjs`) both read it; a new contract build goes there (`tests/build-pages.test.js` checks every `build:*-contract` is listed). No CI of any kind: the runner tests every new `main` commit (from GitHub) before anything is published, and the site job only publishes the exact tested commit. GitLab keeps a backup copy of `main` (Carl pushes it there too); it runs nothing.
- Apps load `site/sign-preview/v2/` (older apps `v1/`) from `koinos-tools.pages.dev` with an integrity hash: never
  move Pages to another domain, or change a released `v1/` or `v2/` file (new versions go in `v3/`). Continue must stay
  a button the pinned add-on draws, never a message from the frame (AB-141).
