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
  $0.75 (first priced in vUSDT or vUSDC; their Vortex bridge has been paused since 2026-12-12, so the page
  doesn't suggest them for now; an owner may still collect in them). The owner changes any price with `set_price`; it counts for new purchases only. The payment goes
  straight to the owner (or the treasury the owner set): the contract checks the full price arrived, and never holds
  money. **No refunds** (Carl, 2026-12-11). All plans together are capped by `sell_cap`; `min_plan_mana` is the smallest.
- **Big-upload tickets**: Mana for uploading or calling the payee's own contract, for 24 hours ($0.05 per 1,000 Mana,
  at least 5,000 Mana to start). All tickets together are capped by `big_cap`. The transaction must carry the payee's
  own signature, like every sponsored transaction (a contract whose uploads only an upgrade wallet may sign can't use one).
- **Every sponsored transaction must be signed by its payee** (audit, Dec 19): nobody can spend another wallet's Mana,
  plan or ticket with their own key. Handing the station over takes two steps (`set_owner` offers, the new owner signs
  `accept_owner`), and the owner and treasury addresses are checksum-checked. The station's only yes to a contract call
  is its own KOIN transfer in `withdraw`.
- **Open mode** (template `/3`, Carl 2026-12-18; off until the owner turns it on with `set_open`): ANY wallet that has no
  running plan, free Mana or gift on the list is paid for, with no sign-up and no owner action per wallet. The owner
  sets, and can change any time (new values count from the next transaction):
  - `wallet_day` and `wallet_week`: the most Mana one wallet may use a day (UTC) and a week (weeks start Monday 00:00
    UTC; 0 = no weekly limit);
  - `pool_day`: the most Mana all open wallets together may use a day;
  - `hour_pct` (optional): at most this share of `pool_day` in one UTC hour, against a burst;
  - `targets`: up to 32 covered contracts, each for any method (`entry_point` 0) or one method. Nothing else is paid for.
  Open wallets are never paid for token transfers/approvals/burns, and the transaction must be **signed by the wallet it
  is counted against**, so nobody can sign for many wallets to get round the per-wallet limits. Wallets on the list keep
  their own rules; a wallet that leaves the list takes today's use with it into open play, and a wallet whose plan or
  gift ran out after use today waits until tomorrow. (A wallet that used open play in the morning and is then given a
  plan or gift that day gets both: that takes the owner's action or a payment.) The owner can stop open play for one
  wallet (`set_open_block`). `get_open` and `get_open_wallet` read the limits and counters.
- **Free stakes: paired approvals** (template `/5`, Carl 2026-12-20: "staking and unstaking should be allowed to use free
  mana ... make sure our contract is rock solid"; off until the owner lists pairs with `set_pairs`, up to 8). A stake
  needs `approve` then the deposit in one transaction. The station pays for ONE approve per transaction only when all of
  these hold: the approve is on a listed token; its arguments are exactly owner (= the payee, who signs), spender (= the
  listed contract) and a value above 0; the very next operation calls that contract's listed method; that call's
  arguments follow the method's listed layout exactly (one wire type per top-level field, nothing else, shortest
  varints) and carry the same value, once, in the listed uint64 field; and that call is itself paid for (covered in open
  mode, or on the wallet's contracts list) within the usual limits. The layout check stops a second amount hiding in a
  field the contract reads as text (independent review, Dec 20). Transfers and burns are still never paid for. List
  only contracts you trust to take the tokens from the signing wallet: the station checks the amount, not what the
  contract does with it. `get_pairs` reads the list; `would_pay` takes `pair_contract`, `pair_entry_point` and `amount`.
- **Before asking someone to sign**, an app calls `would_pay(sender, rc, contract, entry_point)` (`wouldPay` in
  `src/sponsor.js`): `{ ok, reason, left_today, left_week, kind }`, where `kind` says who would pay (`sender`, `ticket`
  or `open`). It can't check the signature (there is no transaction yet).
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

A station-paid transaction costs more than the same one paid by the user: the station's authorize runs once per
transaction. Measured Dec 20 on a local chain (live `/3` code and `/5`): about 2.3 million compute units, plus about 210
bytes of storage the first time a wallet uses open mode, so about 1.25 Mana at mainnet's resource prices then, the same
for 1 or 10 operations. Set `rc_limit` to the user-paid cost plus 1.5 Mana (`STATION_EXTRA`), and keep the station's
"max Mana per transaction" above that; too low and the node refuses the transaction with "insufficient rc" (Knode's
first send, Dec 20: rc_limit 4.0 for a 3.30 Mana batch).

```js
const tx = new Transaction({ signer, provider, options: sponsoredOptions({ station, sender: signer.getAddress(), rcLimit: 50_000_000n }) });
```

## Tests

- `npm test`: the contract files, prices, limits and owner actions (`test/contract.test.js`), the page lines
  (`test/mana-sponsor.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:mana-sponsor` (Docker): set up, free wallets, refusals, plans paid in a token, gifts, tickets, open mode
  (off by default, any wallet paid, day and week limits, the shared pool and hourly pace, covered contracts and methods
  only, another signer refused, limits changed by the owner, off again), the owner's actions, then the page in a real
  browser with a stand-in Kondor (the owner turns open mode on there), and paired approvals: a free stake by a wallet
  with no KOIN, then about 40 refused shapes (amounts that differ, other spenders, methods and tokens, wrong order, two
  approves, someone else's tokens, wire-type tricks, padded or overlong varints, cut-short arguments).
- `npm run test:upgrade-rule` (Docker): includes Carl's live `/3` code (`e2e/fixtures/mana-sponsor-v3.wasm`, rebuilt
  from its commit, sha `d4533ced…`) upgrading to the newest code with its senders and open mode kept.
