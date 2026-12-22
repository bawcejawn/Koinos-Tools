# Starter kit for new tools

One command starts a new Koinos Tools tool from pieces that already follow every rule of this repo:
the page layout, the safety rules, the shared wallet spot, read-only chain reads, tests. A new
tool made with it passes the guard tests from its first run; the only test that fails lists the spots
a person still has to write (`TODO(new-tool)`).

## Use it

```sh
# 1. Not on the roadmap yet? Add it as planned, at the end:
npm run new-tool -- plan token-alerts --name "Token alerts" --icon 🔔 --tagline "Know when a token moves" --category wallet --summary "Tells you when ..."

# 2. Build it (a read-only page), or with --type app (a page where people sign):
npm run new-tool -- token-alerts
npm run new-tool -- token-alerts --type app --chapter market --topic pay

# See what it would change first:
npm run new-tool -- token-alerts --dry-run
```

Then fill in every `TODO(new-tool)` (`npm test` lists them), run `npm test` and
`npm run test:token-alerts`, and look at the page with `npm run serve`.

## What it makes

| File | What it is |
| --- | --- |
| `site/<id>/index.html` | The page: header with the tool's icon and tagline, What it is / Why it matters cards, numbered steps, the tool, a Code example, More details, the shared footer. CSP, `wallet.js`, network under Advanced. App pages: one app card with a `#where` line and three step cards (Connect Kondor, fill in, Check before you sign), loaded with the step guide. |
| `site/<id>/app.js` | Viewer: reads through `createReader`, shows the result with `report()` from `site/assets/viewer.js`, plain errors from `site/assets/errors.js`, `?address=` and `?network=local` links. App: connects Kondor, shows the check box from `describeAction`; signing is a TODO. |
| `tools/<id>/src/<id>.js` | The tool's own logic (pure, tested in Node, used by the page). |
| `tools/<id>/test/` | Unit tests and the page's safety test (text only, no key fields, exact scripts, read only). |
| `tools/<id>/e2e/<id>.e2e.js` | The page in Chromium against a pretend node (and a stand-in Kondor for app pages). |
| `tools/<id>/README.md`, `docs/research/<id>.md` | How it works; what already exists in the community. |
| Edits | `site/tools.json` and the README row (live, with links), `package.json` (`test:<id>`), `CLAUDE.md` command list, `TOOL_SOURCES`, `docs/README.md`, a book page in `site/book/chapters.js`, `ACTION_PAGES` for app pages, a line of plain search words in `site/assets/search.js` (add the words people would type), a menu section in `site/assets/topics.js` (`--topic`, default the group's first), and `scripts/site-map.js` when the repo has it. |

## Shared pieces

- `src/chain-read.js`: the read-only Koinos client for Node and the browser. `createReader({ network })` gives
  `call`, `headInfo`, `chainId`, `accountRc`, `readContract`, `balanceOf`, `contractCode` (the code an address runs now and its upload switches: `chain.invoke_system_call` is allowed only for the read-only ids in `READ_SYSTEM_CALLS`); plus `addressBytes` (checksum),
  `bytesToBase64url` (with the padding nodes need), `readFields` / `uint64Of` / `bytesField` / `uint64Field`
  (just enough protobuf), and exact `formatUnits` / `parseUnits`. Only `READ_METHODS` can be called.
- `testing/pretend-node.js`: `pretendNode(page, { site, answers })` answers a page's JSON-RPC calls in a
  Playwright test and blocks every other request; `watchPage(page)` collects errors and dialogs.

## Tests

- `npm test`: the client (`test/chain-read.test.js`) and the generator on a copy of the files it changes
  (`test/new-tool.test.js`), plus `tests/new-tool-todos.test.js` for the whole repo.
- `npm run test:kit` (Playwright's Chromium): on a full copy of the repo, plans and builds one read-only and
  one app tool, checks `npm test` fails only on their TODO list, fills it in, checks `npm test` passes,
  then runs both new pages' browser tests.
