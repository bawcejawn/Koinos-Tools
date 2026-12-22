# Local test chain kit

One command starts a private Koinos chain on your own computer, with test KOIN and a test token.
Every other tool in this repo is tested on it. It never connects to mainnet or to any other node.

Step-by-step help for Windows beginners is on the website:
https://koinos-tools.pages.dev/local-chain/

## Quick start

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running, Linux
containers) and [Node.js](https://nodejs.org) 22 or newer.

- **Already have Docker?** Open Docker Desktop and wait for "Engine running". The kit adds its
  own Docker project (`koinos-tools-local`) next to anything you already run and touches nothing else.
- **Don't have Docker?** The Windows one-paste line below installs it. To install it yourself:
  open https://www.docker.com/products/docker-desktop/, click **Download for Windows**, run the
  file with the default choices, restart when asked, then open Docker Desktop, accept the terms
  and wait for "Engine running".

- **Windows, one paste:** open Windows PowerShell and paste this line. It installs Node.js and
  Docker Desktop with winget if they are missing, downloads this repo into
  `%USERPROFILE%\Koinos-Tools`, installs the libraries and starts the chain
  ([install.ps1](install.ps1); add ` -CheckOnly` at the end of the line to preview):

  ```powershell
  $c='ab6bc99c68077fe0d4e73b6a2a1097206418d9a1'; $s=irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/local-chain/install.ps1'); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '0ff53eb5ad0f1ad62e856809522d639a0fedd014cef7899a1b5f4c6c1fe27d49') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '511de7532cda5eef7f3026a9924dafdc17e544b35f14a9d8d89ecd261fe22f61'
  ```
- **Windows, start again later / stop:** after the first install, paste one of these into PowerShell
  (Ctrl+C in the chain window also stops it):

  ```powershell
  node $HOME\Koinos-Tools\tools\local-chain\src\cli.js start
  node $HOME\Koinos-Tools\tools\local-chain\src\cli.js stop
  ```
- **Windows, from a downloaded copy:** double-click `start-local-chain.cmd` in this folder.
- **Any system:** from the repo root run `npm ci` once, then:

```sh
npm run chain                          # start a fresh chain; Ctrl+C stops it and deletes it
npm run chain:fund -- <address>        # send 1000 tKOIN and 1000 TKN to an address
npm run chain:fund -- <address> --koin 50 --token 5
npm run chain:stop                     # clean up if a chain window was closed without Ctrl+C
```

Test coins only work on this kit's chain. tKOIN and TKN are contracts that this kit deploys,
with keys it makes fresh at each start, so other test chains (or mainnet) can't receive them.
Changing `--port` only moves where this kit listens; it doesn't connect to another chain.

Start options: `--port 8280` (JSON-RPC), `--faucet-port 8281`, `--block-time 3` (seconds
between empty blocks when idle).

When it is ready it prints the node address, the chain id and the token addresses, and saves
them (public information only) in `tools/local-chain/local-chain-data/chain-info.json`.

## What runs

| Part | Where | Notes |
|---|---|---|
| Koinos node: `chain` v1.5.2, `mempool` v1.5.0, `block_store` v1.1.0, `account_history` v1.1.0, `contract_meta_store` v1.1.0, `transaction_store` v1.1.0, `jsonrpc` v1.2.0, RabbitMQ 3.13 | Docker project `koinos-tools-local` | Official images, same versions as mainnet nodes ([koinos/koinos](https://github.com/koinos/koinos) `env.example`). No p2p service: it talks to nobody. |
| JSON-RPC | `http://127.0.0.1:8280` | Bound to 127.0.0.1 only. CORS is open, so local pages can read it. |
| Block producer | the Node.js process | A block as soon as a transaction arrives, and an empty one every 3 seconds. Like a real producer, a block takes the waiting transactions oldest first, only as many as fit in the chain's limits per block; the rest go in the next block. Blocks are signed by the genesis key. |
| Faucet | `http://127.0.0.1:8281` | `GET /info`, `POST /fund {"address", "koin"?, "token"?}`. Only pages served from this computer may call it. At most 1,000,000 of each token per request. |
| tKOIN | random address each start | The KOIN contract build from [local-koinos](https://www.npmjs.com/package/@roamin/local-koinos), 8 decimals, set as a system contract. Mana comes from tKOIN balances, as on mainnet. |
| TKN | random address each start | The [Koinos Box](https://www.npmjs.com/package/@koinosbox/contracts) KCS-4 token (MIT, `@koinosbox/contracts` 3.0.0, used unchanged and SHA-256 pinned), 8 decimals. It has `approve`, `allowance` and `get_allowances`, so allowances can be tested. |
| `get_contract_metadata` | random address each start | System call 112, which tells anyone a contract's code fingerprint. A fresh chain does not have it; mainnet added it by a governance vote (applied January 2024) as a system contract. The kit deploys that same contract (fingerprint `7e4192b4…`, from [Koinos Box](https://github.com/joticajulian/koinos-contracts-as), downloaded from a pinned commit and SHA-256 checked) the same way, so `provider.invokeGetContractMetadata(address)` works as on mainnet. `chain-info.json` lists its address as `metadataContract`. |
| Name service | random address each start | The mainnet name service build from local-koinos (SHA-256 pinned), which knows tKOIN as `koin`, so contracts that ask `System.getContractAddress('koin')` work as on mainnet (the Mana Station does). `npm run chain` sets it up; in tests call `chain.installNameService()`. |

Every start is a brand-new chain. Stopping removes the containers and their data volume.

## Keys and safety

- Every key (genesis, tKOIN, TKN, test accounts) is made with Node's secure random generator when
  the chain starts, lives only in that process's memory, and is never printed, logged or saved.
  Nobody ever types a key. The integration test checks that no key reaches the disk.
- The genesis data from local-koinos has its genesis key (whose private key is published) removed
  and replaced by the fresh one, so nobody else can produce blocks on your chain.
- Before sending anything, the kit checks the node's chain id and refuses if it is mainnet's.
- Downloads are pinned: Docker images by version, the contract files by SHA-256, and
  `koinos_descriptors.pb` by commit and SHA-256. A changed file is refused.
- `.npmrc` turns off npm install scripts for the whole repo.

## Use it in tests

```js
import { startLocalChain } from '../../local-chain/src/index.js';

const chain = await startLocalChain({ runDir, project: 'my-test', rpcPort: 8290 });
const alice = await chain.newAccount({ koin: '100', token: '10' }); // funded; key stays in memory
// chain.provider (koilib Provider), chain.koin and chain.token (koilib Contracts), chain.info
await chain.advanceBlocks(61); // release Mana the mempool reserved (see below)
await chain.stop();
```

Run the kit's own end-to-end test with `npm run test:chain` (needs Docker). `npm test` runs the
fast tests only. The real runs of `install.ps1` (PowerShell, a repo copy, `npm install`) are opt-in, for
a fresh test PC: set `KT_INSTALLER_TESTS=1` first (in PowerShell: `$env:KT_INSTALLER_TESTS=1; npm test`).

## Mana costs far less here

The rules are the same, the prices are not: a 30 KB contract upload takes about 0.01 Mana here and more than 20 on mainnet. Never copy a
Mana number or an `rc_limit` from a test to mainnet; the [pre-deploy checklist](https://koinos-tools.pages.dev/predeploy-check/) shows
what an upload takes there.

## Things that behave like mainnet

- **Mana reservation (error code 104).** The mempool holds back a pending transaction's whole
  Mana limit until its block is final, 60 blocks later (about 3 minutes on mainnet). koilib asks
  for all of an account's Mana by default, so a second transaction sent right away fails with
  `insufficient pending account resources`. The kit's own transactions use a smaller limit. In
  tests, set `rcLimit` or call `chain.advanceBlocks(61)`. Roadmap item 18 researches this.

## Credits and prior art

- [local-koinos](https://www.npmjs.com/package/@roamin/local-koinos) (MIT) by Roamin: the community's local
  devnet tool. We reuse its KOIN contract build and its genesis settings, and follow
  its approach of producing blocks from a script. This kit adds current node versions (it
  pins chain v1.0.2), keys generated at run time, Mana from KOIN, a faucet, and Windows checks.
- [Koinos Box contracts](https://www.npmjs.com/package/@koinosbox/contracts) (MIT) by Julián
  González: the test token TKN, a full KCS-4 token with allowances.
- [koinos/koinos](https://github.com/koinos/koinos) (MIT): the official node setup this follows.
- [koilib](https://github.com/joticajulian/koilib) (MIT): signing and RPC.
