# Cross-chain swaps

Swap Koinos tokens for coins on another chain (Ethereum, BNB Chain, Base, Arbitrum, OP, Polygon, Avalanche)
without trusting the other person. Page: https://bawcejawn.github.io/Koinos-Tools/cross-chain-swap/

**Test networks only for now.** Mainnet chain ids are refused by the library and the page.

## How a swap works

Hash time locks (HTLC) on both chains, behind the same secret:

1. The **maker** makes a random 32-byte secret (kept only in the maker's browser) and locks coins on chain A
   for the taker, with `hashlock = SHA-256(secret)` and a 48-hour deadline. The page gives an offer link.
2. The **taker** opens the link. The page reads the maker's lock from chain A and checks it is exactly the
   offer. The taker locks on chain B for the maker, with the same hashlock and a deadline at most 24 hours
   away and always at least 12 hours before the maker's. The page gives a reply link.
3. The maker checks the taker's lock and claims it on chain B with the secret. That makes the secret public.
4. The taker's page reads the secret from chain B and claims the maker's lock on chain A.

If anyone stops, each lock goes back to its sender after its deadline (anyone can press refund). If the maker
loses the secret, nobody can claim: both sides just get refunds. Links carry the offer only, never a node:
a node chosen by someone else could show a lock that does not exist.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/Htlc.ts` | Koinos lock contract (AssemblyScript, template `koinos-tools-htlc/1`). One shared contract per network; no owner, no fee, code can never change. |
| `contract/messages.js` | Its messages, the single source. `node scripts/contract-codegen.js tools/cross-chain-swap/contract` writes the generated files and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the Koinos build (CI rebuilds and checks it). |
| `evm/HtlcSwap.sol` | EVM lock contract (Solidity 0.8.28): native coin and ERC-20, no owner, fee-on-transfer tokens refused, reentrancy guard. |
| `evm/build.js`, `evm/runtime.sha256` | Pinned solc build; fingerprint of the deployed code. Pages accept only contracts whose code matches. |
| `src/chains.js` | The test networks, Circle's test USDC addresses, and `DEPLOYMENTS` (empty until contracts are put on public test networks). |
| `src/swap.js` | The swap steps as pure functions: offer links, deadlines, the checks before each step. |
| `src/evm.js` | EVM reads (read methods only) and transactions the person's own wallet (MetaMask) signs. |
| `src/koinos.js` | Koinos reads and transactions signed in Kondor (reuses the escrow's checked send). |
| `test/` | Fast tests (`npm test`). |
| `e2e/swap.e2e.js` | A local Koinos chain (Docker) and a local EVM chain (hardhat node), swaps both ways, refunds, attacks, the page in a browser (`npm run test:cross-chain-swap`). |

## Build and test

```sh
npm run build:htlc-contract   # Koinos contract with the pinned compiler
npm run build:htlc-evm        # EVM contract with the pinned solc
npm run test:cross-chain-swap # both local chains + the page in Chromium (needs Docker)
```

## Put it on a test network

Use the page's "Put the swap contract on a test network" section. Koinos: a NEW Kondor account becomes the
contract (the KOIN it holds for Mana stays there for good). EVM: MetaMask sends the published build, then the
page checks the new contract's code. The Koinos account must never have given a token allowance (one given before
set-up survives sealing); the page refuses such an account, and refuses to lock tokens in a contract whose
address has an allowance on them. `lock` accepts only a direct call or the sender's own smart wallet. Once a contract is on a public test network, its address can go in
`DEPLOYMENTS` in `src/chains.js` so nobody has to type it.

## Before any mainnet use

An independent review (2026-12-05) found these must be settled first; they are fine on test networks:

- The maker's secret is kept in the browser's localStorage. Every repo of `bawcejawn.github.io` shares that
  storage, so a bug in any of them could read it while the maker's lock is open. Keep it encrypted, or only in
  memory with a copied backup.
- A claim that lands after its deadline fails but still shows the secret. The maker's page claims only with at
  least 60 minutes left; busy chains may need more.
- Tokens that can pause or block transfers (USDC can) could stop a claim until the refund opens.

Built on the ideas of fbslo's [Koinos Atomic Swaps](https://github.com/fbslo/koinos-atomic-swaps) (MIT); written
fresh, no file copied.
