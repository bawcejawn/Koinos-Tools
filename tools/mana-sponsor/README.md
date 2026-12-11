# Mana sponsor (Mana Station)

A Mana Station is a contract account that holds KOIN. Its Mana pays for the transactions of the wallets on its list,
up to a daily amount each (UTC days), so people and apps with no KOIN can still send. Built from Carl's Mana Station
design (his own code, bawcejawn/mana-station), cut down to what a station needs and finished.
Page: https://koinos-tools.pages.dev/mana-sponsor/

## What it does

- **Free wallets**: the owner adds a wallet with N Mana a day (optionally until a date, only to some contracts, with or
  without token transfers). All free wallets together share `free_day_cap`.
- **Gifts**: the owner gives a wallet extra Mana a day for some days or weeks, on top of its plan or on its own. All gifts
  together share `gift_day_cap`.
- **Plans** (the fee): anyone buys 1, 7 or 30 days of N Mana a day for their own wallet (or another wallet that co-signs),
  paid in a token the owner priced. Starting prices are Carl's Mana Station prices: per 1,000 Mana a day $0.03 / $0.20 /
  $0.75 (vUSDT or vUSDC). The owner changes any price with `set_price`; it counts for new purchases only. The payment goes
  straight to the owner (or the treasury the owner set): the contract checks the full price arrived, and never holds
  money. **No refunds** (Carl, 2026-12-11). All plans together are capped by `sell_cap`; `min_plan_mana` is the smallest.
- **Big-upload tickets**: Mana for uploading or calling the payee's own contract, for 24 hours ($0.05 per 1,000 Mana,
  at least 5,000 Mana to start). All tickets together are capped by `big_cap`.
- The station never pays for: calls to itself, system operations, token transfers/approvals/burns (unless allowed),
  contracts outside a wallet's list, more than `max_rc` per transaction, anything that takes it below `keep_mana` (plus
  the Mana held for tickets), anything while paused. Each transaction counts its full Mana limit. A refused transaction
  costs the station nothing (the node turns it away).
- Locked forever: all three "authorizes" switches on; after set up the station's own key can do nothing. The owner can
  hand the station over (`set_owner`) and take KOIN out (`withdraw`, which always leaves the Mana that open big-upload tickets were paid for).

| File | What |
| --- | --- |
| `contract/assembly/ManaSponsor.ts` | The contract. `contract/messages.js` is the one source for its messages; `node scripts/contract-codegen.js tools/mana-sponsor/contract` writes the rest. |
| `contract/wasm.sha256` | The published build. `src/sponsor.js` refuses any other code. |
| `src/sponsor.js` | Set up, read, owner actions, buying, `sponsoredOptions` for apps. |
| `src/mana-sponsor.js` | The page's plain-words lines. |
| `e2e/mana-sponsor.e2e.js` | Everything on a real local chain, then the page in a browser: `npm run test:mana-sponsor` (needs Docker). |

## For apps

```js
const tx = new Transaction({ signer, provider, options: sponsoredOptions({ station, sender: signer.getAddress(), rcLimit: 50_000_000n }) });
```

## Tests

- `npm test`: the contract files, prices, limits and owner actions (`test/contract.test.js`), the page lines
  (`test/mana-sponsor.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:mana-sponsor` (Docker): set up, free wallets, refusals, plans paid in a token, gifts, tickets, the
  owner's actions, then the page in a real browser with a stand-in Kondor.
