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
