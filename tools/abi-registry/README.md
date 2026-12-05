# Contract ABI registry (tool)

Code for the [contract ABI registry](../../standards/abi-registry/): checks ABI files, reads ABIs from
a node, decodes contract calls, and builds the chain-wide ABI index. Every part only reads: nothing
is signed or sent, and no key is used.

| File | What it does | Runs in |
|---|---|---|
| `src/abi.js` | `normalizeAbi` (checks and cleans any ABI, both formats), `methodList`, `findMethod`, `compareAbis`, `validateRegistry`, `lookup` | Node and browser, no dependencies |
| `src/chain.js` | `readOnlyRpc` (refuses any method not on its read list, retries HTTP 429), `readChainAbi`, `probe` | Node and browser, no dependencies |
| `src/decode.js` | `decodeCall`, `decodeEvent`, `encodeCall` with koilib's Serializer | Node (and browser with koilib) |
| `src/from-index.js` | Builds `abi-index.json` from a whole-chain contract index (resumable) | Node |
| `src/registry.js` | Loads the files in `site/abi-registry/`, and the mainnet recheck | Node |
| `src/cli.js` | The commands below | Node |

## Commands

```sh
npm run abi-registry -- check                     # check the registry files (no network)
npm run abi-registry -- show <address>            # the ABI for one contract, from the list and the chain
npm run abi-registry -- normalize <file>          # print an ABI in the registry's clean form
npm run abi-registry -- from-index --index contract-index.json.gz --node http://127.0.0.1:8080
npm run abi-registry:recheck                      # call each listed contract's probe functions on mainnet
npm run test:abi-registry                         # end to end on a local chain, plus the page (needs Docker)
```

`from-index` writes to `tools/abi-registry/abi-data/` (git-ignored) unless you pass `--out`. The node
must run the `contract_meta_store` service (public API nodes do; in the official `koinos/koinos`
Docker setup it is in the `api` profile).

## Decoding a call

```js
import { decodeCall } from './src/decode.js';
const abi = await (await fetch('https://bawcejawn.github.io/Koinos-Tools/abi-registry/abis/koin.json')).json();
await decodeCall(abi, operation.call_contract);
// { method: 'transfer', readOnly: false, args: { from: '1...', to: '1...', value: '100000000' } }
```

## Tests

- `test/*.test.js` (part of `npm test`): ABI checks and both formats, registry file checks, lookup
  order, read-only RPC refusals and retries, probing, the chain index (resume, shared ABI files),
  decoding real koilib-built calls with every shipped ABI.
- `e2e/abi-registry.e2e.js`: on a real local chain, uploads contracts with and without an ABI, reads
  them back through `contract_meta_store`, builds the ABI index from a contract index, decodes a real
  transfer from a block, then checks the page in a browser with the mainnet node answered by the local
  chain.

## Sources

ABIs for KOIN, VHP, Governance and Proof of Burn are from
[koinos/koinos-contracts-as](https://github.com/koinos/koinos-contracts-as) at commit `4fc33bb`
(MIT by Koinos Group, with its Koinos-only clause). The price feed ABI is this repo's own
[standard](../../standards/twap-price/).
