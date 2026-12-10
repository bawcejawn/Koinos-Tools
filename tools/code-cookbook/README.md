# Code cookbook

Tiny copy-paste recipes for everyday Koinos code (koilib 10.0.0), each one tested on a local chain.
Page: https://bawcejawn.github.io/Koinos-Tools/code-cookbook/

## How it works

- `recipes/recipes.js`: every recipe, one function each, with a `@recipe` / `@group` / `@title` comment block.
  Recipes never handle a key (sends take a signer) and use only koilib's built-in token ABI.
- `src/code-cookbook.js`: reads the recipes out of that file (`parseRecipes`), the groups, the setup line, and search.
- `scripts/build.js` (`npm run code-cookbook`): writes `site/code-cookbook/recipes.json`. Run it after changing a recipe
  and commit the result. The page reads only that file: no node, no wallet.

## Add a recipe

1. Add a function to `recipes/recipes.js` with its comment block (keep it small; reuse other recipes by calling them).
2. Run it in `e2e/code-cookbook.e2e.js` (chain) or `test/code-cookbook.test.js` (no chain), and mark it with `run('<id>')`.
3. `npm run code-cookbook`, then `npm test`.

## Tests

- `npm test`: the recipe file (complete, unique, exported, no keys, built-in ABI only), `recipes.json` up to date, search,
  and every recipe that needs no chain; the page's safety checks.
- `npm run test:code-cookbook` (Docker and Playwright's Chromium): every chain recipe on a local chain, a check that no recipe
  was skipped, then the page in a browser (groups, search, Uses, Copy on every recipe, no node read).
