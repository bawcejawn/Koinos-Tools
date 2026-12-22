# Cross-chain swaps

Swap coins between two chains without trusting the other person: Koinos and an EVM chain (Ethereum, BNB Chain,
Base, Arbitrum, OP, Polygon, Avalanche), or two EVM chains with no Koinos side at all (Base and Ethereum, say). Page: https://koinos-tools.pages.dev/cross-chain-swap/

**Test networks for now.** Mainnets are listed but behind a switch that is **off** (`MAINNET.swaps` in
`src/chains.js`): no new lock on a mainnet, in the library or on the page. People use these swaps with real coins on
[A Few Pools](https://afewpools.com/cross-chain.html) (Carl's site); this page is the open reference and free test-network practice.

## How a swap works

Hash time locks (HTLC) on both chains, behind the same secret:

1. The **maker** makes a random 32-byte secret and saves a **swap backup** (a file or a copied line with the
   secret and the terms) BEFORE locking coins on chain A for the taker, with `hashlock = SHA-256(secret)` and a
   48-hour deadline. The page gives an offer link.
2. The **taker** opens the link. The page reads the maker's lock from chain A and checks it is exactly the
   offer, and that each token would pay its receiver now. The taker locks on chain B for the maker, with the same
   hashlock and a deadline at most 24 hours (at least 8) away and always at least 12 hours before the maker's. The
   page gives a reply link.
3. The maker loads the backup, checks the taker's lock against the backup's terms, and claims it on chain B with
   the secret, with at least 3 hours left. That makes the secret public.
4. The taker's page reads the secret from chain B and claims the maker's lock on chain A.

If anyone stops, each lock goes back to its sender after its deadline (anyone can press refund, also someone with
no backup). A sender whose own address can no longer receive the coins (a token froze it) can instead send the
refund to another wallet of theirs with `refund_to` / `refundTo` (the sender only, from the deadline on; audit
AB-115; the library has it, the page does not show it yet). If the maker loses the backup, nobody can claim: both sides just get refunds. Links carry the offer only, never a node:
a node chosen by someone else could show a lock that does not exist.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/Htlc.ts` | Koinos lock contract (AssemblyScript, template `koinos-tools-htlc/3`; a sender locks with a hashlock only once). One shared contract per network; no owner, no fee, code can never change. |
| `contract/messages.js` | Its messages, the single source. `node scripts/contract-codegen.js tools/cross-chain-swap/contract` writes the generated files and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the Koinos build (`npm run test:cross-chain-swap` rebuilds and checks it). |
| `evm/HtlcSwap.sol` | EVM lock contract (Solidity 0.8.28, template `koinos-tools-htlc/4`): native coin and ERC-20, no owner, fee-on-transfer tokens refused, reentrancy guard; a claim whose payment is refused still counts and the payment waits for `payOut`. |
| `evm/build.js`, `evm/runtime.sha256`, `evm/creation.sha256` | Pinned solc build; fingerprints of the deployed code (pages accept only contracts whose code matches) and of the creation code the deploy step may send (AB-151). |
| `src/chains.js` | Test networks and mainnets, Circle's USDC addresses, `DEPLOYMENTS` (empty until Carl deploys), and the `MAINNET` switch (off). |
| `src/swap.js` | The swap steps as pure functions: offer links, deadlines, the swap backup, the checks before each step, and `planActions` (which buttons show). |
| `src/claim.js` | The claim step as one function, `claimSwap` (and `payOutSwap`), easy for another app to wrap. |
| `src/finality.js` | Final blocks only (AB-110): a first claim and the taker's lock wait until the lock they rely on is in a final block; a refund waits until its deadline is. |
| `src/second-node.js` | The second node of each mainnet chain, and the check that reads a lock again there before a first claim or the taker's lock (AB-148). |
| `testing/test-overrides.js` | The test-only key that lets tests turn the switch on (AB-120). Never shipped to the site; registers only in Node. |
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

Extra checks on the EVM contract (run both before merging a change to it):

```sh
npm run test:evm-fuzz # random actions: 3,000 random locks, claims, refunds, payOuts, freezes, pauses and clock jumps
npm run scan:evm      # Slither static scan (needs Python with slither-analyzer and solc-select)
```

The fuzz test keeps a simple model of the rules and checks after every step that the contract agreed with it
(succeeded or refused), and that it holds exactly the coins of its open locks and waiting payments, per token.
`FUZZ_SEED` and `FUZZ_STEPS` replay or lengthen a run.

Slither's notes that are left out on purpose (`evm/slither.config.json`), so that any NEW finding fails `npm run scan:evm` (run by hand; no longer a CI job, audit AB-144):
- `reentrancy-balance`, `reentrancy-benign`, `reentrancy-events`: `lock` reads the balance, calls the token,
  then writes the lock. Every changing function takes the same `once` lock first, so a token can't call back
  into `lock`, `claim`, `refund`, `refundTo` or `payOut` during that call (the end-to-end test has a reentering token).
  The balance is read before and after on purpose: it is how fee-on-transfer tokens are refused.
- `incorrect-equality`: the exact `==` amount checks are the point (a token must move exactly the amount).
- `timestamp`: deadlines are block times by design; minutes of miner drift don't matter for 1-hour+ locks.
- `assembly`, `low-level-calls`, `too-many-digits`: the bounded-gas payment and balance reads need them.

## Put it on a test network

Use the page's "Put the swap contract on a test network" section. Koinos: a NEW Kondor account becomes the
contract (the KOIN it holds for Mana stays there for good). EVM: MetaMask sends the published build, then the
page checks the new contract's code. The Koinos account must never have given a token allowance (one given before
set-up survives sealing); the page refuses such an account, and refuses to lock tokens in a contract whose
address has an allowance on them. `lock` accepts only a direct call or the sender's own smart wallet. Once a contract is on a public test network, its address can go in
`DEPLOYMENTS` in `src/chains.js` so nobody has to type it.

## Made safe for mainnet (2026-12-06)

An independent review (2026-12-05) found three things to settle before real money. Each is fixed and tested
(`test/safety.test.js`, and on two local chains in `e2e/swap.e2e.js`):

1. **The secret is not kept in the browser.** It used to sit in localStorage, which every repo on
   `bawcejawn.github.io` shares. Now the maker saves a swap backup (download or copy) before locking, and loads it to
   claim. It lives in the page's memory only. The page removes secrets an older version left behind.
2. **A late claim can't give the other side both halves.** A claim that lands after its deadline fails but still
   shows the secret. So the maker claims only with 3 hours or more left (`CLAIM_SAFETY_HOURS`), the taker never
   locks for less than 8 hours, and the taker keeps at least 12 hours after the maker's deadline line. Too late? The
   page says don't claim, and anyone can refund every open lock once its deadline passes, also a maker who lost the
   backup.
3. **A frozen or paused token (USDC) can't trap the other side.** Before anything is locked, and before the first
   claim, the page asks the token whether it would pay the receiver now (`canReceive`: a read, the secret is never
   sent). If the freeze still lands in between, EVM contract version 2 records the claim anyway and keeps the payment
   for the receiver until `payOut` succeeds (anyone can press it; it can only go to the receiver, so a freeze is
   respected and never dodged). On Koinos, mainnet allows KOIN only, which can't be frozen.

Still true on any chain: if a token's issuer freezes the swap contract itself, its payments wait until unfrozen.

Also from the independent review (2026-12-06): a first claim must match the maker's backup terms inside
`claimSwap` too; "a claim was sent" is kept in memory only (or ticked by the person), never in shared storage; once
the maker's own lock was claimed, the maker may claim at once; a Koinos claim skips the signed dry run (the node
would hold a signed claim it could send late) and re-checks the deadline after the wallet signs; an EVM claim sends
its own gas limit, so the wallet need not show the secret to a node to estimate it. Mainnet allows only listed
tokens: a token that reverts in odd ways could still make a claim fail, so adding one needs a review.
A second review round (2026-12-06) added: only a claimed lock with the swap's own hashlock counts as "the secret is
public" (a reply link can name any lock number); the backup in memory gains the lock number once locked; a first
claim must be on the offer's own chain and contract; Arbitrum claims get a higher gas limit; a Koinos claim uses
the payer's free Mana (5 to 30 million rc).

The stress-test review (2026-12-06) added four more:

- **Koinos mainnet claims and refunds touch KOIN locks only** (`assertListedLockToken`), so a lock made with a fake
  token can't run its code inside your transaction.
- **The EVM payment gets a fixed amount of gas** (`PAY_GAS`, 200,000, and 50,000 for each balance read around it).
  A receiver or token that burns all its gas can only make the payment wait; it can't make the claim fail. A claim
  sent with too little gas for that reverts as a whole ("not enough gas"), so nobody can force a payment into
  waiting by picking a low gas limit. The page sends 600,000 (`CLAIM_GAS`).
- **Odd token behaviour leaves the payment waiting**: a transfer that reverts (even with a huge answer: the
  contract copies at most 32 bytes of any answer), returns false or strange data, or a `balanceOf` that fails before
  the payment. The contract trusts only the balance change. Two cases still revert the claim, on purpose: the
  balance read after the transfer fails, or the token moved a different amount than asked (or its balance rose).
  Not knowing what moved, marking it paid or waiting could pay twice from other locks' coins. A token off the list
  can always make a claim revert this way, which is why mainnet allows only the chain's own coin and Circle USDC.
- **Before a first claim, the page checks the payment fits** (`canReceive` with `PAY_CHECK_GAS`: an `eth_call` of
  the transfer sent as the swap contract, with half of `PAY_GAS` plus 21,000; no secret). If it doesn't fit, the
  page says don't claim now. It is a read, not `eth_estimateGas`, because on Arbitrum an estimate also counts the
  cost of posting to Ethereum, which a payment inside the contract never pays.
  Before Arbitrum goes live, check once (read only) that a 0-amount USDC transfer read with `PAY_CHECK_GAS` works
  on an Arbitrum public node; if not, give Arbitrum its own value, like `CLAIM_GAS_BY_CHAIN`.

Known limits: an EVM wallet signs and sends in one step, so a wallet window left open for hours can still send a
late claim (the page says to confirm right away). Wallets that simulate transactions may show the claim to their
own service before you confirm.

## The mainnet switch (off)

`MAINNET.swaps` in `src/chains.js` is `false`. While off: no new lock on any mainnet (the library refuses, the
page's "Real money" choice is greyed out). Claims, refunds and `payOut` are never blocked, so turning it off again
never traps coins. On mainnet only the listed contracts (`DEPLOYMENTS`) and known tokens (each chain's own coin,
Circle's USDC, KOIN) are allowed: an offer link naming another contract is refused when it is read (`checkOffer`),
when the page checks its contracts (`assertListedContract`), and again on every new lock and approval
(`assertCanLock(chain, { contract })`), because a copy put on chain by other creation code can hold planted locks
(audit AFP-O01). To go live (Carl's steps; Claude never deploys on mainnet):

1. Deploy the contracts yourself from the page's "Put the swap contract on a network" section (pick a chain marked
   MAINNET and tick the real-money box), on Koinos and each EVM chain you want.
2. Send Claude the addresses. One reviewed pull request adds them to `DEPLOYMENTS` and turns `MAINNET.swaps` on
   (a test refuses the switch without listed contracts).

## A Few Pools' Koinos lock with a fee, and Koinos mainnet (A Few Pools audit, 2026-12-15)

Mainnet swaps belong to A Few Pools, which adds its fee; Koinos Tools charges none. `src/koinos.js` can use A Few
Pools' sealed Koinos lock `afp-htlc/1` (this contract plus a fee kept at the claim) safely:

- **AB-186:** a lock's `fee` (field 15) is read (`normalizeKoinosLock`), and the lock contract's fee settings (fee
  wallet and fee, fixed at upload) must be exactly the ones the page passes as
  `fees: { feeTo, feeBps, caps, tokens }`, or no new lock is made. The per-token fee caps and the list of tokens that
  can be locked are compared too (AB-281; both are required on Koinos mainnet). `deployKoinosHtlc` refuses this
  contract: its settings must go in with the upload, which A Few Pools' own deploy script does (AB-283). The fee wallet is never a side of a swap: no lock pays it and no claim goes into it (the EVM fee
  contract refuses such a lock too). The ABI is `src/fee-abi.js`, built in. Its build fingerprint goes into
  `TEMPLATE_CODE` in a reviewed pull request once A Few Pools publishes it.
- **AB-114:** on Koinos mainnet a new lock goes only into a build in `MAINNET_TEMPLATES` (`afp-htlc/1`), never into
  Koinos Tools' own fee-less `koinos-tools-htlc/3`. Claims and refunds of coins already locked are never refused.

## Final blocks only (AB-110, A Few Pools audit, 2026-12-15)

A lock in a block that is not final yet can still be undone. So nothing that gives value away acts on one:

- A first claim (it puts the secret on chain) waits until the lock is in a final block on both nodes
  (`claimSwap` reads EVM `finalized` with `evmFinalNow`, Koinos's last irreversible block with `koinosFinalNow`),
  and reads the lock again right before the claim is sent: any change stops it.
- The taker locks only for a maker's lock in a final block (the page checks both nodes).
- A refund waits until its deadline is in a final block (Koinos: `sendKoinosAction`; EVM: `evmRefundProblem`).
- Claims after the secret is public are not held back: the secret is out, so waiting only helps the other side.

Apps that wrap these steps get the rules for free; apps that send their own transactions use `finalityProblem` and
`refundTimeProblem` from `src/finality.js`.

## Wrapping the claim step

`claimSwap({ chain, contract, id, secret, secretPublic, ...wallet })` in `src/claim.js` does every check, has the
person's wallet send the claim, and answers `{ lock, hash, payout: 'paid' | 'waiting' }`. An app that adds its own
fee (A Few Pools plans 0.3% on a successful swap) calls it and acts on that answer; nothing here takes a fee.
A first claim (`secretPublic` false) also needs a second node on a mainnet: `secondUrl` (EVM) or `secondNodeUrl` and
`secondProvider` (Koinos), another site than the first node; `SECOND_RPC` in `src/second-node.js` lists one per chain
(AB-148). Before the taker locks, read the maker's lock on that second node too (`confirmLockOnSecondNode`), and look
for the taker's own earlier lock with `findEvmLock` / `readHashlockUsed` or `findKoinosLock` (AB-149).

Built on the ideas of fbslo's [Koinos Atomic Swaps](https://github.com/fbslo/koinos-atomic-swaps) (MIT); written
fresh, no file copied.
