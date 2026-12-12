# Contract playground

A simple form for any contract with a checked ABI on this site (the ABI registry, never one from the chain in the browser), to call its read functions without writing code.
Page: https://koinos-tools.pages.dev/contract-playground/

## How it works

- `src/contract-playground.js`: picks the checked ABI for an address (ABI registry, or the standard token ABI for
  tokens on the checked token list), lists its read functions, builds the call and decodes the answer
  (`tools/abi-registry/src/decode.js`), and writes a matching koilib snippet.
- Calls only `chain.read_contract`, through the starter kit's read-only client, and only for methods marked
  `read_only`. It never reads an ABI from the chain or takes one from a person (CVE-2026-41242): a contract with no
  checked ABI is refused.

## Tests

- `npm test`: the rules (`test/contract-playground.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:contract-playground` (Playwright's Chromium): the page in a real browser, with a pretend node.
