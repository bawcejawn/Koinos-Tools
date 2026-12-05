# Fair sale with a bonding curve

Sell a token at a price that rises in public steps. Page: https://bawcejawn.github.io/Koinos-Tools/fair-sale/

- One contract per sale, with rules fixed for good when it is made: the token for sale, the token it is paid in
  (usually KOIN), how many tokens, the number of price steps (1 to 100), the first and last step's price, and how
  long it runs (1 to 90 days).
- The creator puts the tokens in once. Between start and end anyone can buy, and a buyer can sell back what they bought here at the price
  of the step on top. The sale always holds exactly what selling everything back would pay.
- After the end, anyone can finish it: the money raised and the unsold tokens go to the creator. Before the end,
  the creator can't take anything out.
- No owner, no fee, and the code can never change. Tokens that keep a fee on transfers are refused. Not a
  launchpad: there is no platform and no pool step.

## Files

| Path | What it is |
|---|---|
| `contract/assembly/FairSale.ts` | The contract (AssemblyScript, template `koinos-tools-fair-sale/1`). |
| `contract/messages.js` | Its messages and methods, the single source. `node scripts/contract-codegen.js tools/fair-sale/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `fair-sale.proto`, `fair-sale-abi.json` and `src/abi.js`. |
| `contract/wasm.sha256` | Fingerprint of the build. CI rebuilds the contract and checks it. |
| `src/sale.js` | Read a sale, work out prices with the contract's own math, put it in plain words, build, check and send actions (browser and Node.js). |
| `test/` | Fast tests (`npm test`). |
| `e2e/fair-sale.e2e.js` | Everything on a real local chain, plus the page in a browser (`npm run test:fair-sale`, needs Docker). |
| `e2e/build-test-contracts.js` | Builds the TEST ONLY fast-clock copy and the attack contracts for the end-to-end test. |

## Build and test

```sh
npm run build:fair-sale-contract   # pinned compiler
npm run test:fair-sale             # local chain in Docker + the page in Chromium
```

## Read a sale from your own code

```js
import { Provider } from 'koilib';
import { readInfo, quoteBuy } from './tools/fair-sale/src/sale.js';

const provider = new Provider(['https://api.koinos.io']);
const info = await readInfo({ provider, address: '1Sale...' });
console.log(info.sold, info.reserve, await quoteBuy({ provider, address: '1Sale...', amount: 100000000n }));
```

The one-time set up signed by the contract key, the reentrancy lock and `authorize` follow Carl's A Few Pools
votes and pool contracts, released by him under MIT for Koinos Tools.

Security (multisig review, 2026-12-05): the account that becomes the sale must never have sent a transaction (a
token allowance its key gave before set-up would survive sealing), and the page refuses to put tokens into a sale
whose address has an allowance on either token (`tools/allowances/src/sealed.js`). The contract accepts fund, buy
and sell only as a direct call or from the person's own smart wallet, never from another contract running in a
transaction the person signed.
