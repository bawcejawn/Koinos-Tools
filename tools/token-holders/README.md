# Token holders and supply

Who holds a Koinos token, how much is there, and how spread out is it? Reads the chain itself, with no
indexer or paid service.

- **Page:** https://koinos-tools.pages.dev/token-holders/ (any token; link to one with `?token=<address>`)
- **Code:** [`src/holders.js`](src/holders.js) (reader and math, no dependencies, browser and Node.js),
  [`src/cli.js`](src/cli.js) (command line, saves files and carries on where it stopped).

READ ONLY. It may call only `chain.get_chain_id`, `chain.read_contract`,
`account_history.get_account_history`, `transaction_store.get_transactions_by_id` and
`block_store.get_blocks_by_id`. Nothing is signed or sent.

## How it works

Koinos has no "list every holder" call. So, like an explorer, the reader:

1. reads the token contract's own history (`account_history.get_account_history` on the token's
   address), newest first, 500 entries at a time;
2. notes every account the token's events touched (transfers, mints, burns);
3. asks the token for each account's balance (`balance_of`), keeping those above zero;
4. reads `total_supply`, and works out the shares.

A token with a long history (KOIN has millions of entries) is read a part at a time. The result says how
much of the history was read; the holders found are the accounts active most recently. Reading again
first picks up anything new, then goes further back. When `complete` is true, every holder was found.

**Concentration** numbers: the share of the total supply held by the largest 1, 10 and 100 accounts, and
how few accounts together hold more than half. On the page, the 20 largest holders are also checked for
being a contract (a pool, bridge or staking contract, not a person).

## Command line

```sh
npm run token-holders -- <token address> [--node https://api.koinos.io] [--minutes 10] [--out <folder>] [--fresh]
```

Writes `<folder>/<token>.json` (default folder `tools/token-holders/holders-data/`, git-ignored) and saves
its progress next to it. Run the same line again to carry on. Ctrl+C stops and keeps what was read. With
your own node (`--node http://127.0.0.1:8080`) a big token is read much faster.

## Holder snapshot at a past block (item 88)

```sh
npm run token-holders -- <token address> --at-block <height> [--node http://127.0.0.1:8080] [--minutes 60]
```

Who held the token at the end of that block, for fair airdrops and votes. A node only gives balances for now, so
[`src/snapshot.js`](src/snapshot.js) replays the token's own transfer, mint and burn events from its first history
entry up to the block (found by a binary search, about 25 reads); reverted transactions are skipped. Writes
`<token>-at-<height>.json` (this format, with `atBlock`, every holder) and `.csv`; progress is kept, so run the same
line again to carry on. When the block is after the token's newest entry, the 20 largest balances are checked
against `balance_of` (`checked` in the file): a token that moves coins without events is flagged, and an event this
code can't read stops the snapshot with a plain error. The page does the same for tokens with up to 20,000 history
entries. `npm run test:holder-snapshot` tests the page.

## File format: `koinos-token-holders/1`

```json
{
  "standard": "koinos-token-holders/1",
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "node": "https://api.koinos.io",
  "readAt": "2026-12-05T08:00:00.000Z",
  "token": "1...", "symbol": "ABC", "name": "Abc token", "decimals": 8,
  "totalSupply": "100000000000",
  "complete": true, "historyRead": 1234, "historyTotal": 1234, "activeSince": null,
  "holderCount": 321, "heldTotal": "100000000000",
  "concentration": { "top1": 0.21, "top10": 0.64, "top100": 0.97, "toHalf": 6 },
  "holders": [{ "address": "1...", "balance": "21000000000" }]
}
```

Amounts are whole numbers in the token's smallest unit, as strings (divide by 10^decimals for the
amount people see). `holders` is largest first (ties by address), at most 1,000. `activeSince` is set
when `complete` is false: the date of the oldest history entry read. `validateFile()` checks a file.

## Where it came from

The method comes from A Few Pools (`bawcejawn/A-Few-Pools` at commit `b8b3564`,
`scripts/token-holders.mjs` and `js/holders-live.js`). Carl, the copyright holder, released those parts
under MIT for this repo. It was rewritten as a small library, without A Few Pools' token list, branding,
addresses or its KoinosScan shortcut.

Later: when the whole-chain contract index (from `npm run contract-scan`) is published, its token
list can feed scheduled holder snapshots for every token.

## Tests

- `npm test` runs [`test/`](test/) against a stand-in node: a long history read in parts, carrying on,
  new activity, failed reads tried again, stopping early, exact math, the file format, the page's safety.
- `npm run test:token-holders` (needs Docker) mints a test token to many accounts on a real local chain,
  moves and burns some, checks the reader finds every holder with exact balances, then checks the page
  in a real browser.
