# Sources for airdrop claims

Research note, 2026-12-05, for airdrop claims (roadmap item 37). Carl asked for a claim page next to
direct sending: "Person doing airdrop can pay the mana and send everything or users can claim. Also a
spot users can search their address and see if any airdrop claims are available", with an expiration
option ("know if those airdropped tokens will always have a chance to enter circulation or after a time
period they expire and lock forever") and "a confident burn address".

## Item 43: Airdrop claims

**What exists in the Koinos community**

- **Koinos' own `claim` system contract** ([koinos-proto `contracts/claim`](https://beta.pkg.go.dev/github.com/koinos/koinos-proto-golang/v2@v2.1.0/koinos/contracts/claim)):
  the one-time claim of mainnet KOIN by ERC-20 KOIN holders at launch, proved with Ethereum signatures.
  KOIN only, fixed list, not reusable for other airdrops.
- **[joticajulian/wkoin-claim](https://awesome.ecosyste.ms/projects/github.com%2Fjoticajulian%2Fwkoin-claim)**:
  a claim for wrapped KOIN, for one token. Not a general airdrop claim.
- No general, reusable claim contract or claim page for any KCS-4 token was found (GitHub topic
  `koinos`, npm, docs.koinos.io). Other chains use Merkle-proof "claimdrops"
  ([Cyfrin's example](https://cyfrin.io/glossary/merkle-airdrop-solidity-code-example),
  [MANTRA claimdrop](https://docs.mantrachain.io/mantra-smart-contracts/claimdrop_contract)).
- No known Koinos burn address was found. Instead of an address "nobody has the key to", unclaimed
  tokens are burned with the token's own `burn` (the supply goes down) or stay in a contract whose code
  can never change and that can never move them: provable from the code and its upload settings.

**Choices (decided with Carl, 2026-12-05)**

- The list is kept **in the contract**, not as a Merkle file: the address search then finds every
  claim with nothing to host or publish. Measured on the local chain: about 72,300 Mana units (rc) per
  address stored, against about 1,315,600 per direct transfer, so the sender pays about 18 times less.
- **One shared contract** for everyone (Carl uploads it once on mainnet), so one search covers all
  airdrops.
- **Expiry**: never, or a date at least 1 day and at most 10 years away. After it, claims stop and the
  rest never goes back to the sender: `burn_expired` (anyone can call it) burns it, or, for a token
  without a public burn (like the Koinos Box token 3.0.0), it stays locked forever.
- **Deposit check**: the tokens are sent to the contract and `create` is called in the same
  transaction; the contract checks its own balance covers every airdrop of that token, so it never
  trusts a number and needs no allowance (Koinos contracts cannot spend a plain wallet's tokens as the
  caller anyway).
- **Code lock**: uploaded with `authorizes_call_contract`, `authorizes_transaction_application` and
  `authorizes_upload_contract` all on; `authorize()` refuses new code and transactions as the contract,
  and allows a token move only when the contract itself is the caller. Tested: its own key can neither
  upload new code nor move a token out.
- **The claim page only claims tokens that pass the airdrop tool's checks**, because a claim runs the
  token's code inside a transaction the person signs.

**What was reused from this site**: the audit gate and list parsing of the [airdrop tool](airdrop-sources.md)
(item 31), its nonce-pinned recovery (`resolveUnknown`, `findInBlocks`), and the generator pattern of the
token launch template (messages.js → AssemblyScript, .proto and ABI, no protoc).

## First-come airdrops with shrinking amounts (Carl, 2026-12-06)

Carl asked for claims whose amount depends on the order they come in: a fixed number of claims where the
first gets a set amount and each next one less (the last the least), or each claim getting a fixed percent of
what is left. Checked first (2026-12-06):

- Koinos: the known claim contracts (the KOIN snapshot claim, joticajulian's
  [wkoin-claim](https://awesome.ecosyste.ms/projects/github.com%2Fjoticajulian%2Fwkoin-claim)) pay fixed amounts
  from a list. Nothing on Koinos found that shrinks the amount by claim order.
- Elsewhere, first-come "faucet" drops are a known bot target (see
  [Airdrops: Giving Money Away Is Harder Than It Seems](https://arxiv.org/html/2312.02752)): one wallet can
  pretend to be many. So the contract adds one claim per wallet, a signature and a direct call from the
  claiming wallet, and an optional "holders of token X only" rule; the page says plainly what these can't stop.

Built into the shared claims contract as build 2 (`mode` 1 and 2), our own code, MIT.
