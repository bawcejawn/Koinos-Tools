# Verified token list and look-alikes

The real addresses of Koinos tokens and known copies, as one open JSON file, plus code that reads
and checks it.

- **Page for people:** https://koinos-tools.pages.dev/token-list/ (check any token, with try-it examples)
- **The list:** [`site/token-list/mainnet.json`](../../site/token-list/mainnet.json), served at
  https://koinos-tools.pages.dev/token-list/mainnet.json
- **The standard (file format and rules for apps):** [`standards/token-list/`](../../standards/token-list/)
- **Code:** [`src/token-list.js`](src/token-list.js), one ES module with no dependencies, for Node and browsers.

## Use it from your own code

```js
import { checkToken, search, readTokenInfo } from './token-list.js';
const list = await (await fetch('https://koinos-tools.pages.dev/token-list/mainnet.json')).json();

// A token your app is about to show or trade: match by address, warn on copied names.
const info = await readTokenInfo('https://api.koinos.io', address); // { symbol, name, decimals }, read only
const { status, real } = checkToken(list, { address, symbol: info.symbol });
// 'verified' | 'known-lookalike' | 'lookalike' (copies a verified name; real = the real token) | 'unknown'
```

`search(list, text)` answers what a person typed (symbol, name or address), and `validateList(list)`
checks a list against the standard. `look(symbol)` gives the "reads the same" form of a symbol.

## Tiers: every token found, not only one exchange's

Each token has a tier that says how much is known: **verified** (a public source names the
address), **known code** (found on chain, runs exactly a checked token code such as the KoinCity
template) or **unreviewed** (found on chain, only its symbol, name and decimals read). See the
[standard](../../standards/token-list/README.md#tiers) for what each tier does and does not mean.

- `npm run token-list:discover -- --out found.json` reads every token in every KoinDX pool and
  every KoinCity stake pool from mainnet, slowly (public nodes answer HTTP 429 when read too fast).
  READ ONLY.
- `node tools/token-list/src/merge-found.js found.json` adds what it found to the list in the right
  tier; copies of verified names become look-alikes. Review the diff before committing.
- `node tools/token-list/src/scan-probe.js` measures what a scan of every block would cost (a few
  sample reads). Measured 2026-12-05: 41.6 million blocks, about 42 GB and 76 hours of reads one
  at a time on a public node, which is why the full scan runs on a node you own (below).

## Whole-chain contract scan (from your own node)

Every contract ever uploaded to Koinos, found by reading every block from a node you already run.
The result, `contract-index.json` (standard `koinos-contract-index/1`), lists each contract's
address, first upload (block and transaction), number of uploads, code fingerprint (sha256) and,
when it answers like a token, its symbol, name and decimals. The token list, source verification
and upgrade transparency all use it.

**READ ONLY, enforced:** [`src/chain-scan.js`](src/chain-scan.js) refuses every node method except
`chain.get_chain_id`, `chain.get_head_info`, `block_store.get_blocks_by_height`,
`chain.read_contract` and `chain.invoke_system_call` with `get_contract_metadata`. No key, nothing
signed or sent, no node settings or containers touched. It stops unless the node is on mainnet.
**Resumable:** progress is saved after every round of blocks; Ctrl+C and run again to carry on.

On Windows, paste this one line into PowerShell (8080 is the node's JSON-RPC port):

```powershell
$c='d566160dac7cc723cf55cd90bad97d937b42ac2c'; $s=irm ('https://gitlab.com/api/v4/projects/90164035/repository/files/tools%2Ftoken-list%2Fscan.ps1/raw?ref='+$c); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '2952c82f2c4b613ddbc63e616e547bf63c69235638396f1a5bda341f54fdc837') { throw 'This is not the pinned scan.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '0a9c2599643f004f63117cc36b73c7771d4210014b8e5516a70ffaa536ed0d71' -Port 8080
```

It installs Node.js if needed, downloads this repo to `%USERPROFILE%\Koinos-Tools-Scan`, keeps
progress in `%USERPROFILE%\Koinos-Tools-Scan-Data`, and at the end opens a GitHub issue page plus
the folder with `contract-index.json.gz` selected, to drag into the comment box. Add `-CheckOnly`
to only check the node. Elsewhere: `npm run contract-scan -- --node http://127.0.0.1:8080`
(options `--out`, `--batch 100`, `--parallel 8`, `--to <height>`).

## Same name, different token (whole chain)

`site/token-list/same-names.json` (standard `koinos-same-names/1`) lists every name two or more Koinos tokens
share, and every token named after a famous coin from another chain, built from
[chain memory](../chain-memory/) by `npm run token-list:same-names` (`src/same-names.js`). Give it to
`checkToken()` as `list.sameNames` to get its warnings; a token called ETH, USDT or USDC then counts as a
look-alike of vETH, vUSDT or vUSDC. The wallet scanner's `loadSiteFiles()` reads it for you. The Pages build
rebuilds it every hour from the refreshed chain memory.

## Token logos (item 87)

- [`site/token-list/logos.json`](../../site/token-list/logos.json), served at
  https://koinos-tools.pages.dev/token-list/logos.json, lists every token with a logo: its address, file
  (`logos/<address>.png|jpg|webp`), type, size and SHA-256. Read it with [`src/logo-list.js`](src/logo-list.js)
  (`logoMap(list).get(address)`), no dependencies.
- A logo gets in only from a [token profile](../token-profile/) signed by the token's own address.
  `npm run token-profile -- add "<link>"` adds the profile and rewrites the logo list; `npm run token-logos` rewrites
  it by hand, and `npm run token-logos -- --check` (run by `npm test`) fails when the files don't match the profiles.
- `npm run test:token-logos`: the token list page in a browser shows a logo only on its own token.

## Keeping the list right

- `npm run token-list:recheck` reads every listed token's symbol, decimals and code fingerprint
  from Koinos mainnet and compares them with the list. It is **read only**: no key, nothing signed or sent.
- The **Token list mainnet check** GitHub workflow runs it on every pull request that changes the
  list, every Monday, and on demand.
- `npm test` checks the list's format, its sources, that no two verified symbols read the same,
  and the page. `npm run test:token-list` (needs Docker) tests the chain reader on the local test
  chain and the page in a real browser, with the page's mainnet calls answered by the local chain.

## Where the entries came from

- [KoinDX token list](https://github.com/koindx/token-list) (MIT) at commit `70b58cd`: the 32
  KoinDX-listed tokens (KOIN and VHP there are named `koin` and `vhp`; their addresses come from
  koilib 10.0.0's docs and the allowance checker).
- A Few Pools' official token list (`js/official-tokens.js` at commit `d85bee9`): the Ethereum
  twins, RLE, and the five known look-alikes. Carl, its author, released these parts under MIT
  for this repo, along with the look-alike reading rules from `js/token-safety.js`.
- App links: the token's own bridge or app where one exists, and the public exchanges that list it.
