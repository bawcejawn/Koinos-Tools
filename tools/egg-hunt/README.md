# Easter egg hunt (item 128)

Eggs hidden around the site hold real tokens that the owner can top up at any time. Find one, claim it once with your
own wallet, and the reward can shrink with every find.
Page: https://koinos-tools.pages.dev/egg-hunt/

## Practice meadow

`src/practice.js` and `site/egg-hunt/practice.js`: three eggs under twelve plants, with warm and cold hints, so anyone can
play with no wallet. It reads no node, sends nothing, wins nothing and saves nothing. The real hunt is folded under it until
`BASKETS.mainnet` is set, and opens by itself for a link with `egg`, `basket`, `network`, `rpc`, `owner`, `step` or `steps`.

## How it works

- `contract/`: the basket contract (AssemblyScript, template `koinos-tools-egg-hunt/2`). `contract/messages.js` is the
  one source of its messages; `node scripts/contract-codegen.js tools/egg-hunt/contract` writes the rest. The build
  must match `contract/wasm.sha256` (`npm run build:egg-hunt-contract`).
  - One basket per owner, put on the chain from a NEW, empty account. Baskets people make are sealed for good; only
    this site's own basket has an upgrade wallet (`KT upgrades`), which can change the code only after announcing it on
    chain 2 days ahead (tools/kit/src/upgrade.js). Its authorize lets only its own code move its tokens (finds,
    withdraws); nobody can send transactions as it.
  - Bots can copy a magic word from a pending find and send their own first, and anyone can find with many wallets:
    give every egg a Most finds and a budget you are happy to give away (audit 2026-12-19).
  - Tokens sent to the basket's address wait as free tokens. `fund` puts free tokens in an egg, `unfund` takes them
    out, `withdraw` sends free tokens to the owner. `owed[token]` is every egg's budget; after every token call the
    basket must still hold at least that, so one egg can never pay out of another's tokens.
  - Rewards: fixed, shrinking (`amount`, then `step` less each find, never below `floor`), or a share (`rate_ppm` of
    what the egg holds, never below `floor`); `max_finds` (0 = no limit), `ends` (0 = never), `paused`, `page`, `clue`,
    an optional magic word (sha256 of the trimmed, lower-case word). The owner changes all of these at any time, never
    the token.
  - `find`: once per wallet per egg; the wallet signs, pays the transaction and calls directly; `min_amount` refuses a
    reward that dropped; an egg holding less than one reward is "empty, waiting for a refill" (never a part payment).
  - The page an egg hides on and its magic word are a game, not access control: eggs are public on the chain (anyone
    can open `egg-hunt/?egg=N`), and a magic word is public once the first find sends it. Each wallet paying its own
    Mana, `max_finds` and a small budget are what limit farming.
  - Every transfer out must take exactly the amount from the basket (`after == before - amount`): a token that taxes
    the sender is refused, so it can never eat free tokens or another egg's.
- `src/egg-hunt.js`: reads a basket with the starter kit's read-only client, decodes with fixed code, the reward math
  (`nextReward`, the same as the contract), the owner form, plain-words lines, and `BASKETS` (this site's basket per
  network: none on mainnet yet).
- `src/send.js`: builds every action, checks it before the wallet opens (`checkEggAction`), and sends through the
  escrow's checked pipeline (what the wallet signed must be what was built). `deployBasket` refuses mainnet while
  `MAINNET_READY` is false (it waits for its audits).
- `src/eggs-file.js`: writes `site/egg-hunt/eggs.json` (eggs that hide on a page and can be found now). A job on the
  owner's computer runs it before each site update (read only). `site/assets/egg-spots.js`, loaded on every page by `wallet.js`, draws a small
  egg from that file: no node read, no wallet read.

## Tests

- `npm test`: the contract's generated files, fingerprint and safety rules (`test/contract.test.js`), the rules and
  forms (`test/egg-hunt.test.js`), and the page's safety checks (`test/site.test.js`).
- `npm run test:egg-hunt` (Docker and Playwright's Chromium): a basket on a real local chain (every action and
  refusal, attack tokens, a relay, the seal, a random stress run that checks the books after every step; `EGG_SEED`
  replays one), its page finding and refilling there, and hidden eggs drawn on pages.
