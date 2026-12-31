# Contract audit (from chain memory)

What every code on Koinos mainnet is and can do, in one open file:
[`site/known-contracts/code-audit.json`](../../site/known-contracts/code-audit.json) (`koinos-code-audit/1`), served at
<https://koinos-tools.pages.dev/known-contracts/code-audit.json>.

The same commands write `site/known-contracts/sealed-codes.json`, the short list of codes that refuse every upload, for
pages that need nothing else from the audit (Contract upgrades).

One entry per code fingerprint (a "code family": every contract running the same wasm), with:

- `name`, `kind` and `confidence`: `known` (from a public source, linked in `source`), `likely` (from the functions
  in its code, never a guessed project) or `unknown`;
- `addresses`, `members`, `tokens`, `symbols`, `upgraded`: who runs it, from [chain memory](../chain-memory/);
- `methods`: every function the code answers whose name we know (names from every uploaded ABI and the usual
  token, NFT and power names); `unnamed`: how many more function numbers it compares that no name matches; `uses`: functions it calls on other contracts; `abiMethods`: what its
  uploaded ABI lists (saved in [`data/mainnet/abis/`](data/mainnet/abis/)); `hidden`: functions the code answers but
  its ABI leaves out; `checks`: function numbers a self-approving contract compares when it approves calls;
- `switches` (the three upload switches), `powers` in plain words (mint, owner, pause, block, fees, take out,
  metadata, burn, who may replace the code), `guards` (who its own error messages say may act) and `level`
  (`watch` = mint, pause, block, hidden or unnamed functions; `note` = none of those found; `unknown` = no function
  could be read); `namedBy`: `code` (the name fits every copy) or `address` (a list named one address: copies
  elsewhere never borrow it; use `trustedName`).

How it is made:

1. `src/fetch-code.js` (read only, run by hand: [data refresh](../../docs/ops/data-refresh.md)): for each
   family it reads one upload from a public node (`block_store.get_blocks_by_height` only), keeps the wasm only if
   its sha256 is the family's fingerprint, with the attached ABI and switches. `src/public-builds.js` hashes every
   wasm published on npm by known Koinos packages and in Koinos GitHub repos (files and releases).
2. `src/wasm.js` reads the wasm without running it. A Koinos contract picks the function to run by comparing a
   4-byte number (the first 4 bytes of sha256 of the name, or the number its ABI gives); a number followed by
   `i32.eq`/`i32.ne` is a function it answers, any other use is usually a call to another contract.
3. `src/audit.js` names each family (`src/names.js`: hand notes in `data/notes.json`, source verification, Koinos
   Tools templates, the watch list, known contracts, the token list, then published builds) and writes the file.

```sh
npm run contract-audit -- build --code <folder fetch-code.js wrote>
npm run contract-audit -- add --wasm <built.wasm> --abi <abi.json>   # a contract newer than chain memory
npm run contract-audit -- add --wasm <built.wasm> --abi <abi.json> --at <block>   # new code for a contract it holds
npm run contract-audit -- check
```

```js
import { describeFamily, familyOf, indexAudit, loadAudit } from './src/lookup.js'; // Node 22+ or a browser
const index = indexAudit(await loadAudit('https://koinos-tools.pages.dev/'));
console.log(describeFamily(familyOf(index, { address: '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz' })).lines);
```

`add` is for a contract put on mainnet after the last whole-chain read, whose code we can build ourselves: the
built wasm's fingerprint must have a source verification record with its mainnet address, and the watch list must
hold that address with the same fingerprint. It is kept in `data/later.json` until chain memory reaches it.
For an upgrade of a contract chain memory already holds, `--at` gives the block the new code was read at: the address
moves from its old code to the new one, and stays there until chain memory has read past that block.

Used by: the upgrades page ("Sealed": `neverUpgrades`), the wallet safety scanner (what held tokens' and unknown spenders' code can do), the token report card
("Powers" line, known code), contract diff ("What it is" per version), the known contracts page (any mainnet
address), and the token list tests (every same-name token is listed as verified or a look-alike) and ABI registry
tests (every listed function is answered by the code).

Only npm packages on our list and GitHub repos of `koinos` and `joticajulian` give a known name; a build in any
other repo only shows "same code as a build in ..." (anyone can publish a repo). An ABI's own entry point
numbers count only for its own code.

Limits: names are signs, not proof (a function called `mint` may be locked for everyone); a few contracts compiled
differently may answer functions in ways the reader misses; the file shows code at the chain memory scan, so pages
look up a contract by the fingerprint they read now. Tests: `npm test` (`test/`).
