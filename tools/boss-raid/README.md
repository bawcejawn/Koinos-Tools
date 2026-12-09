# Boss raid

One giant monster for a whole community. Every wallet hits it once a UTC day, the damage comes from the block the hit
lands in, and whoever gives the last hit is the slayer; then a new boss appears.
Page: https://bawcejawn.github.io/Koinos-Tools/boss-raid/

## How it works

- `contract/`: the raid contract (template `koinos-tools-boss-raid/1`), one per raid, sealed for good, with no owner.
  Set up once in its deploy transaction (signed by the raid address): name, boss health (up to 1,000,000,000,000) and
  the biggest hit. `hit` is signed and paid by the player, from a plain wallet (no contract code), directly, as the
  only operation in its transaction, with no other payee and a Mana limit of at least the raid's `min_rc` (set at
  set-up, at least 0.01 KOIN; 1 KOIN by default), once per UTC day, so no code the player controls can see the roll and
  undo it inside the hit's own transaction. Damage = 1 + (first 8 bytes of
  sha256(block id ++ wallet ++ day)) mod the biggest hit, capped at the health left; the hit event keeps the block id.
  The hit that takes the health to 0 slays the boss (round record: slayer, end time, hits, top 10 by damage) and a new
  boss with full health appears. No tokens, no calls to other contracts, no stored lock (every check before the first
  write). Messages and methods live in `contract/messages.js`; `node scripts/contract-codegen.js tools/boss-raid/contract`
  writes the rest. `contract/wasm.sha256` is the build the reader accepts.
- `src/boss-raid.js`: reads a raid through the starter kit's read-only client and decodes with fixed code: `readRaid`
  (checks the code fingerprint and the seal), `readPlayer`, `readRound`, `readDamage`, `rollDamage` (check a hit
  yourself), plain words.
- `src/send.js`: `sendHit` (checks, then the escrow's checked sending, signed in the person's own wallet) and
  `deployRaid` (local test chains only until the audits are done).
- Honest limits: one person can use many wallets (each hit still costs Mana); a block producer could pick which block
  a hit lands in; and a player who sends another transaction just before the hit, in the same block, could see the
  roll there and empty the wallet's Mana so a bad hit fails and is tried again later (a contract can't read an older
  block's id, so this can't be closed). Nothing of value is won.

## Putting a raid on a chain

Make a NEW, empty account (its address becomes the raid's), give it only the KOIN its Mana needs (about 16 KOIN on a
local chain; whatever is left there is stuck for good once sealed), then call `deployRaid` with
`{ name, health, maxHit, minRc }` (minRc in KOIN). Mainnet is refused until the contract has had its audits.

## Tests

- `npm test`: the contract's rules from its source (`test/contract.test.js`), the reader, the damage rule and every
  check (`test/boss-raid.test.js`), and the page's safety checks (`test/site.test.js`).
- `npm run test:boss-raid` (Docker): on a real local chain, set up and every refusal, the seal, hits with the damage
  checked against the block they landed in, slaying and new bosses, the top 10, a relay attack, a TEST ONLY 4-second
  day, then the page with a stand-in Kondor on the same chain.
