# Contract ABI registry (koinos-abi-registry/1 and koinos-abi-index/1)

An open, machine-readable list of Koinos contract ABIs, so any wallet, explorer or tool can turn a
contract call (`entry_point` + `args` bytes) into a function name and readable arguments.

- Page: <https://koinos-tools.pages.dev/abi-registry/>
- Registry file: [`site/abi-registry/registry.json`](../../site/abi-registry/registry.json), served at
  `https://koinos-tools.pages.dev/abi-registry/registry.json`
- ABI files: [`site/abi-registry/abis/`](../../site/abi-registry/abis/), one per ABI
- Code: [`tools/abi-registry/`](../../tools/abi-registry/)

## Where an ABI can come from

| Order | Source | Trust |
|---|---|---|
| 1 | This registry (`contracts` list) | Copied from public source code at a fixed commit; `npm run abi-registry:recheck` calls each contract's read-only functions on mainnet to confirm the ABI fits the code there. |
| 2 | The [token list](../token-list/): a token there gets the shared `kcs4` ABI | The token answered as a KCS-4 token. A token without some function (for example `mint`) refuses that call. |
| 3 | The chain: the ABI the uploader attached to `upload_contract`, kept by the node's `contract_meta_store` service (`contract_meta_store.get_contract_meta`) | **Unchecked.** Anyone can attach any ABI. Show it, but say it is unchecked. |

Apps should use the first that exists, and may compare it with the chain's (the page does).

## The ABI format

Each file in `abis/` is a JSON ABI in the form [koilib](https://github.com/joticajulian/koilib) reads
directly (`new Contract({ id, abi, provider })`):

```json
{
 "methods": {
  "transfer": {
   "argument": "koinos.standards.kcs4.transfer_arguments",
   "return": "koinos.standards.kcs4.transfer_result",
   "entry_point": 670398154,
   "read_only": false,
   "description": "Transfers the token"
  }
 },
 "events": { "token.transfer_event": { "type": "koinos.standards.kcs4.transfer_event" } },
 "types": "<base64 protobuf FileDescriptorSet>"
}
```

- `entry_point` is a whole number. Older Koinos ABIs write `"entry-point": "0x27f576ca"` and
  `"read-only"`; `normalizeAbi()` turns those into this form, and the registry only stores this form.
- Types are either `types` (base64 protobuf descriptor, as the official contracts publish) or
  `koilib_types` (protobufjs JSON).
- Limits (also for ABIs read from the chain): 512 KB, 300 methods, 300 events, descriptions cut to
  500 characters, method and type names limited to plain identifiers.

## registry.json (koinos-abi-registry/1)

| Field | Meaning |
|---|---|
| `standard` | `koinos-abi-registry/1` |
| `network`, `chainId` | `mainnet` and the mainnet chain id |
| `updated` | Date of the last change |
| `abis[]` | `id` (lowercase, dashes), `name`, `kind` (`contract` or `standard`), `file` (`abis/<id>.json`), `source` { `url` (a GitHub file at a 40-character commit, or an npm package at an exact version), `license`, `author` }, optional `note` |
| `contracts[]` | `address`, `name`, `abi` (an `abis[].id`), `probe` (read-only functions the weekly mainnet check calls with empty arguments), `checked` (date or null) |

`kind: standard` ABIs fit many contracts (every KCS-4 token, every price feed). Contracts are listed
only when someone has checked that the ABI fits that address.

## abi-index.json (koinos-abi-index/1): chain memory

Made by `npm run abi-registry -- from-index` from the whole-chain contract index
(`koinos-contract-index/1`, made by `npm run contract-scan`). It records, for every contract ever
uploaded, which ABI fits it:

```json
{
 "standard": "koinos-abi-index/1",
 "chainId": "...",
 "fromIndex": { "standard": "koinos-contract-index/1", "scannedTo": 12345678, "generatedAt": "..." },
 "generatedAt": "...",
 "abis": { "<sha256>": { "file": "abis/<sha256>.json", "methods": ["name", "transfer"], "contracts": 12 } },
 "contracts": [
  { "address": "1...", "codeSha256": "...", "chainAbi": "<sha256>", "known": { "from": "registry", "abi": "koin", "name": "KOIN token" } }
 ]
}
```

- Each distinct ABI found on chain is stored once, named by the sha256 of its canonical JSON (keys
  sorted), so copies of the same contract share one file.
- `chainAbi` is unchecked; `known` is from the registry or the token list.
- `badAbi` says something was attached but is not a usable ABI; `error` means the node did not
  answer for that contract (a rerun asks again).

## Adding a contract

1. Find its ABI in public source code. Clean it: `npm run abi-registry -- normalize path/to/file.abi > site/abi-registry/abis/<id>.json`.
2. Add an `abis` entry with the source link at a fixed commit, and a `contracts` entry with 1 to 4
   read-only `probe` functions.
3. Open a pull request. `npm test` checks the files, and `npm run abi-registry:recheck` calls the probes on mainnet.
