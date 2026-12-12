# Journeys

## Item 135: Journeys (part of the guided tour)

**Real-world use.** A newcomer with one goal ("is this token safe?", "how do I get paid?") does not know which of 100+
tools to open, or in what order. A short path with "Step 2 of 5" and a Next button answers that.

**What exists (checked 2026-12-11).** Wallets have their own first-run screens; docs.koinos.io has a developer quick
start. No Koinos site links several tools into one guided path. Our own guided tour (item 134) is a single overview.

**How it is built.** Fixed lists in `tools/site-tour/src/journeys.js` (tests check each step is a live tool). A step is
a plain link with `?journey=<id>.<n>`; the site shell loads a small bar only when that parameter is there and the
page is that step's tool. Nothing is stored, so leaving is just dropping the parameter, and a shared link opens the
same step for anyone.
