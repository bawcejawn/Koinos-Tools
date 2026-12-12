# What we learned from auditing every Koinos contract

Chain memory (Carl's whole-chain scan to block 41,649,700) lists 1,739 contracts but only 329 different codes.
We read the code of 321 of those 329 codes from a public node (read only, in a GitHub Action), found the
functions each code answers (every one whose name we know: about 1,000 names from all uploaded ABIs), matched
codes to public builds, and wrote what each one can do in plain words:
[`site/known-contracts/code-audit.json`](../../site/known-contracts/code-audit.json). How: [tools/contract-audit](../../tools/contract-audit/).

## The big picture

- **Five codes run 1,290 of the 1,739 contracts.** KoinDX pool shares (653), Veive smart accounts in two versions
  (211 + 186), the KoinCity token template (204) and one more token code (36). Most of Koinos is copies.
- **397 contracts are Veive smart wallets** (passkey and module wallets), matched byte for byte to
  `@veive-io/account-as` 1.1.1 and 2.0.0 on npm. Before this audit they were 397 unknown addresses.
- **27 codes match a public build** (npm or GitHub): Veive modules, Koinos Box (Fogata pools, Mana sharer, VAPOR,
  burn helper), the Discover Koinos token and NFT templates, a post-quantum wallet, Koinos test contracts.
- **58 codes have a known name with a source link, 195 a likely kind from their functions** (token, NFT, pool,
  smart wallet...), 76 are still unidentified (88 contracts). Names marked likely never guess a project. A build
  in just any GitHub repo only counts as "same code as a build in ...", since anyone can publish one.

## Safety findings

- **Almost no contract hides a known function from its own ABI.** We compared each code's functions with the ABI
  uploaded with it: only one smart wallet answers two (approve, execute_user) that its ABI leaves out. Ten codes
  also answer function numbers nobody can name; they are marked "watch". Five codes could not be read this way
  at all, and are marked "unknown", never "fine".
- **79 of the 307 tokens we could read (pool shares left out) can still mint more coins.** The KoinCity
  template (204 contracts) has a `mint`, but it works only while the supply is 0, and its code has no
  `authorize`, so nobody can replace it (read by hand on 2026-12-10:
  [koincity-token-template.md](../research/koincity-token-template.md); our first count, 282, wrongly
  counted those 203 tokens as mintable). The report card says so per token.
- **Pause and block lists are rare:** 20 contracts (12 codes) can be paused: 14 KOIN staking pools, Knode
  Games' own vault and swap desk, and a few others. None has a block list; 4 keep an allow list (mostly NFT
  mint lists). 3 take a fee or tax.
- **10 new look-alike tokens found and added to the token list:** two fake KOINDX tokens and a second BTK made with
  the KoinCity template, two extra VHPs plus VHP's old genesis copy, a second QUACK, another BTK, two FAITHs.
- **The ABI registry is honest:** every function its ABIs list is answered by the real code on chain (a test now
  checks this every run). For 4 other codes (12 contracts) the ABI lists functions we could not find in the
  code: either the ABI is out of date or the code picks functions in a way our reader misses.

## Where it shows up now

- **Wallet safety scanner:** tokens you hold whose code can mint, pause or block are explained; unknown contracts
  you gave an allowance get a name ("Its code is: Veive smart account 2.0.0"). A copy of a listed app's code at
  another address never borrows the app's name.
- **Token report card:** a new "Powers" line (can mint more, can pause, can block, hidden functions) and "known
  code" when the code matches a public build.
- **Contract diff:** each version shows what its code is, and the page says what the current code can do.
- **Known contracts page:** paste any mainnet contract address to see what its code can do, even if it is not on
  the list; every known contract shows its powers.
- **Chain memory page (item 34, other thread):** will read the same file for family names and functions.

## Not done yet

- 8 codes could not be read from the public node this time (KOIN, VHP, Proof of Burn, Koinos Fund, the two A Few
  Pools contracts and two others). They keep their names from our lists; the monthly run retries every upload.
- 76 codes are unidentified. Projects can claim theirs by publishing source (source verification) or a build.
- The upgrade watch list was not changed: it already holds the system contracts, Carl's apps and the verified
  tokens. 180 contracts were upgraded at least once; the busiest unnamed one 135 times (a smart wallet).
