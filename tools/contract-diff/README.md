# Contract diff

Compare two versions of a Koinos contract, or the code of two contracts: is it the same code, how its
size changed, which upgrade rights it gained or gave up, and which functions (ABI methods) and events
were added, removed, renamed or changed.

**Page:** https://bawcejawn.github.io/Koinos-Tools/contract-diff/ (shareable: `?a=1...&b=1...`)

Read only: no wallet, no key, nothing is signed or sent.

## Where versions come from

Every upload of new code is an `upload_contract` operation in the contract's own account history. It
carries the whole code (fingerprint = sha256 of the bytecode, the value `get_contract_metadata`
reports), the three rights flags, and usually the ABI the uploader attached. That ABI is not checked by
anyone, so it is only compared as data (cleaned by the ABI registry's `normalizeAbi`) and never used to
decode anything. Long histories are read newest first (5 pages of 100) plus the first 100 entries.

Builds on [upgrade transparency](../upgrade-transparency/) (history reading, fingerprints, rights in
plain words) and the [ABI registry](../abi-registry/) (ABI checks, the node's stored ABI).

## Use it in code

```js
import { compareVersions, readCurrent, readVersions } from './tools/contract-diff/src/diff.js';

const { versions } = await readVersions('https://api.koinos.io', '1ContractAddress...');
const [newest, before] = versions;
console.log(compareVersions(before, newest).notes); // plain-words lines; .level: same, changed, warning
```

## Tests

- `npm test` runs `test/` (ABI diff, version compare, history paging against a fake node).
- `npm run test:contract-diff` uploads a test contract four times on a local chain in Docker (new code,
  new ABI, new rights), reads it back, then checks the page in Chromium.
