# Escrow for OTC and P2P deals

Swap Koinos tokens with someone you don't have to trust. Page:
https://koinos-tools.pages.dev/escrow/

- The **maker** puts tokens in and says what they want for them, who may take the deal (one wallet, or
  anyone) and until when.
- The **taker** pays, and in that same step the maker gets the payment and the taker gets the maker's
  tokens. Both happen or neither does.
- The maker can cancel until the deal is taken. After the deadline anyone can send the maker's tokens
  back to the maker.
- No owner, no fee, no pause, and the code can never change. Tokens only ever go to a deal's own maker
  or taker. Tokens that keep a fee on transfers are refused.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/Escrow.ts` | The contract (AssemblyScript, template `koinos-tools-escrow/2`; the live mainnet escrow runs version 1, see "Versions" below). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/escrow/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `escrow.proto`, `escrow-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. `npm run test:escrow` rebuilds the contract and checks it. |
| `src/escrow.js` | Read deals, put them in plain words, build, check and send actions (browser and Node.js). |
| `test/` | Fast tests (`npm test`). |
| `e2e/escrow.e2e.js` | Everything on a real local chain, plus the page in a browser (`npm run test:escrow`, needs Docker). |

## Build and test

```sh
npm run build:escrow-contract   # pinned compiler; prints nothing new if the fingerprint is unchanged
npm run test:escrow             # local chain in Docker + the page in Chromium
```

## Put it on a network

