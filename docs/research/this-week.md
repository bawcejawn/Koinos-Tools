# This week on Koinos

## Item 108: This week on Koinos

**Real-world use.** Anyone who wants to know how Koinos is doing this week: how many transactions and active
wallets, which apps people use, which Koinos Fund proposals get paid next, and where trading happens. It started
as the "This week" page on A Few Pools; Carl moved it here on 2026-12-07 because it is about the whole chain,
not one app.

**What exists (checked 2026-12-08).** Explorers (KoinosScan, koinosblocks) show single blocks, transactions and
addresses, not a week's summary. The Koinos Fund System site (kfs.koinscan.com, run by Armana) shows proposals and
votes; we link each proposal there to vote. KoinDX's API gives all-time pair totals. Nothing put these together
in one weekly page. New contracts already have their own tool here (New on Koinos), so this page only counts them
and links there.

**How it is built.** The Pages build already runs every 30 minutes, so the update is one more step in it (no new
workflow). Each run reads only the blocks since the last one, from the copy the site published last time, so a run
takes seconds once caught up. The fund budget follows the fund's rule (at most twice what came in since the last
payout), with the balance on payout day estimated the way kfs.koinscan.com does. Votes are raw total / 1e8 / 20
(weights count 5% steps), which matched kfs.koinscan.com exactly.

## Item 155: This week, posted for you

**Real-world use.** Most people won't open a page every week, but they read their Telegram and Discord. A short
"This week on Koinos" there, with a link back, brings them to the page.

**What exists (checked 2026-12-10).** Koinos community channels post news by hand. Bots that post chain numbers
exist for other chains (whale alerts, daily stats) but run on someone's server.

**What we built.** `tools/this-week/src/auto-post.js`, run by hand each week (`npm run auto-post`; on 2026-12-10 its GitHub workflow was removed, since GitHub Actions only test and publish our own code), downloads the published `week.json`, builds a few plain lines (transactions,
wallets, the three busiest contracts, open Koinos Fund proposals, system changes) and posts them with the link.
Contract names come only from our own checked lists (`kind: known`); names read from the chain, which anyone can
pick, and fund proposal titles are left out, and `@`, Markdown and HTML marks are removed. Discord gets
`allowed_mentions: { parse: [] }`, so the post can never ping anyone. The keys are repository secrets Carl sets
once (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DISCORD_WEBHOOK_URL); only the posting step sees them, they go only to
api.telegram.org and a discord.com webhook address, and they are hidden in any error. With no keys set it only
prints the text. No post goes out when the week file is damaged, empty or more than 3 days old.

**For Carl (once, when he wants it on):** make a Telegram bot with @BotFather, add it to the channel as an admin,
make a Discord webhook in the server's channel settings, and save the three values as repository secrets.
