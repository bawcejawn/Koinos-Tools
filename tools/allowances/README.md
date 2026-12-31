# Allowance checker and revoke

See every KCS-4 token allowance a Koinos wallet has given, and cancel the ones you no longer want.

- **Website:** https://koinos-tools.pages.dev/allowances/ (step-by-step help for beginners)
- **Code:** [`src/allowances.js`](src/allowances.js), one ES module that runs in Node and in the browser.

An *allowance* (from `approve`) lets another account or contract move up to a set amount of one
token from your wallet without asking again. It stays after you are done with the app. Cancelling
sets it back to 0 with `approve(owner, spender, 0)`.

## Safety

- Nothing here asks for, stores or sees a private key. A cancel is signed by the signer you pass
  in: on the website that is the person's own [Kondor](https://github.com/joticajulian/kondor) wallet.
- A cancel only ever sets allowances to 0, only for the owner that signs, at most 10 per transaction.
  Before anything is sent, the node's chain id is checked against the network picked (`assertNetwork`),
  and the transaction the wallet signed is decoded and compared with what was built
  (`verifyTransaction`): same payer, same tokens, same spenders, value 0, nothing else.
- Reads go only to the node you pick. An error that is not an answer from the node (no answer, a
  bug, a browser problem) is reported as an error, never shown as "no allowances".
- Token names and symbols come from the token contracts, so they are cut short and shown as text,
  never as HTML.
- All tests run on the [local test chain kit](../local-chain/), never on mainnet.

## How it finds allowances

1. **Well-known tokens:** on mainnet, KOIN and VHP (`MAINNET_TOKENS`) are always checked.
2. **Account history:** `findApprovedTokens` reads the wallet's newest 2,000 history entries
   (`account_history.get_account_history`) and collects every token with an `approve_event` the
   wallet gave. Public nodes such as `api.koinos.io` keep account history; the local chain kit does too.
3. **Typed tokens:** any token address the person adds.
4. For each token, `listAllowances` asks the token contract itself for its full list with
   `get_allowances` (KCS-4), page by page, so even allowances the history missed are found.
   Allowances already at 0 are left out.
5. **Tokens that can't list:** with `askEach: true`, a token that refuses `get_allowances` is asked about every
   spender the wallet's history shows, one by one, with `allowance(owner, spender)`. It counts as checked only when
   it answered for all of them. Otherwise it stays in `unsupported`, and `coverageGaps` reports it.

No server or indexer is needed: the chain answers everything.

## Use it from your own code

```js
import { TimeoutProvider } from '../koilib-fixes/src/index.js';
import { checkWallet, revokeAllowances, NETWORKS } from './src/allowances.js';

const provider = new TimeoutProvider(NETWORKS.mainnet.rpc);
const result = await checkWallet(provider, owner, { knownTokens: NETWORKS.mainnet.knownTokens });
for (const row of result.rows) console.log(row.token.symbol, row.spender, row.value, row.unlimited);

// signer: the owner's wallet signer (for example kondor.getSigner(owner)); never a raw key.
const done = await revokeAllowances({
  provider, signer, owner, network: 'mainnet',
  items: [{ token: row.token.address, spender: row.spender }],
});
// done.confirmed holds each allowance read back from the chain after the block (value 0n).
```

### Functions

