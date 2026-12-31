# Koinos contract source verification records (`koinos-source-verification/1`)

An open format that links the code a Koinos contract runs to the public source it was built from,
with everything needed to build it again. Anyone (a wallet, an explorer, a dapp) may read these
records and use the format. MIT licensed.

## The idea in one paragraph

Every contract's code has a **fingerprint**: the SHA-256 of the exact `.wasm` program uploaded
to the chain. The chain gives it to anyone through the system call `get_contract_metadata`
(in koilib: `provider.invokeGetContractMetadata(address)`, which returns `0x1220` + the fingerprint).
A **record** says: "this commit of this public repository, built in this exact Docker image with
these commands, makes a program with this fingerprint." When someone rebuilds it and gets the same
fingerprint, the record is proven. A contract is **verified** when the fingerprint it runs now has
a proven record.

## What "verified" means, and what it does not

- Verified means only that the source, built as the record says, makes exactly the code the
  contract runs **now**. It is about the code running right now: most contracts can be replaced by
  their owner, so check again later.
- It does **not** mean the code is safe, audited or honest. It means you can read what it does.
- It is about code, not about who deployed it. Anyone can deploy a copy of public code at a new
  address. A reader should call an address "the" contract of a record (and show the record's app
  links for it) only if the record lists that address in `deployments`; for any other address, say
  "the same code as …" and warn that it may be a copy.
- Not verified means nobody has published a proven record for that code. A build that is
  "almost the same" is not verified: one different byte is a different program.

## The record

One JSON file per program, named `<codeSha256>.json`.

```json
{
  "standard": "koinos-source-verification/1",
  "codeSha256": "c665d3ec2d9a30de4237e302a4fd7a60ca73b9ef20055c394a63b3fa466d2cbe",
  "name": "A Few Pools roadmap votes contract",
  "description": "One thumbs up or down per wallet per roadmap item, changeable; totals readable by anyone.",
  "license": "LicenseRef-AFewPools-SourceAvailable",
  "source": {
    "repo": "https://github.com/bawcejawn/A-Few-Pools",
    "commit": "d51d18c8e519954113c8756def383c70dd1659f0"
  },
  "build": {
    "image": "node:20.18.1-bookworm@sha256:968ca0550acc7589a8b1324401ec6e39ace53b2c82d2aed3a278e9ff491c2b1c",
    "workdir": "contracts/votes",
    "install": [["npm", "ci", "--no-audit", "--no-fund"], ["node", "scripts/fix-stdin.cjs"], ["yarn", "protoc", "--version"]],
    "command": ["npm", "run", "build"],
    "output": "contracts/votes/build/release/votes.wasm"
  },
  "app": { "url": "https://afewpools.com/roadmap.html", "site": "https://afewpools.com/" },
  "deployments": []
}
```

| Field | Required | Meaning |
|---|---|---|
| `standard` | yes | Always `koinos-source-verification/1`. |
| `codeSha256` | yes | The fingerprint: SHA-256 of the `.wasm`, 64 lowercase hex characters (without the `1220` multihash prefix). |
| `name` | yes | A short name, up to 80 characters. Shown as plain text. |
| `description` | no | What the contract does, up to 300 characters. |
| `license` | yes | The source's license, as an SPDX identifier (`MIT`, `Apache-2.0`, `LicenseRef-...`). |
| `source.repo` | yes | `https://github.com/<owner>/<repo>`. Public. |
| `source.commit` | yes | The full 40-character commit id. Never a branch or tag: those can move. |
| `source.edits` | no | Small exact changes to the public source, when that source alone does not build this code (see below): 1 to 5 of `{ "file", "find", "replace" }`. |
| `build.image` | yes | The Docker image every command runs in, pinned by digest: `name:tag@sha256:<64 hex>`. Docker Hub or `ghcr.io`. |
| `build.workdir` | yes | The folder (inside the repository) the commands run in, or `.`. |
| `build.install` | yes | 1 to 5 commands that download and prepare dependencies. Each command is a list of words. |
| `build.command` | yes | The one command that builds the contract. |
| `build.output` | yes | The `.wasm` it makes, as a path from the repository's top folder. |
| `app.url` | no | The contract's own app (dapp), an `https://` address, so people can see what it does. |
| `app.demo` | no | A demo mode of that app that works without a wallet or real funds, an `https://` address. |
| `app.site` | no | The project's live website (its home page), an `https://` address. |
| `deployments` | no | Mainnet addresses known to run this code: `[{ "network": "mainnet", "address": "1..." }]`. Lets a reader say "this contract was verified, but its code has changed since". |

### When the public source is almost it

