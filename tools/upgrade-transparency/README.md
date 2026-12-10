# Upgrade transparency

Shows which Koinos contracts are coming or about to change, which changed lately, and who is allowed
to change them. Read only: nothing here signs or sends anything, and no key is ever used.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/upgrade-transparency/ ([`site/upgrade-transparency/`](../../site/upgrade-transparency/))
- **Standard:** [`standards/upgrade-transparency/`](../../standards/upgrade-transparency/) (`koinos-upgrade-notice/1`, `koinos-upgrade-watchlist/1`)
- **Data:** [`notices.json`](../../site/upgrade-transparency/notices.json) (announced new contracts and upgrades) and
  [`watchlist.json`](../../site/upgrade-transparency/watchlist.json) (watched contracts with their last recorded state)

## What is in here

| File | What it does |
|---|---|
| `src/upgrades.js` | No dependencies; runs in Node 22+ and in the browser. Reads a contract's fingerprint and permission flags (system call 112, `get_contract_metadata`), where a system contract name points (`get_contract_address`), the uploads in its history (with the SHA-256 of each upload's code), and an upload's block time. Compares states, says who can change a contract in plain words, follows a notice, and checks notices and watch lists (the standard's reference checker). |
| `src/recheck.js` | `npm run upgrades:recheck`: checks every watched contract on mainnet. Exits 1 when anything changed, and prints the new state to review and record. Run by hand: [docs/ops/data-refresh.md](../../docs/ops/data-refresh.md). |
| `test/` | Fast tests with a fake node (`npm test`). |
| `e2e/upgrades.e2e.js` | `npm run test:upgrades` (needs Docker): deploys and upgrades a test contract on the local test chain, checks every reader and `recheck()`, then the page in a real browser with its mainnet calls answered by the local chain. |

## Use it in your own code

```js
import { readContractState, upgradeRule, readUploads } from './upgrades.js';

const state = await readContractState('https://api.koinos.io', '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg');
// { exists: true, codeSha256: '9959…30a2', system: false, flags: { call: false, transaction: false, upload: false } }
upgradeRule(state).text; // "Whoever holds the key of this address can replace its code at any time, with no notice."
const { uploads } = await readUploads('https://api.koinos.io', address); // newest first, reverted ones left out
```

## Add a contract to the watch list

Add an entry with `"known": null` and open a pull request. The mainnet check on the pull request
fails and prints the contract's current state; check it, copy it into `known`, and push again.

## Where the ideas come from

A Few Pools (its pool contract's announce-and-wait upgrade design and its bot's upgrade watch) showed
what to watch: the fingerprint, the three permission flags and `upload_contract` operations in the
contract's history. The code here was written fresh; nothing was copied from A Few Pools.
