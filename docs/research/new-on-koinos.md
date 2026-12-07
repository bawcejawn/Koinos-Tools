# New on Koinos

## Item 65: New on Koinos

**Real-world use.** People who follow Koinos want to hear about new projects the day they launch, and to spot
copy-cat tokens and fresh scams before someone asks them to buy. Builders want to see who is shipping.

**What exists (checked 2026-12-07).** Koinos explorers (Koinosblocks, KoinosScan) show the newest blocks and
transactions, and a contract's page once you know its address, but no plain list of new contracts and tokens with
warning signs, and no alert for them. Nothing on docs.koinos.io, npm or the GitHub topic `koinos` does this. We
build on our own chain memory (item 34), its 30-minute refresh (item 60), the contract audit (items 58, 59),
same-name tokens (item 63) and token grades (item 64).

**How it is built.** One small JSON file made by the Pages build with no network reads of its own: chain memory
already has every upload, so the build only joins it with this site's checked files. The page opens fast and
never depends on a node. The refresh now records each upload's block time so "today" is exact; the first scan's
uploads get an estimate. The alert uses GitHub Actions in the reader's own account (free, emails by default,
nothing to sign up for) with only `curl`, `jq` and `gh`, which every GitHub runner has: no third-party action.
