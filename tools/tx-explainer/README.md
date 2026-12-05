# Transaction explainer

Paste a Koinos transaction (or a transaction id) and read, in plain words, what it will do: who gets
what, who may spend what, which contract is called and how much Mana it may use, with warnings for
the risky kinds. Read only: nothing here signs or sends anything, and no key is ever used.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/tx-explainer/ ([`site/tx-explainer/`](../../site/tx-explainer/))

## What it says, and when it warns

| Operation | In words | Warns (red = do not sign, amber = check) |
|---|---|---|
| Token `transfer` | Send 1.5 KOIN from A to B | Red: a known copy or a look-alike token. Grey: tokens not from the payer, unverified token |
| Token `approve` | Allow X to spend 5 KOIN from A | Red: unlimited to an unknown address or a plain wallet. Amber: unlimited to a known app, a set amount to an unknown one |
| `approve` with 0 | Cancel the allowance | |
| `burn`, `mint` | Burn / create N tokens | Amber: burned tokens are gone |
| Any other call | Calls `method` on Name (address), with its inputs | Amber: no ABI known, unknown function, arguments that do not fit. Grey: ABI only from the chain (unchecked) |
| `upload_contract` | Puts program code on an account | Red, always (plus what each permission flag means) |
| `set_system_call`, `set_system_contract` | Chain-wide change | Red, always (governance only) |
| Header | Network, payer, Mana limit, nonce, signatures | Amber: not for mainnet |
| Receipt (sent transactions) | Went through / FAILED, Mana used, token events in words | Amber: failed |

ABIs come from the [ABI registry](../abi-registry/) (checked), then the standard token ABI for tokens,
then the ABI attached on chain (unchecked, and said so). An ABI from the chain is used only for the
function's **name**: its type definitions are never given to the protobuf decoder, because anyone can
write them and koilib 10.0.0's browser bundle carries a protobufjs older than 7.5.5, which can run code
from crafted type names ([CVE-2026-41242](https://github.com/advisories/GHSA-xq3m-2v4x-88gg)). Who an address is comes from the
[wallet safety scanner](../wallet-scanner/) checks.

## Use it in your own code

```js
import { explainTransaction, loadAbiRegistry, makeContext } from './explain.js';
import { loadSiteFiles } from '../../wallet-scanner/src/scanner.js';

const site = await loadSiteFiles();
const { registry, abis, notes } = await loadAbiRegistry();
const ctx = makeContext({ files: site.files, notes: [...site.notes, ...notes], registry, abis, chain: { url: 'https://api.koinos.io' } });
const result = await explainTransaction({ transaction }, ctx); // before you ask anyone to sign it
result.verdict;     // { level: 'danger' | 'warning' | 'ok', text }
result.operations;  // [{ text, warnings, method, args }]
```

Pass `chain: null` to explain from the lists only, with no network calls. Decoding uses koilib's
Serializer (in the browser, load koilib first, as the page does).

## Tests

- `test/` (part of `npm test`): real koilib-encoded calls with the site's ABIs and lists, a pretend
  node, every warning, input shapes, and the page's safety rules.
- `e2e/tx-explainer.e2e.js` (`npm run test:tx-explainer`, needs Docker): builds a real transfer plus an
  unlimited approve on the local test chain, explains it before signing and after sending (with its
  receipt's real events), checks the clear error for id lookups on a node without a transaction store
  (the local kit has none; public nodes do), then checks the page in a real browser.
