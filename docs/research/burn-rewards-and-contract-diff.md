# Burn rewards and contract diff: what exists already

Checked 2026-12-05, before building items 35 and 36 (Carl's "must have" list).

## Item 35: Burn and block reward calculator

What already exists:

- **Koinos docs** explain Proof-of-Burn and tokenomics in words
  ([proof of burn](https://docs.koinos.io/architecture/proof-of-burn),
  [tokenomics](https://docs.koinos.io/overview/tokenomics),
  [block production guide](https://docs.koinos.io/validators/guides/block-production)), but give no per-block
  formula and no calculator.
- **The PoB contract source** ([Pob.ts](https://github.com/koinos/koinos-contracts-as/blob/master/contracts/pob/assembly/Pob.ts))
  is the real rule: new KOIN per block from the virtual supply (KOIN + VHP), half to the Koinos Fund in
  the current version, and a share of the producer's VHP turned back into KOIN each block. The tool
  copies this math exactly and checks it against real mainnet blocks every week.
- **Fogata** ([announcement](https://hive.blog/koinos/@jga/fogata)) is the best-known burn pool system;
  pools show their own returns. We link to it as an option and do not copy it.
- **Staking Rewards** ([koinos](https://www.stakingrewards.com/asset/koinos)) shows one headline rate,
  closed source, not from live chain reads.

Nothing open reads the live chain numbers, works out a personal estimate (blocks a day, reward, VHP
turning back) and checks itself against real blocks, so we build that. It stays apart from the Mana
calculator (different question), linking to it because burned KOIN gives no Mana.

## Item 36: Contract diff

What already exists:

- Our own **upgrade transparency** tool reads a contract's upload history and fingerprints, and the
  **ABI registry** cleans ABIs and compares two by method names. The diff tool builds on both.
- Block explorers show a contract's current ABI and transactions, but not a
  side-by-side of two versions.

Nothing compares two versions of a Koinos contract (or two contracts) by fingerprint, size, upgrade
rights and ABI methods, so we build that, read only.
