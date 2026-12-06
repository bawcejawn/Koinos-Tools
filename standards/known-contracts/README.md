# Known contracts list (`koinos-known-contracts/1`)

Status: version 1 (2026-12-06). Open for comments: open an issue or pull request.

A small, open JSON file that says **which project runs a contract address**, and **which code it ran when it
was last checked** (its code fingerprint). Wallets, explorers and tools can read it to label addresses with a
plain name, and to notice when a contract's code changes.

- The list this project keeps: [`site/known-contracts/mainnet.json`](../../site/known-contracts/mainnet.json),
  served at **https://bawcejawn.github.io/Koinos-Tools/known-contracts/mainnet.json** (any website can read it).
- Code that checks a list and compares it with the chain, with no dependencies:
  [`tools/known-contracts/src/known.js`](../../tools/known-contracts/src/known.js).
- A page for people: https://bawcejawn.github.io/Koinos-Tools/known-contracts/

## Why

A Koinos address is 34 letters nobody can read. When a wallet asks you to sign a call to
`17JXKTCK…DebR`, a name ("A Few Pools pool contract") tells you what you are about to do, and a fingerprint
tells you whether the code is still what it was. Tokens have the [token list](../token-list/); this list is
for the apps.

## Prior art

- This repo's [upgrade watch list](../upgrade-transparency/) watches contracts for upgrades, and its
  [ABI registry](../abi-registry/) describes how to call them. This list is the small shared part: name,
  project, kind and fingerprint, in one file anyone can read.
- Explorers label some addresses in their own pages; we found no open, machine-readable list of them.

## The file

```json
{
  "standard": "koinos-known-contracts/1",
  "name": "Koinos Tools known contracts",
  "network": "mainnet",
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "updated": "2026-12-06",
  "contracts": [
    {
      "address": "17JXKTCKbhAemkUnU7414frEXBj2X6DebR",
      "name": "A Few Pools pool contract",
      "project": "A Few Pools",
      "kind": "pools",
      "site": "https://afewpools.com/pools.html",
      "codeSha256": "a8cf1a54…",
      "updatesOften": true,
      "checked": "2026-12-06",
      "note": "One contract holds every A Few Pools pair."
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `address` | The contract's Koinos address. Listed once. |
| `name`, `project` | Plain names for people. Plain text, no HTML. |
| `kind` | One of `pools`, `baskets`, `votes`, `router`, `order-book`, `staking`, `locks`, `token`, `name-service`, `other`. |
| `site` | Where people use it (https). Optional. |
| `codeSha256` | SHA-256 of the code on chain when it was checked (from `get_contract_metadata`), or `null` when not checked yet. |
| `updatesOften` | `true` when its owner ships new code often: a changed fingerprint is expected, the list is updated. `false`: a change needs a reason. |
| `checked` | The day the fingerprint was read from the chain. |
| `note` | One plain sentence. Optional. |

`validateKnown()` in the code is the full check. Readers should show `name` and `project` as text only.

## Keeping it right

`npm run known-contracts:recheck` reads every fingerprint from mainnet (read only). A GitHub workflow runs it
on every change to the list and every Monday, and fails when a contract is gone, or changed code without
`updatesOften`. The wallet safety scanner, wallet history and the sign preview label these addresses by name.