Sometimes a project puts a small change on the chain and does not publish it. If you can work the change out and the
public source **plus that change** builds the exact fingerprint, a record may say so with `source.edits`. Each edit names
one `.ts` source file, a text that is in it exactly once, and the text to put there instead (plain text, up to 2,000
characters each). The proof is as strong as for any record, because one different byte would give another fingerprint.
But the change was written by the record's author, not published by the project, so:

- a reader must **show the edits** and say the code is the public source plus that change, never "matches the public source";
- the entry in `index.json` carries `"edited": true`, so lists can say it too;
- variable names and comments in the edit are the author's own: the chain only proves what the code does.

This field was added on 2026-12-31. A reader made before it refuses such a record (rule "No other fields"), which is safe.

Rules a reader must check (the reference checker is `recordProblems` in
[`tools/source-verification/src/verify.js`](../../tools/source-verification/src/verify.js)):

- No other fields. Paths are plain (`A-Z a-z 0-9 . _ / -`), relative, and never contain `..`.
- Commands are lists of words with only `A-Z a-z 0-9 @ % + = : , . / _ -` in them: no spaces inside
  a word, no shell. To set an environment variable, start the command with `env`, for example
  `["env", "NAME=value", "yarn", "build"]`.
- A record is used only for the exact fingerprint it names, and only if the file name matches.

## How to rebuild a record

1. Make an empty folder. Download the repository's branches and tags, and check that
   `source.commit` is on one of them. (GitHub also serves commits that exist only in a fork, or in
   an unmerged pull request, through the main repository's address: those do not count.) Check out
   exactly that commit, with symbolic links as plain files. If the record has `source.edits`, make each
   change now; stop if its text is not in the file exactly once.
2. Delete `build.output` if the repository has it, so a committed file cannot count as built.
3. In a fresh container of `build.image`, with the repository folder mounted and `build.workdir`
   as the working folder, run each `build.install` command, then `build.command`.
4. Take `build.output`. It must be a real file inside the repository folder (not a link that
   points outside). Its SHA-256 must equal `codeSha256`.

The reference rebuilder is [`tools/source-verification/src/node/rebuild.js`](../../tools/source-verification/src/node/rebuild.js):
`npm run verify-source -- rebuild <codeSha256>`. It runs every command in Docker with no extra
rights (`--cap-drop ALL`, `no-new-privileges`), memory and process limits, and only the source
folder shared.

## Making your build reproducible

Most Koinos contracts are AssemblyScript built with `koinos-precompiler-as` and `asc`. To get the
same bytes every time:

- Commit your lock file (`package-lock.json` or `yarn.lock`) and install with `npm ci` or
  `yarn install --frozen-lockfile`.
- Pin `assemblyscript` and the Koinos SDK to exact versions.
- The protobuf compiler is downloaded on first use. Pin its version (for example
  `"config": { "protocVersion": "25.2" }` in `package.json`, as Koinos Box does), and add a step
  that downloads it during install, such as `["yarn", "protoc", "--version"]`.
- Build the release target, and do not put dates, random values or file paths into the program.

## Where records are published

This project keeps a list of proven records at
`https://koinos-tools.pages.dev/source-verification/records/<codeSha256>.json`, with an
`index.json` of all of them (fingerprint, name, app, deployments). To add one, open a pull request that
adds the file and runs `npm run verify-source -- index`. A reviewer rebuilds it from scratch in
Docker (`npm run verify-source -- rebuild-all`); it is merged only if the fingerprint is the same. They also check, by hand:

- the build commands and the scripts they run really compile the source (they do not copy or
  download a finished `.wasm`);
- `deployments` lists only addresses the contract's owners have said are theirs;
- the `app` links belong to the same project as the source.

Other lists may use the same format. A reader should trust a record only from a list whose
rebuilds it trusts, or rebuild it itself.

## Prior art

- Ethereum: [Sourcify](https://sourcify.dev) and Etherscan verify source by recompiling with the
  recorded compiler settings. This standard is the same idea for Koinos's WebAssembly contracts.
- CosmWasm (`cosmwasm-verify`) and ink! (`cargo contract verify`) pin a Docker build image, like here.
- Koinos Box ([joticajulian/koinos-contracts-as](https://github.com/joticajulian/koinos-contracts-as))
  has `getSha256.js`, which prints a build's fingerprint, and `checkContractUploads.js`, which lists
  a contract's past uploads and their fingerprints. Governance proposals, such as the one that added
  `get_contract_metadata`, give a commit and a tool version for checking by hand. We found no shared
  list of verified contracts for Koinos, and no page that shows it.

## Version

`koinos-source-verification/1`, December 2026. Changes that a version 1 reader would not
understand get a new version number.
