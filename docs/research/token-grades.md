# Every token, graded

## Item 64: Every token, graded

**Real-world use.** Someone hears about a token in a chat and wants to know, before buying, whether it is solid,
risky or a copy. Builders and list makers want the whole market's shape at once: which tokens are alive, which
have pools, which are tests or look-alikes.

**What exists (checked 2026-12-06).** Koinos explorers (Koinosblocks, KoinosScan) list tokens and holders but do
not grade them. Swap sites (A Few Pools, KoinDX) show only the tokens they list. Nothing on docs.koinos.io,
npm or the GitHub topic `koinos` grades every token on the chain. We build on our own token report card
(item 52) and chain memory (item 34) rather than anything outside.

**How it is built.** One published list (`site/token-grades/grades.json`), refreshed by the Pages build: each
run grades 20 tokens (oldest grade first, at most 5 minutes) with the same report card the page uses, so the
grade here always matches the full report card's reasons. Grading in small rolling batches keeps reads on
public nodes calm (they rate-limit bursts) and re-checks all 309 tokens every few hours. The page itself reads
only that file, so it opens fast and never depends on a node. The list keeps only the grade, score, the three
worst reasons and whether a pool exists; the full reasons are one tap away on the report card.
