# Code cookbook

## Item 102: Code cookbook

**Real-world use.** A builder (or an AI helper writing Koinos code) needs the everyday pieces right the first time:
exact amounts, Mana limits, approvals and revokes, waiting for a block, reading events, another account paying Mana.

**What exists (checked 2026-12-09).** The [koilib README](https://github.com/joticajulian/koilib) documents each class and
call with short examples; [docs.koinos.io](https://docs.koinos.io/) has guides per topic; [kondor-js](https://github.com/joticajulian/kondor-js)
shows wallet calls. None collects the everyday tasks in one place with tests. We build on koilib (pinned 10.0.0) and copy no
one's examples.

**How it is built.** All recipes are plain functions in one file (`tools/code-cookbook/recipes/recipes.js`), each with a
comment block (`@recipe`, `@group`, `@title`, one line). `npm run code-cookbook` writes `site/code-cookbook/recipes.json`
with each function's exact source, so the page shows the code the tests run (a test fails when the file is stale). The
end-to-end test runs every chain recipe on a local chain (sends, capped Mana, approve, spend, revoke, batch, sign then
send, another payer, events, transaction lookup, history) and fails if any recipe is not run there or in the fast tests.
Recipes use only koilib's built-in token ABI and never touch a key: sends take a signer (the person's wallet in a browser).
