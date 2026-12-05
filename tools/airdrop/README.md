# Token airdrop

Send one Koinos token to many wallets: a list of addresses and amounts, or every holder of a token.
Transfers go in batches (40 per transaction), each signed in the sender's own Kondor wallet. Only
tokens that pass the **audit gate** can be sent. Nothing here ever sees a private key.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/airdrop/ ([`site/airdrop/`](../../site/airdrop/))
- **Research and measurements:** [docs/research/airdrop-sources.md](../../docs/research/airdrop-sources.md)

## The audit gate

Carl's rule: any token sent through the airdrop must pass a full contract audit from this site's
tools. Airdrops are a common way to push scam tokens into many wallets, so the gate is strict and
fails closed (a read that fails means "does not pass").

| Check | Passes when | Blocks? |
|---|---|---|
| It is a token | It answers `symbol`, `name` and `decimals` | Yes |
| Its code was checked | Its code fingerprint (sha256 of the wasm, from `get_contract_metadata`) has a [source verification record](../../site/source-verification/records/index.json), or is a checked code template on the [token list](../../site/token-list/mainnet.json), or it is a verified token whose listed fingerprint still matches. KOIN and VHP are system contracts. | Yes |
| Not a copy | Not a known look-alike, its symbol does not read like a verified token's, no hidden letters in its name or symbol | Yes |
| Who can change it | Shown in plain words ([upgrade transparency](../upgrade-transparency/)) | No (most tokens can be upgraded by their owner) |

Code fingerprints are the same on every chain, so records and templates count on a local test chain
too; token-list addresses count on mainnet only. Before every transaction the sender checks again
that the token still runs the code that passed, and stops if it changed.

## Sending

1. **Plan** (`src/plan.js`): exact amounts (`parseAmount`, BigInt, no floats), a pasted or uploaded
   list (`parseRecipients`: checksums checked, duplicates and the sender refused, one line per error),
   or a holder list (`fromHolders`: the same amount each, or a total split by share, rounding down so
   the sum never exceeds the total; contracts, small holders and the sender left out).
2. **Free test run** (`measureBatch`): one dry run of the first batch (never put in a block) measures
   this token's Mana per transfer. If the batch does not fit in one transaction, it says `too_big`
   and the page halves the batch size.
3. **Send** (`sendAirdrop`): for each batch, checks the code again, waits for free Mana and a free
   place in the mempool, builds `transfer(sender, recipient, amount)` operations with koilib's built-in
   token ABI, checks the transaction before and after the wallet signs it (same id, chain, nonce, Mana
   limit, payer, operations), and sends it. Batches go back to back using the pending nonce
   ([back-to-back research](../fast-tx-research/)), then each one is waited for in a block.
4. **Taxes**: the token's own transfer events in each receipt are decoded by hand (no ABI from the
   chain) and compared with the plan, so a token that takes a tax is reported (`short`).
5. **If something breaks**: when the node does not confirm a transaction, sending stops and the
   batch is marked `unknown`. `resolveUnknown` asks the chain whether that transaction's nonce was
   used before anything is sent again, so nobody is paid twice. The page saves progress in the
   browser for exactly the same plan (`planId`), and `reportCsv` makes a report of who got what
   (cells that a spreadsheet could run as formulas are made safe).

## What is in here

| File | What it does |
|---|---|
| `src/audit.js` | The gate. Plain JSON-RPC reads only (the wallet scanner's readers). |
| `src/plan.js` | The plan: amounts, lists, holder lists, batches, report. No node calls. |
| `src/send.js` | Builds, checks and sends the transactions with koilib and the koilib fixes. |
| `test/` | Fast tests with a pretend node (`npm test`). |
| `e2e/airdrop.e2e.js` | `npm run test:airdrop` (needs Docker): the gate, the test run, 90 recipients in 3 back-to-back transactions, resume without paying twice, a refused batch, then the page in a real browser with a stand-in Kondor. |

## Use it in your own code

```js
import { auditToken, loadSiteFiles } from './audit.js';
import { parseRecipients, toBatches } from './plan.js';
import { measureBatch, sendAirdrop } from './send.js';

const { files } = await loadSiteFiles();
const audit = await auditToken({ url, token, files, network: 'mainnet' });
if (!audit.pass) throw new Error('this token did not pass');
const { rows, errors } = await parseRecipients(text, { decimals: audit.info.decimals, exclude: [sender, token] });
const batches = toBatches(rows);
const { rcPerTransfer } = await measureBatch({ provider, signer, network: 'mainnet', token, sender, batch: batches[0] });
const progress = await sendAirdrop({ provider, signer, network: 'mainnet', token, sender, batches, codeSha256: audit.codeSha256, readUrl: url, rcPerTransfer });
```

`provider` is a koilib fixes `TimeoutProvider`; `signer` is the sender's wallet (on the page, Kondor).
