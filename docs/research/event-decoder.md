# Event decoder

## Item 103: Event decoder

**Real-world use.** App makers checking what their contract did, people following a pool's swaps or a DAO's votes, and anyone writing an alert who needs to see the events it will match.

**What exists (checked 2026-12-11).** KoinosScan shows a transaction's events one at a time. koilib
(`Contract.decodeEvent`, `Serializer`) decodes events in code when you already have a trusted ABI. No page found on
docs.koinos.io/resources, npm or the GitHub `koinos` topic lists a contract's events over time in plain words. We
build on our own ABI registry (item 20) and transaction explainer (item 19) instead of a new decoder.

**How it is built.** Three ways in: a contract (its own `account_history`, events it sent, paged back 50 entries a
press), a transaction (its receipt) or a block (every receipt plus the block's reward events). Decoding reuses the
transaction explainer's `explainEvent`, now exported with the decoded values: checked registry ABIs and the standard
token ABI only, never a chain ABI in the browser. A name filter keeps one kind of event, and `koinos-events/1` files
carry raw and decoded data for apps and alerts.
