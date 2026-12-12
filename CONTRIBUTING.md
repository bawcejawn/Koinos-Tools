# Contributing

Thanks for helping. Everything here is MIT licensed, and by contributing you agree your work is too.

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Work on a branch and open a pull request to `main`.
3. Add tests for every change, and run `npm test` before you push. There is no CI on purpose:
   the maintainers run every test (and `npm run full-check` for chain and page changes) before merging.
4. Never commit private keys, seed phrases, passwords or tokens, even test ones from a real
   wallet. The test suite scans for them and will fail.
5. Test anything that writes to the chain on a local test chain, never on mainnet.
6. Code that builds or sends transactions needs a review by someone who did not write it.
