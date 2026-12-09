# Book Mana sponsor

Pays the Mana for picture book readers' reward claims, so a brand-new wallet with **no KOIN** can claim its
BUN and FLOUR. It pays for nothing else. Carl funds it with KOIN; its Mana comes from that KOIN and refills
over about 5 days, which caps what it can spend in a day no matter how many wallets someone makes.

How a sponsored claim looks: one transaction, `payer` = the sponsor, `payee` = the reader (the reader signs and
their own nonce is used), one operation = `claim` on BUN or FLOUR for the reader's own wallet, and a Mana limit
between `min_rc` and `max_rc`. Before paying, the chain asks the sponsor contract, and it says yes only when:

- the transaction has exactly one operation, a `claim` on one of its reward tokens;
- the claim is for the payee's own wallet;
- the claim will work: not claimed yet, the airdrop is not full, the wallet holds what it needs (it asks the
  token), so the sponsor never pays for a claim that fails;
- the Mana limit is between `min_rc` and `max_rc` (a BUN claim uses about 2.5 million Mana on a local chain, the
  costliest claim there can be about 3.4 million; `min_rc` stops a transaction from running out of Mana and
  failing at the sponsor's cost, so the set-up code asks for at least 7 million);
- it is the reader's next transaction by chain state (nonce = the chain's + 1), so one wallet can not queue many
  copies of a claim that each hold back the sponsor's Mana. A reader sends one sponsored claim at a time;
- nothing is padded: the nonce is in its shortest form and the whole transaction is byte for byte what its
  fields encode to (under 1 KB), because the chain charges every byte to the sponsor before the claim runs.

Rules (tokens, Mana limits, owner) are fixed forever at set up. The owner can only take KOIN back out
(`withdraw`, signed from the owner's own wallet). The code is locked forever: all three "authorizes" switches
on, and after set up the sponsor's own key can do nothing.

Good to know: anyone can make new wallets and claim BUN with the sponsor paying. That is Carl's design (BUN has
no fixed supply, every wallet claims each airdrop once). The sponsor's Mana refill is the daily limit; a capped
airdrop (`max_claims`) limits a token's total.

| File | What |
| --- | --- |
| `contract/assembly/BookSponsor.ts` | The contract (AssemblyScript). `contract/messages.js` is the one source for its messages; `node scripts/contract-codegen.js tools/book-sponsor/contract` writes the rest. |
| `contract/wasm.sha256` | The published build. `src/sponsor.js` refuses any other code. |
| `src/sponsor.js` | Set up (`setupSponsor`), read and prove (`readSponsor`), `wouldSponsor`, `buildSponsoredClaim` + `verifySponsoredClaim`, `buildWithdraw`. |
| `e2e/book-sponsor.e2e.js` | Everything on a real local chain next to BUN and FLOUR: `npm run test:book-sponsor` (needs Docker). |

Only send it KOIN (audit AB-027). `withdraw` moves only the KOIN set at set up, so **any other token sent to the
sponsor (BUN, FLOUR, anything) is stuck there forever**: no method can move it and the code can never change. The
sponsor's own `authorize` says yes to a contract call only when the caller is the sponsor itself; the one call it makes
that moves anything is `withdraw`'s KOIN transfer to the owner, so that rule gives no one else a way in.

Setting it up on mainnet is Carl's job, with Kondor, from a NEW empty account (any KOIN sent there later is only
for Mana, and only the owner can take it back out). The book's mainnet guide has the click-by-click steps.
