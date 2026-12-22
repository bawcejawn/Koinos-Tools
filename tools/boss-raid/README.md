# Boss raid

One giant monster for a whole community. Every wallet hits it once a UTC day in two steps (aim, then hit), the damage
comes from the blocks they land in, and whoever gives the last hit is the slayer; then a new boss appears.
Page: https://koinos-tools.pages.dev/boss-raid/

## How it works

- `contract/`: the raid contract (template `koinos-tools-boss-raid/3`), one per raid, sealed for good, with no owner.
  Set up once in its deploy transaction (signed by the raid address), on an address with no records; the settings keep
  that transaction's id and block height. It sets the name, boss health (up to 1,000,000,000,000) and
  the biggest hit. A day's hit is two transactions (audit AB-137): `aim` uses up the day's turn and records the id and
  height of the block it lands in (no damage is rolled), then `hit` must land within `STRIKE_BLOCKS` (40) blocks
  after it. Each is signed and paid by the player, from a plain wallet (no contract code), directly, as the only
  operation in its transaction, with no other payee and a Mana limit of at least the raid's `min_rc` (set at set-up, at
  least 0.01 KOIN; 1 KOIN by default), so no code the player controls can see the roll and undo it inside the hit's own
  transaction. Damage = 1 + (first 8 bytes of sha256(aim block id ++ hit block id ++ wallet ++ aim day)) mod the
  biggest hit, capped at the health left; the hit event keeps both block ids (`aim_seed`, `seed`).
  The hit that takes the health to 0 slays the boss (round record: slayer, end time, hits, top 10 by damage) and a new
  boss with full health appears. No tokens, no calls to other contracts, no stored lock (every check before the first
  write). Messages and methods live in `contract/messages.js`; `node scripts/contract-codegen.js tools/boss-raid/contract`
  writes the rest. `contract/wasm.sha256` is the build the reader accepts.
- `src/boss-raid.js`: reads a raid through the starter kit's read-only client and decodes with fixed code: `readRaid`
  (checks the code fingerprint, the seal, and that its set-up transaction on the chain is a clean one:
  `tools/kit/src/setup-proof.js`), `readPlayer`, `readRound`, `readDamage`, `rollDamage` (check a hit
  yourself), plain words.
- `src/send.js`: `sendHit` (checks, then the aim and the hit through the escrow's checked sending, signed in the
  person's own wallet: the wallet asks twice; if an aim is already waiting, only the hit) and
  `deployRaid` (local test chains only until the audits are done).
- Honest limits: one person can use many wallets (each hit still costs Mana); a block producer could pick which block
  a hit lands in; and a player who sends another transaction just before the hit, in the same block, could see the
  roll there and empty the wallet's Mana so a bad hit fails. Because the aim already used up the day's turn, such a
  player can only try again in the blocks left in the 40-block window, not all day as with the old one-step build
  `/1` (which the reader no longer accepts); a hit that misses the window is lost. A contract can't read an older
  block's id, so this can't be closed fully. Nothing of value is won.

## Practice boss

`src/practice.js` and `site/boss-raid/practice.js`: a boss for one person, kept only in their browser
(`koinos-tools.boss-raid.practice.v1`), so anyone can try a hit with no wallet. It uses the real damage rule with two
random numbers in place of the two block ids, 3 hits a UTC day. Nothing is read from a node, signed or sent.

## Putting a raid on a chain

Make a NEW, empty account (its address becomes the raid's), then call `deployRaid` with
`{ name, health, maxHit, minRc }` (minRc in KOIN) and `payerSigner`: your main wallet, which pays the Mana (about 16 on a
local chain). The new account needs no KOIN; without `payerSigner` it pays itself, and its KOIN is stuck there for good
once sealed. Mainnet is refused until the contract has had its audits.

## Tests

- `npm test`: the contract's rules from its source (`test/contract.test.js`), the reader, the damage rule and every
  check (`test/boss-raid.test.js`), the practice boss (`test/practice.test.js`), and the page's safety checks (`test/site.test.js`).
- `npm run test:boss-raid` (Docker): on a real local chain, set up and every refusal, the seal, hits with the damage
  checked against the block they landed in, slaying and new bosses, the top 10, a relay attack, a TEST ONLY 4-second
  day, then the page with a stand-in Kondor on the same chain.
