# Game kit

Reviewed contracts for daily check-ins, streaks, badges and leaderboards that every game here reuses, tested on a local chain.
Page: https://koinos-tools.pages.dev/game-kit/

## How it works

- `contract/`: the game contract (template `koinos-tools-game-kit/2`). One per game. Sealed for good: nobody can
  upload new code to it or act as it. It never calls another contract and holds no tokens.
  `contract/messages.js` is the one place its messages and methods are written; `node scripts/contract-codegen.js
  tools/game-kit/contract` writes the .proto, the ABI, the entry code and `src/abi.js`. `contract/wasm.sha256` is the
  fingerprint of the published build (`npm run build:game-kit-contract` makes the same).
  - `check_in(player)`: once per UTC day, signed by the player. The next day grows the streak; a gap restarts it.
    Streaks of 3, 7, 30 and 100 days earn badges 1 to 4.
  - `post_score(board, player, score)`: higher than the player's best on that board. By the player, or by the owner
    only if the game was set up with `owner_scores`. Each board keeps the top 10, best first, ties by time.
  - `max_score` (set once at set-up, 0 = no limit): the highest score a board takes, so a made-up huge score can't
    sit on top for good. `clear_score(board, player)`: the owner takes a cheat's or a typo's score off a board.
  - `define_badge(id, name)`, `set_badge(player, id, on)`: owner badges 5 to 63.
  - Set up once, by the game's own deploy transaction, on an address with no records. The settings keep that
    transaction's id and block height.
  - No stored lock: every write checks who signed first, reads the data after that, and makes every check before
    its first write, so a failed call leaves nothing half done.
  - `propose_owner`, `accept_owner`: hand the owner role over.
  - Reads: `get_settings`, `get_player`, `get_board`, `get_score`, `get_badges`.
- `src/game-kit.js`: reads a game through the starter kit's read-only client (`tools/kit/src/chain-read.js`) with
  fixed decoding, checks it runs a published build put on the chain sealed and that its set-up transaction on the
  chain is a clean one (`tools/kit/src/setup-proof.js`), and puts it in plain words. The page uses it.
- `src/send.js`: `deployGame` (from a new, empty account: its address becomes the game's) and `sendGameAction`
  (check in, post a score, take a score off, badges, owner role), signed in the person's own wallet through the
  escrow's checked pipeline. Every check before the wallet opens is in `checkGameAction`. Mainnet is refused until
  the contract's audits are done. Pass `payerSigner` (your main wallet) to pay the set-up Mana:
  the new account then needs no KOIN. Without it the new account pays, and its KOIN is stuck there for good.

## Tests

- `npm test`: the contract's generated files and safety rules (`test/contract.test.js`), the reader and every check
  (`test/game-kit.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:game-kit` (Docker and Playwright's Chromium): builds the contract, then uses it on a real local chain
  (set up, check-ins, scores and the top 10, badges, owner hand-over, the seal, a relay attack, streaks over real
  "days" with a TEST ONLY build whose day is 4 seconds), then the page in a real browser with a pretend node.
