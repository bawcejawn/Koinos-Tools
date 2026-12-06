# Pay and trust tools (items 52 to 57)

Carl approved these on 2026-12-06: a token report card, then a "Pay & Gift" family for everyday payments
(Pay me links, gift links, split the bill, a tip jar) and a way to prove you own a wallet. Each one is
built in its own pull request. This note says what already exists, what we reuse, and why each is built
the way it is. It names no addresses: those live in the code, next to the tests that check them.

## Item 52: Token report card

**Real-world use.** Someone sends you a new token in a chat, or you see one trending. Before you buy,
you paste its address and get one grade, A to F, with a short reason for each check.

**What exists.**
- Other chains have token checkers: Token Sniffer and the DEXTools score (Ethereum and others),
  RugCheck (Solana), GeckoTerminal's pool checks. They look for copies of famous names, owner powers,
  taxes, holder concentration and thin or locked liquidity.
- Koinos: we found no token checker. The pieces exist on this site already, each on its own page:
  the verified token list and look-alike check (item 2), source verification (item 1), upgrade
  transparency (item 5), token holders (item 25), the launch template's settings in words (item 32),
  token locks (item 37), and pool reads for A Few Pools and KoinDX (items 13 and 47).

**How it is built.** The report card adds no check of its own: every reason calls one of those
libraries, so a fix in one tool fixes the report card too. Two small changes made that possible
without copying code: the liquidity positions tool now exports its A Few Pools pool read
(`readAfpPool`), and the token lock's published build fingerprints moved to a file with no
dependencies (`tools/token-lock/src/template.js`), so a read-only page can spot a lock without koilib.

**The grade.** Every token starts at 100. Each reason takes points off: red 35, amber 15, grey
(unknown, or not on a list) 5, green nothing. A is 90 or more, B 75, C 60, D 40, below that F. A copy
of a famous token, or an address that is not a token, is always F. The numbers are in `GRADING` in the
code and on the page, so anyone can see why a token got its grade.

**Choices.**
- Pools and token locks are not counted as people when looking at who holds a token: a pool holding 60%
  is normal, a wallet holding 60% is a risk.
- Holders are graded only when the token's whole history was read (up to 3,000 entries or 25 seconds).
  A partial list shows only recently active accounts and would mislead, so it is marked "not checked"
  and links to the token holders page, which can read all of it.
- Taxes can only be read from the launch template. For any other token the page says so and suggests a
  small test buy and sell.
- Pool depth is the KOIN side of each pool (stablecoin pools converted with the A Few Pools KOIN/vUSDT
  price). A Few Pools is read and shown first, then KoinDX, and the main button is "Swap on A Few Pools".
  There is no swap button for an F.
- Read only: no wallet, no key, nothing sent. The page shows chain text with textContent only.
