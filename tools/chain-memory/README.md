# Chain memory

Every contract ever uploaded to Koinos, as small open files: the code each one runs, which
contracts share that code, their tokens and their upgrade history, labelled with what this repo
knows (the [token list](../token-list/) and the [source verification records](../source-verification/)).

- **Page:** https://bawcejawn.github.io/Koinos-Tools/chain-memory/
- **Files:** [`site/chain-memory/`](../../site/chain-memory/), served at
  `https://bawcejawn.github.io/Koinos-Tools/chain-memory/<file>`
- **Built by:** [`src/build.js`](src/build.js), no dependencies, no network, same input = same output.
- **Source data:** a whole-chain scan, read from a Koinos node with read-only calls by
  [`tools/token-list/src/chain-scan.js`](../token-list/src/chain-scan.js)
  ([how to run it](../token-list/README.md#whole-chain-contract-scan-from-your-own-node)).

## The files

| File | What is in it |
|---|---|
| `summary.json` | Counts, the 10 largest code families, uploads per million blocks. Small: read this first. |
| `contracts.json` | Every contract (fields below). |
| `families.json` | Contracts grouped by the exact code they run now, largest group first: `codeSha256`, `name`, `sourceVerified`, `size`, `tokens`, `contracts` (addresses). |
| `tokens.csv` | Every contract that answers like a token, for spreadsheets. |
| `contract-index.json` | The raw scan (`koinos-contract-index/1`) everything else is built from. |

All JSON files carry `standard` (`koinos-chain-memory/1`), `chainId` (Koinos mainnet) and
`scannedTo` (the last block height read).

### A contract in `contracts.json`

| Field | Meaning |
|---|---|
| `address` | The contract's address. |
| `label` | A name for it: the token list's name, else the token's own name, else the name of its code (template or verified source), else `null`. |
| `firstUpload` | `{ height, tx }`: the block and transaction of its first upload. |
| `uploads` | How many times code was uploaded to this address. |
| `upgraded` | `true` if the code changed between uploads, `false` if not, `null` if unknown. |
| `codeSha256` | Fingerprint (sha256) of the code it runs now; `null` if no code now. |
| `codeFamily` | `{ size, name, sourceVerified }`: how many contracts run this exact code, its name if known, and whether its source was rebuilt and matched. |
| `token` | `{ symbol, name, decimals }` read from the contract, or `null` if it does not answer like a token. Anyone's text: show it as text, never as HTML. |
| `tokenList` | `{ tier }` from the token list (`verified`, `known-code`, `unreviewed`, or `lookalike` with `looksLike`), or `null` if not listed. |
| `overrides` | Permission overrides turned on by the newest upload: `call_contract`, `transaction_application`, `upload_contract`. Each lets the contract's own code decide that thing; `upload_contract` means its code decides who may upgrade it. |
| `abiOnChain` | Whether the newest upload included an ABI. |
| `history` | Every upload, oldest first: `{ height, tx, codeSha256, abi, overrides }`. |

## Using it from Claude Code (or any AI assistant)

The files are in this repo, so a Claude Code session in a clone can read them directly. Useful asks:

- "Use `site/chain-memory/contracts.json` to list tokens that are not in `site/token-list/mainnet.json`."
- "Which code families in `site/chain-memory/families.json` have more than 10 contracts and no name? Show their largest token."
- "Which contracts in `site/chain-memory/contracts.json` changed code in the last million blocks?"
- "Is `<address>` in chain memory? What code does it run and what else runs it?"

From outside the repo, fetch `https://bawcejawn.github.io/Koinos-Tools/chain-memory/summary.json`
first, then the bigger files only when needed.

Rules that stay true for every answer built on this data: it records what is on the chain, it is
not a review; match by address, never by symbol; token names are anyone's text.

## Updating it

```sh
node tools/chain-memory/src/build.js path/to/contract-index.json.gz   # import a new scan, then rebuild
node tools/chain-memory/src/build.js                                 # rebuild after the token list or records change
```

`npm test` fails if the published files no longer match their scan and the repo's knowledge, so
rebuild after changing the token list or adding a source verification record.

## Tests

- `test/build.test.js`: validation, families, labels, upgrade history, CSV safety, stable output,
  the scanner's real output, the page's search.
- `e2e/page.e2e.js` (`npm run test:chain-memory`): the page in a real browser with made-up data,
  and before the first scan.
