# Debug prompt

Symptom: The home page headline says 94 tools live and the search line says Showing all 85 tools.
Expected: Both lines describe the same set, in plain words, so a visitor is not told two sizes.
Command: `npm test`
Last 10 lines of error: paste them here if a test failed. If nothing failed, say "npm test passed; this is a product bug, not a red test."

Look at site/assets/registry.js (`toolTotals`, `hubCountText`, `hubCards`) and site/assets/families.js (`oneEntryPerFamily`).

Give the 2 most likely causes, write a failing test in tests/registry.test.js that reproduces the mismatch, then the smallest fix. Do not touch unrelated code. Do not edit site/book. Do not deploy.
