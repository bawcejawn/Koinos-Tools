# Name lookup and @names

Look up a Koinos @name or an address, get a warning when a name could be a copy of another, and
create your own free @name, signed in your own Kondor wallet.
Page: https://koinos-tools.pages.dev/names/

## Prior art: built on what exists

- **Koinos Nicknames** by Julián González (Koinos Box, MIT): the on-chain @name contract, mainnet
  `1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz`. Names are free, never expire, and the contract refuses a
  name that differs from an existing one by only 1 or 2 letters. This tool uses it; no new contract.
- **Knode Games** (knodegames.com/names.html) uses this same contract. Ideas only (its code is
  proprietary): always show the address next to a name, only trust a name both nodes agree on,
  check with `verify_valid_name` before minting.
- **KAP domains** (`.koin` names) are a separate system; the contract refuses names ending in `.koin`.

## What it does

| Function | File | What |
|---|---|---|
| `lookupName`, `lookupEverywhere` | `src/names.js` | Name to address (`get_address`), on every node, shown only if they agree. |
| `namesOf` | `src/names.js` | Address to its main name and all names (`get_main_token`, `get_tokens_by_address`). |
| `checkAvailable` | `src/names.js` | Asks the contract's `verify_valid_name`, in plain words. |
| `nameProblem`, `nameWarnings` | `src/names.js` | The contract's naming rules, and warnings: other alphabets, address-shaped names, trusted words (koinos, kondor, official…), look-alikes of verified token names (uses the token list's `look()`). |
| `createName` | `src/create.js` | One `mint { to: your wallet, token_id: the name }`, signed by the wallet. |
| `recheck` | `src/recheck.js` | `npm run names:recheck`: the mainnet contract still answers every read this tool uses, and its code is still the known build (read only). |

Lookups need no dependencies and run in Node and the browser. `create.js` uses koilib.

## Creating a name safely

1. Checks the rules, asks the contract the name is free, and checks the node's chain id
   (mainnet only with the official contract; a test pick can never sign for mainnet).
2. Builds the mint here, then a free dry run (koilib fixes `estimateMana`) sizes the Mana limit.
3. Every transaction the wallet hands back (dry run and real one) is checked against what was built:
   payer, chain, contract, `mint`, receiver = your wallet, the name, and no header change.
4. Sends, waits for the block, and reads the name back.

Independent review: done before merge (a separate reviewer); all findings fixed with tests.

## Tests

- `npm test`: rules, warnings, protobuf, lookups against a fake node, every way a signed
  transaction can differ, page wiring.
- `npm run test:names` (Docker): deploys the pinned `nicknames.wasm` (newest published Koinos Box
  build, v3.3.0; mainnet runs an unpublished build `7b0217ee…`, so the recheck below guards the
  interface and fails on any upgrade) on a
  local chain, creates names with test wallets made at run time, refuses taken and too-close names
  and a wallet that signs something else, then drives the page in Chromium with a stand-in Kondor.
- `npm run names:recheck` (by hand, [docs/ops/data-refresh.md](../../docs/ops/data-refresh.md)): checks mainnet's contract (read only):
  name/symbol, `verify_valid_name`, `get_address`, `get_tokens_by_address`, `get_main_token`, code fingerprint.