One escrow serves everyone on a network. The page's "Put the escrow on a network" section uploads the
published build from a NEW Kondor account (that account's address becomes the escrow). The KOIN that
account holds for Mana stays there for good: nobody can move it. The page does this on test chains only.

On mainnet the escrow is pinned: `DEPLOYMENTS.mainnet` in `src/escrow.js` (Koinos) and `ESCROW_DEPLOYMENTS` in
`src/evm-escrow.js` (EVM chains, with the fee wallet). The page and the library use no other address there, and a
`?escrow=` link is ignored on mainnet. Passing the code check is not enough on its own: a copy of the same code at
another address could hold deals written into its storage before it was sealed. A new escrow version goes live
only by changing those pins in a reviewed pull request.

The account must never have given a token allowance: an allowance given by its key before the upload survives
sealing, so that spender could take tokens people put in. The page refuses such an account, and refuses to put
tokens into an escrow whose address has an allowance on them (`tools/allowances/src/sealed.js`). The contract
also accepts make, take and cancel only as a direct call (or from the person's own smart wallet), never from
another contract running in a transaction the person signed.

## On EVM chains (Base, Ethereum, ...): A Few Pools' escrow with a fee

`evm/EscrowFee.sol` (template `afp-escrow-fee/3`; the live Base escrow runs version 1, which is retired: its take names only the deal number, so the library builds no make or take for it, only cancel and return (audit AB-124)) is the same deal for EVM chains, built for A Few Pools
(afewpools.com/escrow.html), which charges a fee:

- The maker puts a token or the chain's own coin in; the taker pays and gets it in one transaction, or nothing happens.
- The taker's transaction carries the fee: at most 0.15% of what they pay (on top) and at most 0.15% of what they
  get (taken out of it), both to the fee wallet set when the contract is put on a chain (`feeTo`, never changes). The
  maker always gets exactly the price they asked. No fee unless the deal is taken.
- No owner, no pause, no upgrade. Cancel (maker, until taken) and return after the deadline (anyone) always give the
  maker's tokens back. Fee-on-transfer tokens are refused, and on a take every receiver must get exactly its amount.
  With no owner there is no rescue, but in version 2 a maker whose address a token froze (USDC and USDT can) can
  cancel with `cancelTo` and have the deposit sent to another wallet of theirs. One contract per chain; the same code on every chain.
- Pages must check the code fingerprint (`evm/runtime-fee.sha256`) and `feeTo` separately, read deals from the chain,
  offer only known tokens (no rebasing tokens), and approve exactly what the next step pulls. `src/evm-escrow.js` does
  the reads, the checks and the transactions; the person's own wallet signs.
- Built with the cross-chain swap's pinned Solidity compiler (`npm run build:htlc-evm` builds it too). Tests:
  `test/evm-escrow.test.js` (fast) and `e2e/evm-escrow.e2e.js` (every rule, the attacks and a random run on a local
  Hardhat chain; part of `npm run test:evm-fuzz`). Slither scan: `npm run scan:evm`. No professional audit.

## A Few Pools' upgradeable escrow on Koinos (`afp-escrow/1`)

A Few Pools runs its own Koinos escrow (Carl, 2026-12-15): version 2's deals, plus an owner who may upgrade the code
after a 24-hour notice, a pause, and a fee taken inside the take (at most 0.15% of each side). Koinos Tools charges no
fee and lists none of these itself; `src/escrow.js` only knows how to use one safely (A Few Pools audit AB-164, AB-165):

- **Trusted by address, owner and code:** only an escrow listed in `UPGRADEABLE_ESCROWS` with its owner (on a test
  network an entry with no address stands for any escrow of that owner), only while `get_owner` still says that owner,
  and only while it runs a build in `UPGRADEABLE_CODE` (audit AB-262). Its code can change, so the fingerprint is read
  before anything is built, on the second node too, and once more after signing, right before sending. Unknown code gets
  nothing, not even a cancel: it would run with the signer's authority. A new entry or build goes in only by a reviewed
  pull request, before the announced upload.
- **No new deal and no take while an upgrade is pending** (`get_upgrade`: announced and its window not over, the
  contract's own rule) **or the escrow is paused.** On mainnet the second node must say the same owner, upgrade and
  pause. Cancel works (on reviewed code): at an address listed by name, a maker can cancel even when the owner changed or the
  escrow's answers can't be read (`readEscrow` then says `ok: false, cancelOnly: true`).
- **Fee wallet:** an entry may name its published `feeTo`; a fee quoted to any other wallet is refused.
- **Fees:** `readTakeFees` asks the escrow what a take by this taker pays; `takeFeeProblem` refuses more than 0.15%
  of a side, rounded up to a whole unit and limited by the token's cap (`readFeeSettings`), exactly as the contract
  counts it (AB-261); a maker who is the fee wallet pays and charges like anyone else; `takeFeeLines` says it in plain words. The take names the fees (`take_args` fields 8 and 9, which the
  escrow checks), the approval covers `get_amount + fee_get`, and on mainnet the second node must quote the same
  fees. A taken deal keeps `feeGive`, `feeGet` and `feeTo` (fields 15 to 17). The page must pass the fees it showed
  as `expect.feeGive` and `expect.feeGet`.
- The ABI is `src/upgradeable-abi.js`: this repo's escrow ABI plus those fields, built in (never read from the chain).

## Versions

**Version 1 is retired (audit AB-113, 2026-12-09).** Its busy flag stays set when a call into it fails and the caller
ignores the failure, so one cheap transaction could freeze every deposit in it, and its code is sealed. The library and
both pages never make a new deal on a version 1 escrow (`takesNewDeals`), the live one is listed in `RETIRED_ESCROWS`,
and its page shows a banner asking makers to cancel back, with a read-only "List every open deal" button
(`listOpenDeals`). On mainnet every take also reads the deal again from a second, independent node (`secondNodeFor`,
`confirmOnSecondNode`) and is refused on any difference (AB-114). The two listed public nodes (api.koinos.io and
api.koinosblocks.com) are assumed to be run separately: the check stops one lying node or a proxy in front of it, not
both nodes lying together. Version 2 closes it in the contract (the take carries the terms).

| Version | Where it runs | What changed |
| --- | --- | --- |
| `koinos-tools-escrow/1` (code `00792685…8ad3`) | Koinos mainnet, `1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ` (pinned, **retired**: take and cancel only, no new deals) | first version |
| `koinos-tools-escrow/2` (code in `contract/wasm.sha256`) | not deployed yet | only deal numbers it handed out (1..count) are ever used (AB-101); on a take the taker must receive exactly the amount (AB-105); `cancel_to` lets the maker send a cancelled deal to another wallet of theirs (AB-106); a wallet named as taker is listed under that wallet only once it takes the deal (AB-111); the take names the deal's terms (AB-114) and its maker, and a cancel records where the tokens went in `cancelled_to` (AB-154) |
| `afp-escrow-fee/1` (runtime `4c4e8066…592d`) | was on Base; **no longer listed** (2026-12-16: its fee wallet, fixed when it was made, is not one of Carl's). A listed EVM escrow must pay `EVM_FEE_WALLET` | first version |
| `afp-escrow-fee/3` (runtime in `evm/runtime-fee.sha256`) | not deployed yet | deal numbers bounded (AB-101); every receiver of a take gets exactly its amount (AB-105); `cancelTo` (AB-106); amounts capped at 2^200 so the fee math can't overflow (AB-107); `take` names the maker and both tokens and amounts the taker reviewed and is refused if the deal differs (AB-124, AB-154); `Cancelled(id, to)` names where the tokens went (AB-154). Version 2 was never put on a chain |

Version 1 escrows stay usable for their deals (take, cancel, return after the deadline); the pages read both versions.
A new version goes live only when its address is pinned in a reviewed pull request.

The deal-number limit stops a hidden deal ABOVE the deal count, but other code that ran first could also have
written the count itself. So on mainnet only the pinned addresses are ever used (each was checked by hand when it was
pinned). For an escrow that is not pinned (test networks, someone else's copy) there are extra checks:

- Koinos: `readEscrow` requires that the FIRST code ever uploaded to the account was a published escrow build, sealed
  (`checkEscrowHistory`, from the account history service; an upload paid by another account might not be listed
  there, so this is a guard for test networks, not a replacement for the pin).
- EVM: `checkEvmEscrowCreation(url, address, txHash, { bytecode, feeTo })` checks the transaction that created it
  carried exactly the published creation code and fee wallet. It needs that transaction's hash, so the page uses it
  right after its own deploy; for any other unpinned EVM copy, treat it as unchecked and use test coins only.

## Calling the escrow directly: tokens run their own code (AB-108)

There is no token allow-list in the contract. A deal's tokens are contracts, and they run inside the transaction of
whoever takes or cancels the deal. A fake token a maker picks can do anything that transaction's signer allows,
for example ask for the taker's other tokens. The escrow itself is protected (its `authorize` refuses calls made by
any other contract, tested in `e2e/escrow.e2e.js`), but the person signing is not. The page warns and needs a tick
for any token not on the verified token list; if you call the contract from your own code, check both tokens first.

## On EVM chains: A Few Pools' offer board

`evm/OfferBoard.sol` (template `afp-board/1`) is a public list of open offers for A Few Pools' escrow and
cross-chain pages, the twin of A Few Pools' Koinos offer board:

- A listing points to an escrow deal (kind 1), holds a cross-chain offer's terms (kind 2), or is a free message that
  answers an open listing (kind 3). The board never judges them: pages check every deal and link on chain.
- The listing fee is stackable: at least `minFee` (1 USDC), up to 1000 times it, paid in `feeToken` straight from the
  lister to `feeTo` in the post. The amount paid is kept on the listing (`paid`); pages show the highest paid first,
  equal ones oldest first (`rankBoard`). Messages are free. Cancelling does not refund.
- 1 to 30 days, notes up to 1000 bytes. A wallet may have at most 10 open entries (listings and messages together),
  may list one escrow deal only once at a time, and may have at most 3 open messages on one listing. Only the lister
  cancels.
- The board keeps only what is open: paid listings (`openCount`, `getOpenListings(skip, limit)`) and the messages on
  each listing (`openReplyCount(id)`, `getOpenReplies(id, skip, limit)`) sit in separate lists, so free messages can
  never push paid listings out of view, and ended listings cannot bury new ones (AB-103, AB-104). A cancelled entry
  leaves its list at once. An expired one leaves when its lister next posts or cancels, through `prune(ids)` (anyone,
  up to 50 ids; pages get the ids to prune from the reads), and when a post sweeps past it: every post checks 3 paid
  listings, and every message also checks 3 earlier messages on the same listing, so expired messages can't pile up.
  The library reads every page of a list at one block, so nothing moves between pages.
- Messages are free, so many throwaway wallets can still flood one listing with OPEN messages (3 each). Pages read up to 200
  messages and must say when there are more (`readEvmReplies(..., { details: true })` gives `complete`). A flood can't
  bury a reply for good (AB-104): `nextPage` goes back in as `startPage` to read on, and `from: [maker, taker]` keeps only
  the replies of the wallets in the deal. Paid
  listings cost at least $1 each, and pages read up to 2000 of them.
- Several wallets can list the same escrow deal, so pages show a kind 1 listing only after `checkEvmListing`: the
  escrow passes `checkEvmEscrow`, the lister is the deal's maker and the deal is open and before its deadline at chain
  time (AB-109).
- `feeTo`, `feeToken` and `minFee` are set when the board is put on a chain and never change. No owner, no upgrade;
  the board never holds tokens. Pages check the code (`evm/runtime-board.sha256`) and the three values
  (`checkEvmBoard`), and approve exactly `boardFeeToPay(...)` before a post. `src/evm-board.js` does the reads and
  builds the transactions.
- Tests: `test/evm-board.test.js` (fast) and `e2e/evm-board.e2e.js` (every rule, gas, a random run against a model;
  part of `npm run test:evm-fuzz`). Slither: `npm run scan:evm`. No professional audit.

## Read a deal from your own code

```js
import { Provider } from 'koilib';
import { readDeal, describeDeal } from './tools/escrow/src/escrow.js';

const provider = new Provider(['https://api.koinos.io']);
const deal = await readDeal({ provider, address: '1Escrow...', id: 1n });
console.log(describeDeal(deal).lines.join('\n'));
```

Safety patterns (reentrancy lock, `authorize` allowing only the contract's own calls) follow Carl's A Few
Pools pool and votes contracts, released by him under MIT for Koinos Tools.
