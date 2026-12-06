# Chain memory (data)

Every contract ever uploaded to Koinos mainnet, as open files. This is the data for roadmap item 34
(Chain memory); its page comes in the pull request that builds that item.

Made by Carl's whole-chain scan on his own node (`npm run contract-scan`, read only), up to block
**41,649,700**. All of it is public chain data: no keys, no private wallets, no node address.

| File | What is in it |
|---|---|
| `data/mainnet/contract-index.json` | `koinos-contract-index/1`: each of the **1,739** contracts, its first upload (block and transaction), how many times it was uploaded, its code fingerprint (`codeSha256`) and, when it answers like a token, its symbol, name and decimals |
| `data/mainnet/uploads.jsonl` | All **3,062** uploads, one per line, oldest first: first uploads and upgrades |
| `data/mainnet/scan-progress.json` | Where the scan stopped: chain id, head block and its id |

Headline numbers: **180** contracts were upgraded at least once; **329** different codes; **973** contracts
answer like a token, of which **664** are KoinDX pool shares and **309** are other tokens.

```js
import { loadMemory, summarize } from './src/memory.js'; // Node.js 22+
console.log(summarize(loadMemory()));
```

- Tests: `npm test` checks the files agree with each other (same contracts, upload counts, first uploads),
  are from mainnet, hold every token on our verified token list, and that the numbers in this README and in
  `docs/chain-memory/next-100.md` match the data.
- To bring it up to date: [prompt 7](../../docs/chain-memory/learn-koinos-prompts.md) (Carl's node carries
  on from where the scan stopped).
- The KOIN with the most uploads history is not always the live one: KOIN and VHP each have an old genesis
  contract too. Use `site/token-list/mainnet.json` for the live addresses.
