# Known contracts list

Names, projects and code fingerprints of well-known Koinos contracts, in one open file:
[`site/known-contracts/mainnet.json`](../../site/known-contracts/mainnet.json), served at
<https://bawcejawn.github.io/Koinos-Tools/known-contracts/mainnet.json>. Format:
[`standards/known-contracts`](../../standards/known-contracts/). Page:
<https://bawcejawn.github.io/Koinos-Tools/known-contracts/>.

```js
import { findKnown, validateKnown, SITE_URL } from './src/known.js'; // Node.js 22+ or a browser, no dependencies

const list = await (await fetch(SITE_URL)).json();
if (validateKnown(list).length) throw new Error('damaged list');
console.log(findKnown(list, '17JXKTCKbhAemkUnU7414frEXBj2X6DebR')?.name);
```

- `npm run known-contracts:recheck`: reads every fingerprint from mainnet (read only). Runs weekly and on list
  changes in `.github/workflows/known-contracts.yml`.
- The wallet scanner loads the file (`loadSiteFiles`), so its pages label these addresses.
- Tests: `npm test` (list valid, names agree with the watch list and ABI registry, recheck with a pretend node),
  `npm run test:known-contracts` (the page in a real browser).

**KoinDX pairs:** [`site/known-contracts/koindx-pairs.json`](../../site/known-contracts/koindx-pairs.json)
(`koinos-koindx-pairs/1`) lists every KoinDX pair and its two tokens, so the token report card finds every pool
of a token in one file. `npm run koindx-pairs -- --memory <chain memory folder> --out <file> --previous <url>`
keeps the list and reads `get_tokens` (read only) only for new KoinDX pairs in chain memory; the Pages build
runs it every 30 minutes. Code: `src/koindx-pairs.js`.

To add a contract: add an entry (A Few Pools entries stay first), read its fingerprint with
`npm run upgrades:recheck` or the page's "Check against the chain", and run `npm test`.
