# Easter egg hunt

## Item 128: Easter egg hunt

**Real-world use.** Carl (2026-12-09) wants easter egg finds around the site, like the book's hidden BUN drops, but
ones he can send tokens to and refill (UP or any other token), with a reward he can change per find, that can shrink
like the first-come airdrops, with a cap on finds and once per wallet. Projects use the same idea for scavenger
hunts, launch-day giveaways and "first 50 people who find the word" posts.

**What exists (checked 2026-12-09).** On Koinos: the official testnet faucet (koinos/koinos-testnet-faucet, a server
that gives test KOIN, testnet only) and community faucet bots; the picture book's three hidden BUN drops (fixed,
one-time airdrops in the BUN reward token, site/book/ledger.js EGGS); and our airdrop claims contract (one-time
campaigns, first-come shrinking mode, leftovers burned). No refillable, owner-run giveaway contract for any KCS-4
token was found on GitHub (topic `koinos`, searches for faucet, egg, reward, claim) or in docs.koinos.io/resources.
So this is our own code, built from our own patterns: the airdrop claims contract (token calls, books checked after
every transfer, the first-come anti-bot rules, the shrinking reward idea) and the game kit (one sealed contract per
owner, set up by the contract key, owner hand-over).

**How it is built.** One contract per owner, a "basket" (template koinos-tools-egg-hunt/1), sealed at set-up (all
three authorizes switches on; authorize lets only the basket's own code move its tokens). Tokens sent to the basket
wait as free tokens; the owner fills eggs from them (the page's Refill sends and fills in one transaction), takes them
out again, or withdraws free tokens. Each egg pays one token: fixed, shrinking by a step to a floor, or a share of
what the egg holds; most finds, an end time, pause, a clue, the page it hides on and an optional magic word (only its
sha256 is stored). A find is once per wallet, signed and paid by that wallet, called directly, with a lowest-amount
guard, and never pays part of a reward. The site draws each egg on its page from site/egg-hunt/eggs.json, which the
Pages build writes every 30 minutes from the chain (read only), so no page reads a node for it. Measured on a local
chain: set-up 2.1M rc (plus mainnet disk cost for ~76 KB), a new egg 0.9M, a refill 3.4M, a find 5.8M.
Nothing can tell one person from many wallets: the rules make farming slow and costly, and the owner keeps each egg
to what they are happy to give away. Not on mainnet until its two contract audits are clean (Carl, 2026-12-08).
