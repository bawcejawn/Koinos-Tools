# Sources for the token airdrop

Research note, 2026-12-05, for the token airdrop (roadmap item 28). Carl asked for "an actual airdrop
tool, similar to what Koin Crew built some time ago": pick a token, upload a list of addresses and
send, or send to a token's whole holder list, and only for tokens that pass a full contract audit
from this site's tools.

## Item 28: Token airdrop

**What exists in the Koinos community**

- **Koin Crew's airdrop tool.** Carl remembers it; we could not find its page or its code online
  (koincrew.com could not be read from here, and GitHub has no public repo for it). Nothing to link
  or build on.
- **[koinos/koinos-airdrop-tool](https://github.com/koinos/koinos-airdrop-tool)** (MIT, last change
  2022-10-31). Despite the name, it is the script that read ERC-20 KOIN balances on Ethereum to make
  the snapshot for Koinos mainnet's start. It does not send tokens. Nothing reused.
- **A Few Pools and Knode Games** have no airdrop code (GitHub code search for "airdrop" found
  nothing in either repo).
- **Other chains** have "multisender" tools (for example Bitbond Token Tool). On Ethereum they need a
  special contract, because one transaction makes one call. Koinos does not: one transaction holds
  many operations, so a batch of plain `transfer` calls is enough, and no new contract is deployed.

**What this site already had, and the airdrop reuses**

- Audit gate: the wallet safety scanner's read-only readers, the token list's look-alike check and
  code templates, source verification records, and upgrade transparency's "who can change it".
- Holder lists: the token holders tool's history reader (and its saved holders files).
- Sending: koilib fixes (Mana from a dry run, plain-word errors, a node timeout), the back-to-back
  research's pending-nonce counting (up to 10 waiting transactions per account), and the allowance
  checker's checks (network, exact 64-bit numbers, the wallet signs exactly what was built).

**Measured on the local test chain** (Koinos Box KCS-4 token, chain v1.5.2)

- One transfer uses about 1.31 million rc of Mana (0.0131 Mana), the same for a new or an existing
  recipient.
- At most 76 transfers fit in one transaction: the 77th exceeds the compute limit per block
  (100,000,000). The tool sends 40 per transaction and halves that when the free test run says it
  does not fit.
