# Wallet safety scanner

One check for any Koinos address: risky allowances, look-alike tokens, and contracts nobody has
checked or that can be changed at any time. Each finding says, in plain words, what it means and
what to do. Read only: nothing here signs or sends anything, and no key is ever used.

- **Page:** https://koinos-tools.pages.dev/wallet-scanner/ ([`site/wallet-scanner/`](../../site/wallet-scanner/))

## What it checks

| Check | How | Red (fix now) | Amber (look at it) | Grey / green |
|---|---|---|---|---|
| Allowances given | KCS-4 `get_allowances` on KOIN, VHP, every token the wallet approved in its history, and any token typed in | Unlimited to a plain wallet or to a contract nobody checked | A set amount to those; unlimited to a known app | A set amount to a known app |
| Who each spender is | `get_contract_metadata` (system call 112), the [watch list](../../site/upgrade-transparency/watchlist.json), the [token list](../../site/token-list/mainnet.json), [source records](../../site/source-verification/records/index.json), KoinDX and Trade Koinos | | | Says when one key can replace its code at any time |
| Tokens held | `balance_of`, matched **by address** with the [verified token list](../token-list/) | A known copy, or a symbol that reads like a verified one (`KOlN`, Cyrillic letters…) | | Unreviewed tokens (info), verified tokens (green) |
| Contracts used | Contracts called in transactions the wallet sent | | Upgraded after its source was verified; a watched contract changed with no notice | Unknown contracts, summed up in one line |
| The address itself | `get_contract_metadata` | | | Says if it is a contract, and who may change it |
| Same code as a reported scam (item 74) | The code fingerprint of each spender, token and contract used, from the [code audit](../../site/known-contracts/code-audit.json), matched with the code of [checked scam reports](../../site/report-scam/) | A spender running it | A token held or contract used running it | Never for a known project's code or a common template (more than 25 contracts run it) |
| What could not be checked | | | A failed read, or a node with no wallet history | Only the newest 1,000 history entries were read |

A failed read is never shown as "fine": the answer then says what could not be checked.

## What is in here

| File | What it does |
|---|---|
| `src/scanner.js` | No dependencies; runs in Node 22+ and in the browser. Plain JSON-RPC read calls only (`READ_METHODS`), so the page needs no koilib and no `'unsafe-eval'`. Reuses `tools/upgrade-transparency` (fingerprint, flags, plain-word rules) and `tools/token-list` (look-alike check). |
| `test/` | Fast tests with a pretend node (`npm test`). |
| `e2e/wallet-scanner.e2e.js` | `npm run test:wallet-scanner` (needs Docker): a local chain with an unknown contract and a plain wallet holding allowances, and a copy of the test token; checks the reads against koilib, then the page in a real browser. |

## Use it in your own code

```js
import { loadSiteFiles, scanWallet } from './scanner.js';

const { files, notes } = await loadSiteFiles(); // token list, source records, watch list from this site
const report = await scanWallet({ url: 'https://api.koinos.io', owner: '1...', files, notes });
report.verdict; // { level: 'danger' | 'warning' | 'ok', text }
for (const f of report.findings) console.log(f.level, f.title, f.detail);
```

`reachableNode([url, backupUrl])` gives the first node that answers (use that ONE node for the whole scan, so two
nodes' answers are never mixed). `describeSpender(address, contract, knowledge)` says in a few words who may spend
(a known app, an unknown contract, a plain wallet, a reported scam); the allowance checker shows it on each line.

The page scans by itself when the address is in the link (`?address=1...`): it only reads public data.

`network: 'test'` scans a test chain (it refuses mainnet); the mainnet lists are then not used,
since addresses differ between chains.

## Where the ideas come from

The [allowance checker](../allowances/) (same KCS-4 reads, here without koilib), revoke.cash and
wallet scanners on other chains (approvals first, unlimited worst), and Knode Games' trust page
(code fingerprints, who can change what, notice before changes). Knode Games' code is not used.
