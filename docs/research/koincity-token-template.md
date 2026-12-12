# The KoinCity token template, read by hand

Code fingerprint `ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc`, run by UP
and 203 other contracts (most of them tokens made on KoinCity).
Read on 2026-12-10 from UP's own upload (block 10,391,239, read only with `block_store.get_blocks_by_height`),
after Carl pointed out that the report card called these tokens mintable and upgradable.

## What we found

| Question | Answer | How we know |
|---|---|---|
| Can more coins be made? | **No, once any coins exist.** | `mint` reads the total supply and stops with `the token supply is already minted` unless it is 0. There is no `burn`, so a supply above 0 never goes back to 0. |
| Can its code be replaced? | **No, not by anyone.** | It was uploaded with "authorizes upload contract" on, so before any new code is put at its address the chain asks the contract's own `authorize` function. Its code answers 12 functions (below) and `authorize` is not one of them: an unknown function ends with exit code 1 (failure), so the answer is always no. None of the 204 contracts was ever upgraded. |
| Does it take a tax? | **No.** | `transfer` checks the sender's approval and balance, moves the full amount and writes one `token.transfer_event`. It calls no other contract. |
| Can its name be changed? | **Once only.** | `set_info` stops with `the info is already defined` after the first time. |

The 12 functions its code answers (the first 4 bytes of sha256 of each name, compared one by one in its
entry function): `set_info` 0x0e99cb79, `get_info` 0xbd7f6850, `name`, `symbol`, `decimals`, `total_supply`,
`balance_of`, `allowance` 0x32f09fa1, `get_allowances` 0x8fa16456, `approve` 0x74e21680, `transfer` 0x27f576ca,
`mint` 0xdc6f17bb. Anything else falls through to `exit(1)`.

## What this changes

- `tools/contract-audit/data/notes.json` gives this family `facts`: `mint: once`, `info: once`, `taxes: none`,
  `upgrade: never`. The code audit file then shows the mint as a note ("made its coins once, at launch") and
  "No one can replace its code".
- The token report card reads those facts: "Changes: none, nobody can replace its code", "Powers: no more coins can
  ever be made" (only when the supply is above 0; a token of this code with no coins yet can still be minted once),
  and "Taxes: none". The upload switch is read again for each token, so a copy uploaded with the switch off is still
  shown as changeable by its key.
- The same rule applies to every code family: when the chain must ask the code before an upload and the code has no
  `authorize` function, nobody can replace it. 21 families on mainnet are like that, among them the KoinDX pair code.

## How to check it yourself

```sh
npm run contract-audit -- check     # the audit file is valid
node --test tools/contract-audit/test/audit.test.js
```

The wasm is public: anyone can read UP's upload from a public node and search it for the two error messages
above, or disassemble it and look at the entry function's comparisons.
