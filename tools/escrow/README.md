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