| Export | What it does |
|---|---|
| `checkWallet(provider, owner, { knownTokens, extraTokens, askEach, onProgress, limits })` | Everything for one wallet: finds tokens, reads allowances. Returns `{ rows, checked, unsupported, failed, incomplete, history, skipped }`, riskiest (unlimited) first. |
| `coverageGaps(result)` | What a `checkWallet` answer could not see: `{ any, retry, unreadable }`. When `any` is true, never say "nothing to do". `unreadable` holds tokens this wallet approved that cannot list their allowances. |
| `checkAccountAllowances(provider, address, { network, extraTokens, untilTransaction })` | In `src/sealed.js`, next to `checkSetupAccount` and `assertNoAllowances`. Lists, for showing, the allowances an address of a sealed contract (multisig, token lock) gave: every allowance that address gave (KOIN and VHP on mainnet, tokens its history shows an approve for, `extraTokens`). With `untilTransaction` (the proven set-up transaction id) only the history up to it is read, oldest first, so later activity can not make the check incomplete. Returns `{ rows, complete, failed, unreadable }`; `complete` is false when any part could not be checked. |
| `findApprovedTokens(provider, owner, { pageSize, maxEntries })` | Tokens the owner approved, from account history. `{ tokens, scanned, complete, available }`. |
| `askAllowances(provider, token, owner, spenders, { waits })` | Asks a token that can't list about each spender with `allowance`. `{ answered, allowances: [{ spender, value }] }`; `answered` is false when the token refused a question, and a node that does not answer throws. |
| `listAllowances(provider, token, owner, { pageSize, maxPages })` | One token's allowances from `get_allowances`. `{ supported, allowances: [{ spender, value }], complete }`. |
| `readTokenInfo(provider, token)` | `{ address, name, symbol, decimals }`; odd values come back as `null`. |
| `revokeAllowances({ provider, signer, owner, items, network, onStep })` | Cancels up to 10 allowances in one transaction (details below). |
| `revokeBatches(owner, items)` | Splits up to 100 allowances into transactions of at most 10, in order (item 72). Pure. |
| `revokeInBatches({ provider, signer, owner, items, network, onBatch, onDone, onStep })` | Cancels up to 100 allowances, one `revokeAllowances` transaction per 10, one after another; stops at the first failure or "no" (batches already sent stay done). |
| `buildRevokeOperations(owner, items)` | Just the `approve(owner, spender, 0)` operations, unsigned. |
| `verifyTransaction(tx, owner, items, expect)` | Throws unless `tx` is exactly those cancels, paid by the owner; with `expect`, also the same chain id, operations and header (Mana limit, nonce) as built. |
| `describeError(error, step)` | Plain words for an error. A wallet "no" is recognised only while the wallet is asked; "may have been sent" and safety stops are never reworded. |
| `assertNetwork(provider, 'mainnet' \| 'test')` | Throws unless the node's chain id matches. |
| `assertExact64()` | Throws if 64-bit amounts do not survive koilib exactly (see below). |
| `formatAmount(value, decimals)` | `150000000n, 8` → `"1.5"`; 2^64 − 1 → `"Unlimited"`. |
| `isAddress(text)`, `assertAddress(text)` | Koinos address check (base58 with checksum). |
| `parseAddressList(text)`, `parseNodeUrl(text)` | Check what a person typed. |
| `UNLIMITED`, `MAINNET_CHAIN_ID`, `MAINNET_TOKENS`, `NETWORKS`, `LIMITS`, `MAX_REVOKES_PER_TX`, `MAX_REVOKES_IN_ONE_GO` | Constants. |

### What `revokeAllowances` does

1. Checks the signer is the owner, the numbers are exact, and the node is on the network picked.
   That chain id is written into the transaction, so the node cannot switch networks afterwards.
2. Builds `approve(owner, spender, 0)` for each item and checks them.
3. Sizes the Mana limit with a dry run (`estimateMana` from the [koilib fixes](../koilib-fixes/)),
   so the next transaction is not blocked for 3 minutes. **The wallet is asked twice:** once for
   the dry run, once for real. The dry run is sent to the node with `broadcast: false`: an honest
   node runs it and does not keep or share it. Use a node you trust (it can only ever be the same
   cancels, but a dishonest node could hold your Mana for 3 minutes by broadcasting it).
4. Checks the signed transaction against what was built (operations, chain id, Mana limit, nonce), sends it through your provider, waits
   for the block, and reads each allowance back (`confirmed`).

## Found along the way: koilib's browser bundle and big numbers

koilib's browser file (`dist/koinos.min.js`, v10.0.0) does 64-bit math in floating point unless
the [`long`](https://www.npmjs.com/package/long) library is loaded before it. Then an "unlimited"
allowance (2^64 − 1) reads as `18446744073709552000`, and writing `18446744073709551615` produces
**0**. Any amount above 2^53 (about 90 million tokens with 8 decimals) is affected. The page loads
`long` first, and `assertExact64` refuses to run if that ever breaks. This will be offered to koilib
with the other [koilib fixes](../../docs/upstream/koilib-proposal.md).

## Tests

- `npm test` runs the fast tests in `test/` (a fake node in memory, no network).
- `npm run test:allowances` (needs Docker) starts a local chain, gives allowances on the test token
  TKN, and checks finding, listing, cancelling (two in one transaction, then another one right away),
  and the refusals. Then it opens the web page in a real browser (Playwright, Chromium) with a
  stand-in for Kondor that signs with a throwaway test key, and cancels allowances through the page.

## Prior art

- On Ethereum: [revoke.cash](https://revoke.cash) and Etherscan's token approval checker. We found
  no allowance checker for Koinos.
- The [KCS-4 standard](https://github.com/koinos/koinos-contract-standards/blob/master/KCSs/kcs-4.md)
  and the official [KOIN and VHP contracts](https://github.com/koinos/koinos-contracts-as) define
  `get_allowances`, which this tool relies on.
- The local chain's test token is the [Koinos Box](https://www.npmjs.com/package/@koinosbox/contracts)
  KCS-4 token (MIT, by Julián González), used unchanged from `@koinosbox/contracts` 3.0.0.
- A Few Pools approves only the exact amount each trade needs, which leaves no allowance behind.
  That is the best advice for apps.
