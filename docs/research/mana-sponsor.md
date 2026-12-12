# Mana sponsor for any app

## Item 130: Mana sponsor for any app

**Real-world use.** A game or app pays the Mana for its players and its own bot wallets, so people with no KOIN can still
act; a project buys a plan from a station instead of holding KOIN itself; the owner gives Mana as a gift.

**What exists (checked 2026-12-11).** Koinos lets any contract pay for a transaction (the `payer` field, with the payer
contract's `authorize` deciding). Carl's own Mana Station (bawcejawn/mana-station, testnet only, not on mainnet) has
passes, app plans, slot fees, escrow refunds and a council: Carl asked (2026-12-11) to copy and finish it into a working
station. The picture book's sponsor (tools/book-sponsor) pays only for book claims. No public, general station exists.

**How it is built.** A cut-down Mana Station: wallets on a list with a daily Mana limit (UTC days), free ones and gifts
from the owner, plans of 1/7/30 days paid in a token straight to the owner (no refunds, Carl 2026-12-11), big-upload
tickets, station-wide caps and a floor. Each transaction counts its full Mana limit, because a payer can not see the real
use beforehand. Counters written in `authorize` stay if the transaction later fails (Mana Station's tests verified this);
a refused transaction costs the station nothing. An independent review (2026-12-11) found no way to drain it; its fixes
(payment must arrive in full, smallest plan, a separate gift cap, tickets paying small calls to the payee's own contract,
a cap on `keep_mana`, only the chain may ask `authorize`) are in the contract and tested on a local chain.
