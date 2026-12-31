# Contract source verification

See whether the code a Koinos contract runs was built from public source code.

- **Website:** https://koinos-tools.pages.dev/source-verification/
- **Standard:** [`standards/source-verification/`](../../standards/source-verification/) (the record format)
- **Records:** [`site/source-verification/records/`](../../site/source-verification/records/), published on the website
- **Code:** [`src/verify.js`](src/verify.js) (Node and browser), [`src/node/rebuild.js`](src/node/rebuild.js)
  and [`src/node/cli.js`](src/node/cli.js) (Node only)

## How it works

1. The chain gives every contract's **code fingerprint**: the SHA-256 of the exact `.wasm` it runs
   (system call `get_contract_metadata`, read with koilib's `invokeGetContractMetadata`).
2. A **record** names a public commit, a Docker image pinned by digest, and the install and build
   commands. Records live in `site/source-verification/records/<fingerprint>.json`.
3. Anyone can rebuild every record from scratch in Docker (`npm run verify-source -- rebuild-all`, by hand: it downloads
   the public sources, so it never runs by itself, audit AB-144) and
   fails if any fingerprint differs. So every published record is proven.
4. The page (and `checkContract`) reads a contract's fingerprint and looks for a record with
   exactly that fingerprint: **verified**, **not verified**, or **code changed** (the address was
   listed in a record's `deployments`, but runs other code now).
5. A record may link the contract's own app, a demo mode of it, and the project's live website
   (`app.url`, `app.demo`, `app.site`), so people can see what a contract does. The page also lists every verified contract with its app.

Read only: nothing here signs or sends a transaction, or asks for a key.

## Command line

Needs Node.js 22+ (and Docker plus git for `rebuild`). In the Koinos-Tools folder:

```sh
npm run verify-source -- hash path/to/contract.wasm     # fingerprint of a file
npm run verify-source -- check 1ABC...                  # is this mainnet contract verified? (reads api.koinos.io)
npm run verify-source -- check 1ABC... --node https://other.node
npm run verify-source -- rebuild <fingerprint>          # rebuild one published record
npm run verify-source -- rebuild my-record.json         # rebuild your own record before you send it
npm run verify-source -- rebuild-all                    # rebuild every published record (by hand, in Docker)
npm run verify-source -- index                          # rewrite records/index.json after adding a record
```

## Use it from your own code

```js
import { TimeoutProvider } from '../koilib-fixes/src/index.js';
import { checkContract, registry } from './src/verify.js';

const provider = new TimeoutProvider(['https://api.koinos.io']);
const result = await checkContract({ provider, address, records: registry() });
// result.status: 'verified' | 'not-verified' | 'changed' | 'not-a-contract'
// result.codeSha256, result.record (when verified), result.earlier (when changed)
```

### `src/verify.js` (Node and browser)

| Export | What it does |
|---|---|
| `checkContract({ provider, address, records, network })` | The whole check for one contract (see above). `network` is `'mainnet'` (default) or `'test'`; "changed" is only reported for mainnet. A verified result has `knownDeployment`: true only when the record lists this mainnet address. Anyone can deploy a copy of public code, so the page shows a record's app links only then. |
| `readCodeInfo(provider, address)` | `{ codeSha256, system, authorizes }`, or `null` for an address with no contract. A node error is thrown, never read as "no contract". |
| `normalizeCodeHash(value)` | Any fingerprint form (`0x1220…`, `1220…`, plain hex, base64 or base64url multihash) to 64 hex characters, or `null`. |
| `sha256Hex(bytes)` | SHA-256 of a file's bytes (Web Crypto), refusing files bigger than `MAX_WASM_BYTES`. |
| `looksLikeWasm(bytes)` | True when the bytes start like a `.wasm` file. |
| `recordProblems(record)`, `assertRecord(record)` | Check a record against the standard (a list of problems, or throw). |
| `registry(baseUrl, { fetchImpl })` | Reads records from a website folder: `record(fingerprint)` (or `null`), `index()`. Damaged records are refused. Default: `REGISTRY_URL`. |
| `buildIndex(records)`, `indexProblems(index)` | Make and check `index.json`. |
| `isWebLink(text)` | True for a plain `https://` address (no user name, password or port); used for `app` links. |
| `hasEdits(record)` | True when the code is the public source plus a small change written in the record (`source.edits`). Show the change, and never say it matches the public source alone. |
| `sourceLinks(record)` | GitHub links to the exact commit and build folder. |
| `rebuildCommand(fingerprint)` | The command line that rebuilds a published record. |
| `STANDARD`, `REGISTRY_URL`, `MAX_WASM_BYTES` | Constants. (`MAINNET_CHAIN_ID` and `isAddress` are passed through from the allowance checker.) |

### `src/node/rebuild.js` and `src/node/cli.js` (Node only)

| Export | What it does |
|---|---|
| `applyEdits(record, srcDir)` | Makes the record's `source.edits` in the downloaded source; stops when a text is not in its file exactly once. |
| `rebuild(record, { workDir })` | Downloads the exact commit, removes any committed copy of the output, runs install and build in Docker, and returns `{ match, expected, actual, bytes }`. |
| `fetchSource(record, dir)` | Git: fetch exactly that commit and check it. |
| `dockerArgs(record, srcDir, command)` | The `docker run` arguments for one step (exported so tests check the safety options). |
| `readOutput(record, srcDir)` | Reads the built `.wasm`, refusing links outside the source folder, folders and huge files. |
| `safeCaFile(path)` | True when a certificate file holds certificates and nothing private (only then is it shared with a build). |
| `run(file, args)` | Runs a program with a list of arguments, never through a shell, with a time limit. |
| `LIMITS` | Time, memory and process limits. |
| `main(argv)` | The command line above. |
| `loadRecords(dir)`, `localRegistry(dir)`, `RECORDS_DIR`, `MAINNET_NODE` | The records in this repo, the same interface as `registry()`. |

## Safety

- Someone else's build commands only run inside a throwaway Docker container: only the source
  folder is shared, no extra rights (`--cap-drop ALL`, `no-new-privileges`), memory and process
  limits, no shell (each command is a list of words, checked against a short list of allowed
  characters). The image must be pinned by digest. Builds may use the network, because Koinos
  builds download the protobuf compiler; that also means they could reach network services
  running on your computer (on Windows and Mac, through `host.docker.internal`). They cannot read
  any of your files except the downloaded source. Stop other local services, or rebuild on another computer, if
  that matters to you.
- Git downloads only commits that are on a branch or tag of the named repository (GitHub also
  serves commits that exist only in a fork through the main address; those are refused), never asks
  for a password, and checks out symbolic links as plain files.
- Verified code is not the same as the original contract: anyone can deploy a copy. The page says
  "Verified" with the record's app links only for an address the record lists in `deployments`;
  for any other address it says "Verified code: the same code as …" and warns that it may be a copy.
- Behind a company proxy, the certificate in `NODE_EXTRA_CA_CERTS` is shared with the container,
  read only, and only if the file holds certificates and no private key.
- A record is trusted only for the exact fingerprint in its file name, and only when it passes the
  standard's checks. A `.wasm` committed in the source never counts as built: it is deleted first.
- The page shows names and text from records with `textContent` only. Source links go only to
  `https://github.com`; a record's app, demo and website links must be plain `https://` addresses, and the page
  shows their site name next to them.

## Tests

- `npm test` runs the fast tests in `test/` (fake node, fake Docker, real git on a tiny repository).
  It also checks every published record and that `index.json` matches them.
- `npm run test:source-verification` (needs Docker and git) starts a local chain, checks the
  fingerprints the chain gives for KOIN, TKN and the `get_contract_metadata` contract, rebuilds a tiny
  contract from a git repository in Docker, deploys it, checks it is verified, upgrades it and checks
  it is reported as changed, then drives the page in a real browser (Chromium).
- `rebuild-all` rebuilds every published record (by hand only, since it downloads sources).

## The first records, and what we found

- **A Few Pools roadmap votes contract** (`c665d3ec…`): rebuilt from its public source to the same
  fingerprint. It points to Carl's public A-Few-Pools repository; no code was copied. Its license is
  source-available, not open source (`LicenseRef-AFewPools-SourceAvailable`).
- **Koinos Box KCS-4 token** (`@koinosbox/contracts` 3.0.0, the local chain's TKN): its source at the
  published commit (`bf4a4e7`), with its lock file, builds to `9b109a96…`, not the published
  `9d4881d2…` (615 bytes smaller). So it is **not** verified. The published file was probably built with
  other dependency versions. Not listed.
- **`get_contract_metadata` system contract** on mainnet (`7e4192b4…`): the governance proposal says
  it builds from commit `9e1437` with koinos-sdk-as-cli v0.1.16, but does not name the repository.
  Not listed until someone finds it and the rebuild matches.

## Prior art

See the [standard](../../standards/source-verification/README.md#prior-art): Sourcify and Etherscan on
Ethereum, `cosmwasm-verify`, `cargo contract verify`, and Koinos Box's fingerprint scripts. We found no
shared list of verified contracts for Koinos.
