# The Big Dig (test version)

One underground world that everyone digs together. Press Start, a miner digs, and every 30 seconds a Koinos block opens
everyone's rocks at once. Finds go to the player's own wallet and can only be spent in the game, which burns them.
**Test chains only.** The code refuses Koinos mainnet, and nothing here is live.

```sh
npm run build:dig-game-contract  # build the token contract
npm run dig-game                 # the whole game on this computer, on a local test chain (needs Docker)
npm run test:dig-game            # the token and the game on a local chain, and the page in a browser
npm run dig-game:load -- 1000    # how many players one server carries
```

## The token (`contract/`)

- It can never be sold or sent: there is no transfer, no approve and no owner. It is sealed, so nobody can add one.
- At most 1 billion. Every 5 years half of what is left can come out, so 75% by year 10 (`src/curve.js`). The contract
  refuses more than that, whoever signs.
- The game posts a list of finds (a Merkle root of running totals). It needs the signatures of enough checkers, for
  example 3 of 5. A claim gives a player what is new for them, once.
- Spending burns. The player's key signs the spend itself, once each, and the game sends it and pays the Mana. No code
  of a player's ever runs in a transaction the game signs.

## A round

1. The server closes everyone's bags and locks the list's fingerprint on the chain (`commit_round`). Each round number can
   be locked once, so a list can't be changed or taken back later.
2. The block two later opens it. That block did not exist when the list was locked. Its seed, the round, the wallet and
   the rock's number decide each find.
3. When that block can no longer be replaced, every checker reads the list and the blocks from its own node and works the
   round out again. A list that reached the chain over two minutes late does not count, for everyone alike.
4. The totals are posted once enough checkers got the same answer. A checker that was away just reads on.

A server that hides a list can't cancel it: payouts stop, and everyone sees that.

## What is not finished

- **The seed here is the block's id, for tests only.** A block maker can try many ids. Mainnet must use the sealed
  number of the block-making contract instead; the local test chain does not have it.
- **Checkers can't see whether a real person dug.** They stop changed luck, wrong sums and too much for one wallet.
  Whoever runs the server could still add made-up players inside those limits.
- Checkers run inside the server's program in this version. For real they must be separate people with their own nodes.
- The server writes the world to a file each round and goes on from it after a restart. Keep that file, its `.pending`
  and `.ground` files and the rounds file together, on one disk that has a backup.
- Only 200,000 areas of ground are kept. Past that, the ground nobody dug in for the longest time becomes new earth again.
- The books of all wallets are saved in one piece each round. That stops working at about 3 million wallets.
- A player's key lives in their browser only, with no backup yet.
