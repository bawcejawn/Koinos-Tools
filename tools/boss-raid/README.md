# Boss raid

One giant monster for a whole community. Every wallet hits it once a UTC day in two steps (aim, then hit), the damage
comes from the blocks they land in, and whoever gives the last hit is the slayer; then a new boss appears.
Page: https://koinos-tools.pages.dev/boss-raid/

## How it works

- `contract/`: the raid contract (template `koinos-tools-boss-raid/4`), one per raid, sealed for good, with no owner.
  Set up once in its deploy transaction (signed by the raid address), on an address with no records; the settings keep
  that transaction's id and block height. It sets the name, boss health (up to 1,000,000,000,000) and
  the biggest hit. A day's hit is two transactions (audit AB-137): `aim` uses up the day's turn and records the id and
  height of the block it lands in (no damage is rolled), then `hit`. The hit keeps its roll in the first two blocks after
  the aim; later, up to `STRIKE_BLOCKS` (40) blocks, it is a glancing blow (a quarter of the biggest hit, no roll).
  Each is signed and paid by the player, from a plain wallet (no contract code), directly, as the only
  operation in its transaction, with no other payee and a Mana limit of at least the raid's `min_rc` (set at set-up, at
  least 0.01 KOIN; 1 KOIN by default), so no code the player controls can see the roll and undo it inside the hit's own
  transaction. Damage = 1 + (first 8 bytes of sha256(aim block id ++ id of the block right after it ++ wallet ++ aim day)) mod the
  biggest hit, capped at the health left; the hit event keeps both block ids (`aim_seed`, `seed`) and says when it was `glancing`.
  The hit that takes the health to 0 slays the boss (round record: slayer, end time, hits, top 10 by damage) and a new
  boss with full health appears. No tokens, no calls to other contracts, no stored lock (every check before the first
  write). Messages and methods live in `contract/messages.js`; `node scripts/contract-codegen.js tools/boss-raid/contract`
  writes the rest. `contract/wasm.sha256` is the build the reader accepts.
- `src/boss-raid.js`: reads a raid through the starter kit's read-only client and decodes with fixed code: `readRaid`
  (checks the code fingerprint, the seal, and that its set-up transaction on the chain is a clean one:
  `tools/kit/src/setup-proof.js`), `readPlayer`, `readRound`, `readDamage`, `rollDamage` (check a hit
  yourself), plain words.
- `src/send.js`: `sendHit` (checks, then the wallet signs the hit and the aim before anything is sent; the aim goes out and
  the hit follows the moment the aim is in a block; if an aim is already waiting, only the hit) and
  `deployRaid` (local test chains only until the audits are done).
- Why one fixed roll: up to build `/3` the roll used the id of whatever block the hit landed in, so a player with a helper
  contract could make a hit fail when its block rolled low and try again in a later block. Now each aim has one roll, set
  by the block right after it. A contract can read only its own block's id and the one before, so the roll counts in two
  blocks; everything else is a glancing blow. The reader accepts only build `/4`.
- Honest limits: one person can use many wallets (each hit still costs Mana); the producer of the block after an aim could
  pick its id; and a player can swap a roll below a quarter for a glancing blow (about 3% of the biggest hit a day on
  average). Nothing of value is won.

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
