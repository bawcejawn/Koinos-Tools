# Burn and block reward calculator

What burning KOIN for VHP (Virtual Hash Power) and producing Koinos blocks earns, worked out from the
chain's own live numbers and checked against what the newest blocks really paid.

**Page:** https://bawcejawn.github.io/Koinos-Tools/burn-rewards/

Read only: no wallet, no key, nothing is signed or sent.

## How the reward works

For every block the Proof-of-Burn contract
([Pob.ts](https://github.com/koinos/koinos-contracts-as/blob/master/contracts/pob/assembly/Pob.ts)) does:

- virtual supply = KOIN supply + VHP supply
- new KOIN = virtual supply × `target_annual_inflation_rate` ÷ blocks per year (rates in parts per
  million; blocks per year = 31,536,000,000 ms ÷ `target_block_interval`)
- with the Koinos Fund, half of the new KOIN goes to the producer and half to the fund; without it, all
  of it goes to the producer
- virtual supply × `target_burn_percent` ÷ blocks per year of the producer's VHP is burned, and the same
  amount of KOIN is minted to it (VHP "turning back" into KOIN)

So a producer's yearly reward on its VHP is about (new KOIN a year to producers) ÷ (VHP that is
producing). This tool counts as "producing" the VHP of the producers of the newest 600 blocks.
Whether the fund is paid is read from those blocks' KOIN mint events, not assumed.

## Use it

```sh
npm run burn-rewards                      # network numbers now
npm run burn-rewards -- --vhp 10000       # plus what 10,000 VHP earns
npm run burn-rewards -- --check           # exit 1 when real blocks don't match the math
npm run burn-rewards -- --node http://127.0.0.1:8080   # from your own node
```

`.github/workflows/burn-rewards-mainnet.yml` runs `--check` every Monday and on pull requests that
touch this tool: if mainnet ever changes its reward rules, that check fails.

In code (no dependencies, Node.js 22+ or a browser): `src/chain.js` reads, `src/rewards.js` does the
math (`networkNumbers`, `estimate`, `checkBlocks`). All amounts are BigInt satoshi.

## Tests

- `npm test` runs `test/` (math, chain reading against a fake node in the real protobuf shapes, CLI).
- `npm run test:burn-rewards` opens the page in Chromium with a fake node answering for mainnet.

## Why it is separate from the Mana calculator

The [Mana calculator](../mana-calculator/) answers "what can my KOIN pay for"; this answers "what would
burning it earn". They meet at one point, shown on both sides: burned KOIN gives no Mana.
