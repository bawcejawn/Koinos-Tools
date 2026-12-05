# Governance test contract

The official Koinos governance contract, copied unchanged from
[koinos/koinos-contracts-as](https://github.com/koinos/koinos-contracts-as) (`contracts/governance/assembly`,
commit `4fc33bbe0520a77a89619da1e9e6efe98e7c423c`, MIT, see `LICENSE-koinos-contracts-as.md`), except one
line (342: `prec!`) so it builds with `@koinos/sdk-as` 1.5.1.

It is built with `BUILD_FOR_TESTING=1`, the contract's own test switch: one "week" is 10 blocks instead of
201,600, so a whole proposal (review, voting, waiting, applying) runs in about 40 blocks on the local test
chain. **For local chain tests only.** Mainnet runs its own copy; this folder is never deployed anywhere else.

```sh
npm run build:governance-contract   # from the repo root; writes build/governance-test.wasm (git-ignored)
```

The build is reproducible: the end-to-end test checks its sha256 against `wasm.sha256`.
