# Pre-deploy checklist

Checks a contract before upload for the Koinos traps we found (1 KB system buffer, authority checks, allowances that survive sealing), with plain fixes.
Page: https://bawcejawn.github.io/Koinos-Tools/predeploy-check/

## How it works

- `src/predeploy-check.js`:
  - `checkSource(files)`: AssemblyScript source text in, findings out (`danger`, `warn`, `info`, `good`), each with the
    file and line, a fix and the file in this repo where we learned it. Comments are left out. Hints, not an audit.
  - `readWasm(bytes)`: the built file's header, imports and exports, with findings (no `_start`, imports the chain
    does not give, `env.abort`).
  - `uploadCost(size, prices)`: about how much Mana (satoshi of KOIN) the upload takes.
  - `readAccount(reader, address)`: the upload address's Mana and the chain's prices now, read only, through the
    starter kit's client (`tools/kit/src/chain-read.js`).
- The page never sends the code or the file anywhere, and never signs or sends anything.

## Tests

- `npm test`: every rule (`test/predeploy-check.test.js`, including this repo's own contracts) and the page's safety checks (`test/site.test.js`).
- `npm run test:predeploy-check` (Playwright's Chromium): the page in a real browser, with a pretend node.
