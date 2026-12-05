# Launch a token (roadmap item 32)

A no-code way to launch a Koinos token from one open, checked template, with an optional buy and sell
tax. Page: <https://bawcejawn.github.io/Koinos-Tools/token-launch/>

## The template: `koinos-tools-launch-token/1`

An AssemblyScript KCS-4 token (MIT). Its KCS-4 part follows the Koinos Box token v1.1.1 by Julián
González (MIT, `@koinosbox/contracts` 3.0.0), so wallets, explorers and pools read it the same way.
Every launched token runs the same code, so tools recognise it by its SHA-256
(`contract/wasm.sha256`; also in the token list's `codeTemplates`).

| Rule | How it is enforced |
|---|---|
| Fixed supply | All tokens are made by `initialize` and sent to the owner. `mint` always fails. |
| Taxes at most 10% | `initialize` and `set_taxes` refuse more than 1000 basis points. |
| Taxes only go down | `set_taxes` refuses any value above the current one. |
| Buy | A transfer **from** a listed pool: the buyer receives `value - tax`; the pool sends exactly `value`. |
| Sell | A transfer **to** a listed pool: the pool receives exactly `value`; the seller pays `value + tax`. |
| Not taxed | Wallet to wallet, pool to pool, and anything from or to a tax-free address. |
| Where the tax goes | The tax wallet (`tax_to`), or burned (supply falls) when it is empty. |
| Code lock | Uploaded with `authorizes_upload_contract`; `authorize` refuses new code once `code_locked` is set, otherwise needs the token address's own signature. `initialize` refuses an upload without that switch. |
| Owner powers | Lower taxes, list up to 50 pools (addresses with contract code only) and 50 tax-free addresses, change `tax_to`, lock the code, hand over or give up ownership. Nothing else: no pause, no blacklist, no moving anyone's tokens. |

Why the sell tax is "on top": the pools on Koinos move exactly the amount they priced and do not
re-check their balance afterwards. Taking the sell tax out of what the pool receives would leave the
pool short. With the tax on top, a real A Few Pools pool's books stay equal to its balance (tested).
A seller must keep the tax amount in the wallet; selling everything fails with a message saying how
much to keep.

Reads: `get_token_settings`, `get_pools`, `get_tax_exempt`. Events: the usual `token.*` events (the
tax moves as its own `token.transfer_event` with memo `buy tax` / `sell tax`, or a `token.burn_event`),
plus `launch_token.settings_event`, `launch_token.pool_event`, `launch_token.exempt_event`.

## Files

- `contract/messages.js`: every message and method, in one place. `contract/generate.js` writes
  `contract/assembly/index.ts`, `contract/assembly/proto.ts`, `contract/launch-token.proto`,
  `contract/launch-token-abi.json` and `src/abi.js` from it (a test checks they are up to date).
- `contract/assembly/LaunchToken.ts`: the contract.
- `src/settings.js`: read a launch token from any node (no koilib) and describe it in plain words.
- `src/launch.js`: build, check and send the launch and the owner actions (koilib; signed in the wallet).

## Commands

```sh
npm run build:token-contract   # build contract/build/launch-token.wasm (must match contract/wasm.sha256)
npm run test:token-launch      # end to end on a local chain in Docker, with a real A Few Pools pool and the page
node --test tools/token-launch/test/   # fast tests
```

After changing the contract: run `node tools/token-launch/contract/generate.js` if messages changed,
build, put the new SHA-256 in `contract/wasm.sha256`, add it to `TEMPLATE_CODE` in `src/settings.js`
(keep the old ones: tokens already launched still run them) and to `codeTemplates` in
`site/token-list/mainnet.json`.

Mainnet: Claude never launches anything on mainnet. Carl or any user launches from the page, signing in
their own Kondor wallet.
