# Big holder moves

## Item 137: Big holder moves

**Real-world use.** Holders of small tokens watch for "whales" selling: a big move into a pool drops the price. Projects watch their own top holders, and traders check before buying.

**What exists (checked 2026-12-11).** KoinosScan lists a token's transfers one by one, with no size
filter and no pool labels. KoinFlow charts prices. Nothing on docs.koinos.io/resources, npm or the GitHub `koinos`
topic flags big moves or sells. We build on our token holders reader's approach (item 25) and our KoinDX pair list.

**How it is built.** The token's own history, newest first, decoded with fixed code; a move is big when it is at
least 0.1 to 5% of the total supply (the person picks). Sides are labelled with A Few Pools' one pool contract and
every KoinDX pair holding the token, so a move into a pool reads as a likely sell. Email alerts ran in the person's
GitHub account and are paused, so the page offers a one-line command to check by hand instead.
