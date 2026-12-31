# Get KOIN safely

## Item 107: Get KOIN safely

**Real-world use.** The first step for every new user: get KOIN into a Koinos wallet without losing it to a fake
token, the wrong network or a fake bridge site.

**What exists (checked 2026-12-09).** Exchanges and price sites (KuCoin, Bitget, Bitrue, Phemex, CoinCarp) have
generic "how to buy KOIN" pages; KuCoin's says it does not support KOIN. MEXC announced KOIN/USDT in its Innovation
Zone from 2022-12-15 (mexc.com support article 13457056646041); Coinranking lists MEXC as the one exchange. The
Vortex bridge (announced May 2024, Koinos blog on Medium) moves KOIN, ETH and USDT between Ethereum and Koinos; on
Ethereum, KOIN is vKOIN (address in our token list). None of those pages covers the
Koinos network choice or the KOIN look-alikes, so this guide links to our token list, Official links and A Few Pools.

**How it is built.** A read-only guide page: a "which way in fits you" picker (five routes, `?way=` opens one), five
traps, and an address check that needs no network. Facts that change (exchange listings) are never promised: the page
names the one listing we could check, with its date, and says to check the exchange's own page.

**Changed 2026-12-31: the Ethereum way is closed.** The Vortex bridge was hacked on 2026-12-10
([replay](https://koinos-tools.pages.dev/vortex-exploit/)). Read on chain on 2026-12-31: its Koinos contract was paused on
2026-12-12 at 18:36 UTC (block 41,859,054, event `bridge.pause`) and nothing has unpaused it. The Koinos website
([koinos.io/get-koin](https://koinos.io/get-koin), changed 2026-12-27 in
[koinos-io-website PR 152](https://github.com/koinos/koinos-io-website/pull/152)) says: "Do not use Vortex v1. Do not buy
vKOIN". vortexbridge.io itself showed no notice in the part we could read. So the route now warns, the vKOIN
address check is red, Official links shows the bridge's site as "Be careful", and the token list no longer links to it.
Open the route again only when the contract is unpaused (or replaced) **and** koinos.io says so.

**Exchanges on 2026-12-31.** CoinGecko showed no exchange trading KOIN; Coinranking still listed MEXC, with no volume.
US banks and exchanges may not send money or coins to or from MEXC from 2027-01-09
([FinCEN](https://www.fincen.gov/news/news-releases/fincen-extends-effective-date-order-prohibiting-certain-transmittals-funds-involving-mexc-global/)).
The page says this instead of naming an exchange as working.
