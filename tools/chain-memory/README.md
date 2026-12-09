# Chain memory (data)

Every contract ever uploaded to Koinos mainnet, as open files, and a page to look any contract up:
<https://bawcejawn.github.io/Koinos-Tools/chain-memory/> (roadmap item 34). The site serves the files at
`https://bawcejawn.github.io/Koinos-Tools/lib/chain-memory/mainnet/` (copied there by `npm run build:site`).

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
import { loadMemory, summarize } from './src/memory.js'; // Node.js 22+ (reads the files)
import { lookup } from './src/summary.js';                // pure functions, also used by the page
const { index, uploads } = loadMemory();
console.log(summarize({ index, uploads }), lookup(index, uploads, '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'));
```

- Tests: `npm test` checks the files agree with each other (same contracts, upload counts, first uploads),
  are from mainnet, hold every token on our verified token list, and that the numbers in this README and in
  `docs/chain-memory/next-100.md` match the data.
- `npm run test:chain-memory`: the page in a real browser (overview, look-ups, nothing read from outside the site).
- To bring it up to date: [prompt 7](../../docs/chain-memory/learn-koinos-prompts.md) (Carl's node carries
  on from where the scan stopped).
- The KOIN with the most uploads history is not always the live one: KOIN and VHP each have an old genesis
  contract too. Use `site/token-list/mainnet.json` for the live addresses.
- Names and functions (items 58, 59): pass the contract audit (`site/known-contracts/code-audit.json`) to
  `knownLabels({ known, tokenList, audit })` and `auditFamilies(audit)`; `lookup(..., labels, families)` then
  carries `family` ({ name, confidence, kind, methods, abi }). Only `known` names become labels.

## Koinos facts for AI helpers (item 66)

`npm run ai-facts` makes `koinos-facts.json` (standard `koinos-ai-facts/1`) and `koinos-facts.md`: the system
contracts, verified tokens, known apps, trusted ABIs, the biggest code families, the whole-chain numbers and the
hand-checked lessons in [`facts/gotchas.json`](facts/gotchas.json). People download it, or copy one line, on the
[chain memory page](https://bawcejawn.github.io/Koinos-Tools/chain-memory/#ai-helpers) and give it to Claude or
any other AI helper. No network: it reads only this repo's files.

- `npm run ai-facts` writes into `site/lib/chain-memory/mainnet/`; `--memory <dir>` reads (and writes next to) a
  refreshed memory, which is what the Pages build does every 30 minutes; `--out <dir>` picks another folder.
- To add a lesson: add it to `facts/gotchas.json` with an `id`, a `topic`, a one- or two-sentence `fact` and the
  `source` file in this repo that shows it. `tools/chain-memory/test/ai-facts.test.js` refuses a lesson without
  a real source, markup in the text, or a repeated id.
