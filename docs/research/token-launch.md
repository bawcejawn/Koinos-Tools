# Token launch templates

Research note, 2026-12-05, for roadmap item 32. Carl asked for "a simple and easy to use tool that
actually accomplishes the real goal of launching a token", not a launchpad, where tokens can have
transaction taxes like a buy and sell tax.

## Item 32: Launch a token (templates with buy and sell taxes)

### What already exists

- **Koinos docs**: [token guide](https://docs.koinos.io/developers/guides/token) and
  [deploying a token](https://docs.koinos.io/tutorials/deploying-token/): edit and build a contract
  yourself, then upload it with the Koinos CLI. Good for developers, not a no-code tool.
- **Koinos Box token** (`@koinosbox/contracts` 3.0.0, MIT, Julián González): the KCS-4 token most
  community tokens copy. Mint by its own key, upgradeable, no taxes. Our template follows its KCS-4
  part (balances, allowances, events, authority rule) so wallets and pools read it the same way.
- **KoinDX token example** ([koindx/token-example](https://github.com/koindx/token-example)): a code
  starting point, no taxes, no launch page.
- **KoinCity token template** (already in our token list's `codeTemplates`): coins made once at launch,
  no tax, and nobody can upload new code (read by hand on 2026-12-10, see
  [koincity-token-template.md](koincity-token-template.md)). No launch page any more: KoinCity is closed.
- No Koinos tool found that launches a token without code, and none with buy and sell taxes.

### Design decisions

- One template, all choices are settings at launch, so **every launched token runs the same code**
  (one fingerprint). Our source verification, token list `codeTemplates`, scanner and the airdrop
  tool's audit gate can then recognise it with one entry.
- **Fixed supply**: all tokens are made at launch and sent to the owner; `mint` always fails.
- **Taxes are capped and only go down**: at most 10% each, set at launch, and the owner can lower
  them but never raise them. This removes the "raise the sell tax to 99% later" trap that makes tax
  tokens dangerous elsewhere.
- **What is a buy or a sell**: a transfer from a listed pool is a buy, a transfer to a listed pool is a
  sell. The owner lists pools after adding liquidity. Wallet to wallet and pool to pool (routes) are
  never taxed.
- **Pool safety**: the pools on Koinos (A Few Pools, KoinDX-style routers) move exactly the amount they
  priced and do not re-check balances. So the buy tax is taken from what the buyer receives (the pool
  still sends what it priced), and the sell tax is taken from the seller **on top** of the amount sold
  (the pool receives exactly what it priced). A real A Few Pools pool's books stay equal to its balance
  in the end-to-end test. The cost: a seller must keep the tax amount; selling "max" fails with a
  plain message saying how much to keep.
- **Code lock**: the token is uploaded with "authorizes upload" on, and its `authorize` refuses any new
  code once `code_locked` is set (at launch, or later by the owner, one way). Until then only the token
  address's own key may upload code.
- **Owner powers are short and visible**: lower taxes, list pools and tax-free addresses (50 each),
  change the tax wallet (or burn the tax), lock the code, hand over or give up ownership. No pause, no
  blacklist, no moving anyone's tokens. `get_token_settings`, `get_pools` and `get_tax_exempt` show it
  all, and settings changes emit events.
- **Launch in one transaction**: upload and set up together, signed by the new token account in
  Kondor (Kondor shows "Upload contract" with the code's SHA-256). The page checks what Kondor signed
  before sending, then reads the token back.

### Other starter templates suggested to Carl

These would each be their own roadmap item (the next free numbers), built the same way (one checked template, a
plain page, local chain tests):

1. **Token lock / vesting**: lock team or liquidity-pool tokens until a date, or release them monthly.
   Buyers trust a launch more when the team's tokens are visibly locked.
2. **NFT collection**: KCS-5 collection with a fixed maximum, mint price, and a page to upload images
   links and launch.
3. **Multisig wallet**: an account that needs 2 of 3 (or any M of N) signatures to move funds, for
   project treasuries.
4. **Staking / rewards pool**: stake token A, earn token B over a fixed period.
5. **Simple sale (fair launch)**: sell a fixed amount at a fixed KOIN price until a date, with refunds
   if a minimum is not reached.

## Item 170: Tax splitter (upgrade to Launch a token)

Asked for in the real-wallet test (Carl, 2026-12-17): a launch token's tax goes to one address (`tax_to`), and
sharing it out by hand (staking rewards, airdrops, burns) every week is slow and needs trust. The tax splitter is a
sealed contract (`tools/token-launch/splitter-contract`, template `koinos-tools-tax-splitter/1`) set as `tax_to`.

- Up to 5 parts with fixed shares (hundredths of a percent, adding up to 100%): send to a wallet, add rewards to a
  Koinos Tools token lock staking pool (even payout; the pool's admin hands the pool to the splitter), or burn.
- `run`: anyone, at most once an hour, splits the whole balance; the last part takes the rounding. A staking part pays
  over its days, or over what is left of a payout already running, so it never slows one (the token lock refuses that).
  The approve for the pool goes back to 0 in the same run, and the run fails unless the balance ends at 0.
- No owner: after initialize, `authorize` allows only the contract's own calls. Changing the split = a new splitter
  plus the token owner's public `set_tax_to`.
- Set-up is one upload + initialize for a NEW account, paid by another wallet (the token lock's `twoSigner`), so no
  KOIN is stranded on it (finding 1 of the real-wallet test). Pages prove the set-up the same way as the token lock.
- Prior art: tax tokens on other chains usually split inside the token ("auto-liquidity", "reflection"); on Koinos
  the launch template keeps one `tax_to`, so the split lives in a separate sealed contract anyone can read.
- Measured on a local chain: set-up used disk 55.3k, network 59.4k, compute 1.8M (about 48 Mana at mainnet prices of 2026-12-17, paid by the main wallet, never KOIN spent), a run 5.7M rc.
- Test: `npm run test:tax-splitter` (14 steps on a local chain).
