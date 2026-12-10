# FLOUR: the picture book's taxed reward token

FLOUR is made like BUN (`tools/book-rewards`): coins come only from claiming one of its airdrops, once per wallet,
and its airdrop info reads exactly like BUN's, so the book and its Mana sponsor treat both the same.

On top (Carl, 2026-12-07): a **2% buy tax and 2% sell tax** on trades with pools the owner marks (A Few Pools'
pool contract is marked at set-up). All of the tax goes into the FLOUR/BUN pool:

- A buy (FLOUR coming from a marked pool) arrives 2% short. A sell (FLOUR going to a marked pool) costs 2% on top,
  so the pool gets exactly what it priced. Wallet to wallet, pool to pool and the owner are never taxed.
- The tax waits in the token. `run` (anyone, once per block) takes at most 0.5% of the pool's FLOUR, swaps half for
  BUN on A Few Pools and adds both halves to the FLOUR/BUN pool. The pool shares stay in the token: no method takes
  them out.
- The owner (one wallet) can only lower the taxes, mark or unmark pool contracts (at most 10), and hand over or give up
  the role. Nobody can mint, raise the taxes, change the pool or BUN, or move anyone's coins.

Reading FLOUR (`readFlour`) calls it proven only when its set-up proof checks out and the FLOUR address has given no
BUN allowance to anyone but its own pool (audit AB-026): an allowance given by the key before sealing would let that
spender take the BUN waiting for runs. The pool's allowance is set during a run and back to 0 at its end. Pool shares
have no allowances (A Few Pools moves shares only when `from` signs, and sealed FLOUR signs only its own calls).

Good to know (audit 2026-12-09):

- **The lock is only as strong as A Few Pools.** The pool shares sit in FLOUR for good, but the shares are held by A
  Few Pools' pool contract, and whoever can upgrade that contract controls what they are worth. Unmarking the pool
  stops new tax; it does not stop `run` adding tax that is already waiting.
- **Signing for an app can move FLOUR,** as with KOIN and every KCS-4 token (see `tools/book-rewards`).
- **Fresh wallets can farm the airdrops.** Each new wallet can claim each airdrop once, paid by the book's sponsor.
  The sponsor's KOIN caps how fast. Never pair FLOUR or BUN with KOIN in a pool.

Set-up is one transaction from a new Kondor account on the book set-up page (`site/book-setup/`): the upload with all
three "authorizes" switches on, then `initialize`. After that the account's key can do nothing.

```sh
npm run build:book-flour-contract   # build it (the build must match contract/wasm.sha256)
npm run test:book-flour             # end to end on a local chain with A Few Pools' real pool (needs Docker)
```

`contract/messages.js` is the single source: `node scripts/contract-codegen.js tools/book-flour/contract` writes the
generated files, and `test/contract.test.js` checks they are up to date. Review notes: `docs/mainnet-readiness.md`.
