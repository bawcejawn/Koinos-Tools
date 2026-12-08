# Escrow for OTC and P2P deals

Swap Koinos tokens with someone you don't have to trust. Page:
https://bawcejawn.github.io/Koinos-Tools/escrow/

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
| `contract/assembly/Escrow.ts` | The contract (AssemblyScript, template `koinos-tools-escrow/1`). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/escrow/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `escrow.proto`, `escrow-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. CI rebuilds the contract and checks it. |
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
account holds for Mana stays there for good: nobody can move it. On mainnet Carl does this himself;
then its address goes in `DEPLOYMENTS.mainnet` in `src/escrow.js`.

The account must never have given a token allowance: an allowance given by its key before the upload survives
sealing, so that spender could take tokens people put in. The page refuses such an account, and refuses to put
tokens into an escrow whose address has an allowance on them (`tools/allowances/src/sealed.js`). The contract
also accepts make, take and cancel only as a direct call (or from the person's own smart wallet), never from
another contract running in a transaction the person signed.

## On EVM chains (Base, Ethereum, ...): A Few Pools' escrow with a fee

`evm/EscrowFee.sol` (template `afp-escrow-fee/1`) is the same deal for EVM chains, built for A Few Pools
(afewpools.com/escrow.html), which charges a fee:

- The maker puts a token or the chain's own coin in; the taker pays and gets it in one transaction, or nothing happens.
- The taker's transaction carries the fee: at most 0.15% of what they pay (on top) and at most 0.15% of what they
  get (taken out of it), both to the fee wallet set when the contract is put on a chain (`feeTo`, never changes). The
  maker always gets exactly the price they asked. No fee unless the deal is taken.
- No owner, no pause, no upgrade. Cancel (maker, until taken) and return after the deadline (anyone) always give the
  maker's tokens back. Fee-on-transfer tokens are refused. With no owner there is no rescue: if a token freezes a
  maker's address (USDC and USDT can), that maker's deposit stays until the token unfreezes them. One contract per chain; the same code on every chain.
- Pages must check the code fingerprint (`evm/runtime-fee.sha256`) and `feeTo` separately, read deals from the chain,
  offer only known tokens (no rebasing tokens), and approve exactly what the next step pulls. `src/evm-escrow.js` does
  the reads, the checks and the transactions; the person's own wallet signs.
- Built with the cross-chain swap's pinned Solidity compiler (`npm run build:htlc-evm` builds it too). Tests:
  `test/evm-escrow.test.js` (fast) and `e2e/evm-escrow.e2e.js` (every rule, the attacks and a random run on a local
  Hardhat chain; part of `npm run test:evm-fuzz`). Slither scan: `npm run scan:evm`. No professional audit.

## On EVM chains: A Few Pools' offer board

`evm/OfferBoard.sol` (template `afp-board/1`) is a public list of open offers for A Few Pools' escrow and
cross-chain pages, the twin of A Few Pools' Koinos offer board:

- A listing points to an escrow deal (kind 1), holds a cross-chain offer's terms (kind 2), or is a free message that
  answers an open listing (kind 3). The board never judges them: pages check every deal and link on chain.
- The listing fee is stackable: at least `minFee` (1 USDC), up to 1000 times it, paid in `feeToken` straight from the
  lister to `feeTo` in the post. The amount paid is kept on the listing (`paid`); pages show the highest paid first,
  equal ones oldest first (`rankBoard`). Messages are free. Cancelling does not refund.
- 1 to 30 days, at most 10 open listings per wallet, notes up to 1000 bytes. Only the lister cancels.
- Paid listings and messages are kept in separate lists (`getListings`, `getReplies(id)`), so free messages can never
  push paid listings out of view. Anyone can list any escrow deal: pages must show a kind 1 listing only when its
  lister is the deal's maker (the deal is read from the escrow contract).
- Pages read the newest paid listings (up to 1000, stopping at 30 days back), so "highest paid first" holds within
  what is open now.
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
