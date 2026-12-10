# Chain scavenger hunt

## Item 125: Chain scavenger hunt

**Real-world use.** Beginners learn a chain fastest by looking things up on it themselves. A weekly hunt gives them a
reason to open a block explorer, the token list and the contract finder, and checks their answers against the chain.

**What exists (checked 2026-12-09).** Koinos has block explorers (KoinosScan, koinosblocks), the docs at docs.koinos.io
and community token lists; we found no hunt or quest that sends people to look things up on chain (GitHub topic `koinos`,
npm). Other chains run "quest" sites that pay for tasks; this one pays nothing and asks for no wallet.

**How it is built.** Read only. The UTC week number seeds the same pick as Spot the fake (`seeded()`), so the ten clues
are the same for everyone all week. Block clues are checked by reading the block from a public node through the
starter kit's client; mainnet heights stay at or below the chain memory scan (41,649,700) so the pick never depends on
the current head. Token and contract clues use only this site's checked lists, never chain data a stranger could name.
KoinCity contracts are left out (it no longer exists). Progress stays in the browser.
