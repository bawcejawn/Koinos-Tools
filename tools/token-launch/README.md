# Launch a token (roadmap item 32)

A no-code way to launch a Koinos token from one open, checked template, with optional buy and sell
taxes, a team share, capped minting, launch limits, a trading start and on-chain links. Every option is
on chain for anyone to read. Page: <https://koinos-tools.pages.dev/token-launch/>

## The template: `koinos-tools-launch-token/3`

Builds 1 to 3 (`koinos-tools-launch-token/1`, fixed supply and taxes only) stay recognized in
`TEMPLATE_CODE`; tokens already launched keep running them. Builds 4 to 6 are template /2
(the options below); build 7 is /3, which adds the checked launch and safer owner actions.

An AssemblyScript KCS-4 token (MIT). Its KCS-4 part follows the Koinos Box token v1.1.1 by Julián
González (MIT, `@koinosbox/contracts` 3.0.0), so wallets, explorers and pools read it the same way.
Every launched token runs the same code, so tools recognise it by its SHA-256
(`contract/wasm.sha256`; also in the token list's `codeTemplates`).

| Rule | How it is enforced |
|---|---|
| Checked launch | `initialize` refuses an address that holds any record from other code, and saves its transaction id and height (`setup_transaction`, `setup_height`). `checkLaunchProof` reads that transaction back: a token launched with its code locked can prove its supply. One launched unlocked never can, and the pages say so. |
| Fixed supply (default) | All tokens are made by `initialize`. With `mint_cap` 0, `mint` always fails. |
| Capped minting (option) | `mint_cap` at least the launch supply and `mint_end_ms` within 10 years. Only the owner mints, only below the cap (`minted` counts every token ever made, so burns never make room) and before the end. `limit_minting` only lowers the cap and moves the end sooner. Giving up ownership ends minting. |
| Team share (option) | Extra tokens held by the token's own address (`balance_of(token)` shows them). `claim_team` (anyone may call) pays what has unlocked to `team_wallet` only, linearly to `team_end_ms` (at least 30 days, at most 10 years), nothing before `team_cliff_ms`. Nothing else can move, approve or burn them, not even the token address's key. |
| Launch limits (option) | `max_wallet` and `max_tx`, each at least 0.1% of the supply, end at `limits_end_ms` (within 30 days). `max_tx` caps a buy or sell; `max_wallet` caps what a non-pool wallet can receive into. Tax-free addresses and pool to pool skip them. `loosen_limits` only raises, removes or ends them sooner. |
| Trading start (option) | Before `trading_start_ms` (within 30 days) only the owner can send to or receive from a pool (to add liquidity). Tax-free addresses wait too. `set_trading_start` only moves it sooner. |
| Tax burn share (option) | `tax_burn_bps` of each tax is burned, the rest goes to `tax_to`. `set_tax_burn` only raises it. |
| About (option) | `logo_url` and `website` (https only, no spaces or quotes, 200 signs), `description` (280 plain signs). `set_metadata` is counted in `metadata_changes`. Name and symbol never change. Pages show links as text only. |
| Taxes at most 10% | `initialize` and `set_taxes` refuse more than 1000 basis points. |
| Taxes only go down | `set_taxes` refuses any value above the current one. |
| Buy | A transfer **from** a listed pool: the buyer receives `value - tax`; the pool sends exactly `value`. |
| Sell | A transfer **to** a listed pool: the pool receives exactly `value`; the seller pays `value + tax`. |
| Not taxed | Wallet to wallet, pool to pool, and anything from or to a tax-free address. |
| Where the tax goes | The tax wallet (`tax_to`), or burned (supply falls) when it is empty. |
| Code lock | Uploaded with `authorizes_upload_contract`; `authorize` refuses new code once `code_locked` is set, otherwise needs the token address's own signature. `initialize` refuses an upload without that switch. |
| Owner actions | Only the owner's own transaction. The settings are read again after the owner's authority was checked. |
| Owner powers | Lower taxes, list up to 50 pools (addresses with contract code only) and 50 tax-free addresses, change `tax_to`, lock the code, hand over or give up ownership, and the one-way option changes above. Nothing else: no pause, no blacklist, no moving anyone's tokens. |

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
