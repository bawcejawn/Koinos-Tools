# Token report card

Paste any Koinos token and get one grade, A to F, with a plain reason for each check.
Page: https://koinos-tools.pages.dev/token-report-card/

**Read only.** Nothing here signs or sends anything, and no key is ever used or asked for.

## What it checks

Every reason comes from a tool this repo already has, so there is no second copy of any check:

| Reason | From |
|---|---|
| Name: the real token, a copy, or not listed | [token list](../token-list/) (`checkToken`) |
| Code: verified source, the launch template, a system contract, or unknown | [wallet scanner](../wallet-scanner/) lookups, [source verification](../source-verification/) records |
| Changes: who may replace the code; changed with no notice | [upgrade transparency](../upgrade-transparency/) |
| Taxes and owner powers | [launch a token](../token-launch/) (`describeLaunchToken`) |
| Holders (pools and locks are not people) and locks | [token holders](../token-holders/), [token lock](../token-lock/) checks and lock records (`src/locks.js`): only tokens a confirmed lock keeps locked for 30 days or more count, with the end date shown; the rest on that contract counts as one holder's |
| Pools: A Few Pools first, then KoinDX | [liquidity positions](../liquidity-positions/) (`readAfpPool`), [swap quote](../swap-quote/) (`readKoindxReserves`), every KoinDX pair from [`koindx-pairs.json`](../known-contracts/) |
| Code facts read by hand (minted once, no taxes, sealed) | [contract audit](../contract-audit/) notes (`facts`), e.g. the [KoinCity template](../../docs/research/koincity-token-template.md) |

**Every pool, not just KOIN pairs** (Carl, 2026-12-10): the card reads A Few Pools against KOIN, vUSDT, vUSDC
and its basket tokens, and every KoinDX pair that holds the token (up to 80, KOIN pairs first). The share of
supply in pools is the A Few Pools contract's balance plus every KoinDX reserve; coins in known staking, lock
and basket contracts are counted apart and are not people. The holders check reads the newest 3,000 history
entries; **Read every holder** on the page (`readEveryHolder`) reads the rest in the browser and re-grades,
and mainnet cards link A Few Pools' holders page too.
| Activity (item 67): alive, quiet (over 90 days), looks abandoned (over a year, amber) | the token's newest 50 history entries and their block times (`src/activity.js`, the [wallet history](../wallet-history/)'s `addTimes`) |

The grade: start at 100; red takes 30, amber 10, a plain note 2, green nothing. A check this site could not
make (grey, like taxes outside the launch template or a very long history) costs nothing, but with 2 or more
of them the best grade is a B. A launch token whose supply can't be confirmed is at most a C. A is 90+, B 75+,
C 60+, D 40+, else F. A copy of a famous token, or an address that is not a token, is always F (`GRADING`,
`grade()`). So is a token with a checked scam report; one running the same rare code as a reported scam is never
above D, and checked code at an address nobody knows is called a copy. A contract that holds most of the supply is amber,
not red: it is often a staking or reward pool (Carl, 2026-12-09: fairer grades).

**Raising a grade, fairly:** `card.improve` (and `improvements(reasons)`) lists one real fix for each reason
that is not green: verify the source, move upgrades to a 2-of-3 multisig, lock the team's tokens, add a pool,
get on the token list. Each is a change anyone can check on chain; there is no paid way (`IMPROVE`).

**Who made this token?** (roadmap item 62, mainnet only, not part of the grade): from
[chain memory](../chain-memory/) (`whoMade()` in `tools/chain-memory/src/summary.js`), the block the token was
put on chain at, the wallet that paid for the upload, and every other contract that wallet uploaded or paid
for, each linked to its own report card. Three or more unlisted tokens from one wallet show a warning.

## Use it in code

```js
import { loadSiteFiles, reportCard } from './src/report.js';

const { files, notes } = await loadSiteFiles();
const card = await reportCard({ url: 'https://api.koinos.io', token: '1...', files, notes });
console.log(card.grade.letter, card.grade.words);
for (const r of card.reasons) console.log(r.level, r.title, r.detail);
```

`card.swap` is the A Few Pools link to buy it with KOIN (null for an F or a test chain).

## Tests

- `npm test`: every reason, the grade math, and whole report cards against a pretend node
  (`test/fake-node.js`, in A Few Pools' and KoinDX's real layouts), plus page safety checks.
- `npm run test:token-report-card`: the page in a real browser (Chromium) against the pretend node.
  Never touches mainnet.
