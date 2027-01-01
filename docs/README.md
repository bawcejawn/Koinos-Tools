# Docs

How-to guides and research notes. Write for beginners: numbered, plain-word steps, Windows first.

## Before mainnet

- [Mainnet readiness](mainnet-readiness.md): pass or fail for every contract and sending tool, what the
  stress tests and independent reviews found, the one line that runs every test on Windows, and the
  order to put things on mainnet.

## Chain memory

- [The next 100 ideas](chain-memory/next-100.md): what Carl's whole-chain scan found, and 100 ideas for
  Koinos Tools, highest priority first, for Carl to pick from (50 became items 58 to 107).
- [Prompts to teach Claude Code Koinos](chain-memory/learn-koinos-prompts.md): paste-ready prompts that
  make Claude Code learn the repo, Koinos and every contract in the scan, and keep the scan fresh.

## Research

- [Chain memory](research/chain-memory.md): what exists for a list of every Koinos contract, what the
  whole-chain scan found, and how the chain memory page reads it (item 34).

- [What A Few Pools can give Koinos Tools](research/a-few-pools-reuse.md): what Carl's A Few Pools
  repo already has for each item on the build list, what needs cleanup, and the license rule.
- [Sources for the new tools](research/new-tools-sources.md): what A Few Pools, Knode Games and the
  Koinos community already have for roadmap orders 11 to 19.
- [Faster back-to-back transactions](research/fast-back-to-back-transactions.md): what Koinos already
  shipped (up to 10 waiting transactions per account), what we measured on the local chain, and
  how apps should send without waiting for blocks (item 18).
- [Sources for the token airdrop](research/airdrop-sources.md): what the Koinos community already
  has for airdrops (item 31), what the airdrop reuses from this site, and what we measured.
- [Sources for airdrop claims](research/airdrop-claims-sources.md): claim contracts on Koinos and
  elsewhere, why the list is kept on chain, the end date and burn rules, and what we measured (item 37).
- [Everyday wallet tools](research/everyday-wallet-tools.md): what exists for wallet history, a
  portfolio and an address book on Koinos, and what we learned from real mainnet history (items 28 to 30).
- [The KoinCity token template, read by hand](research/koincity-token-template.md): why the 204 tokens
  on KoinCity's shared code made their coins once, take no tax and can never get new code.
- [Token launch templates](research/token-launch.md): what exists for launching a Koinos token, how
  the launch template's taxes stay safe with pools, and more starter templates to build (item 32).
- [Token lock](research/token-lock.md): what exists for locks, vesting and staking rewards, and how
  the token lock keeps them safe with no owner (item 37).
- [2-of-3 multisig wallet](research/multisig.md): what exists for shared wallets on Koinos, and why
  owners approve on chain, one signature each (item 38).
- [Burn rewards and contract diff](research/burn-rewards-and-contract-diff.md): what the Koinos
  community already has for the burn reward calculator (item 35) and the contract diff (item 36).
- [Contract templates](research/contract-templates.md): what exists for escrow, DAO voting, a fair sale
  and a raffle on Koinos, what we reuse, and why each is built the way it is (items 39 to 42).
- [A Few Pools pieces](research/a-few-pools-pieces.md): what exists for community polls, stake and pool
  share viewers, a known contracts list, a KOIN dollar price, swap links and a pool depth board, and what
  we take from A Few Pools (items 45 to 51).
- [Pay and trust tools](research/pay-and-trust-tools.md): what exists for a token report card, payment
  links, gift links, bill splitting, tip buttons and wallet ownership proofs, and how each is built here
  (items 52 to 57).
- [Every token, graded](research/token-grades.md): nothing else grades every token; rolling grades from the report card (item 64).
- [Pocket Signer](research/pocket-signer.md): phone users open their own key, sign, disconnect; what Kondor, Koin Vault and Veive do, and why this is our own code (item 126).
- [New on Koinos](research/new-on-koinos.md): no plain list or alert of new contracts existed; built from chain memory (item 65).
- [This week on Koinos](research/this-week.md): explorers show blocks, the Koinos Fund site shows votes; this puts a week of the whole chain on one page (item 108).
- [Contract safety check](research/contract-safety.md): what exists, and how five plain answers come from the live code and the contract audit (item 68).
- [Official links](research/official-links.md): what exists, and how the allowlist and look-alike check work (item 70).
- [Pre-deploy checklist](research/predeploy-check.md): no checklist of Koinos-specific traps existed; hints from our own lessons, the .wasm file and the upload Mana (item 76).
- [Plain-word glossary](research/glossary.md): about 50 Koinos words, one plain sentence each, linked to tools (item 106).
- [Game kit](research/game-kit.md): no shared game contracts exist on Koinos yet; ours is sealed, holds no tokens, and keeps check-ins, streaks, badges and top-10 boards (item 112).
- [Why won't it send?](research/why-wont-it-send.md): wallets show only the error; this shows waiting sends, held Mana and when it is safe to send again (item 113).
- [Mana budget helper](research/mana-budget.md): no ready "actions left" answer existed for apps; built on the Mana calculator's math (item 110).
- [Fair game helpers](research/fair-game-helpers.md): commit-and-reveal moves and dice from future blocks, on the raffle's number stream (item 111).
- [My Koinos card](research/koinos-card.md): @names and Kondor's QR existed separately; one card link that checks @names on chain and opens Pay me links (item 80).
- [Which wallet should I use?](research/which-wallet.md): the Koinos wallets found, which are left out and why (item 85).
- [Get KOIN safely](research/get-koin.md): exchange, bridge and swap routes into KOIN, and the traps (item 107).
- [Connect button kit](research/connect-button-kit.md): kondor-js waits forever without the extension; a stand-alone button that stops after 8 seconds (item 109).
- [Guided tour](research/site-tour.md): what exists and how the optional newcomer tour is built (item 127).
- [Spot the fake](research/spot-the-fake.md): a scam-spotting game with real Koinos look-alike tokens, poisoned addresses, @names and sites (item 119).
- [Koinos trivia daily](research/trivia-daily.md): no Koinos quiz existed; five built-in questions a day, each with its source (item 120).
- [Koin clicker daily](research/koin-clicker.md): a 30-second clicker that teaches Mana; no Koinos game like it existed (item 121).
- [Streak garden](research/streak-garden.md): no Koinos habit game existed; a forgiving daily streak with the game kit's marks, kept in the browser (item 122).
- [Easter egg hunt](research/egg-hunt.md): refillable token eggs hidden on the site's pages; what exists (faucets, the book's BUN drops, airdrop claims) and how the basket contract is built (item 128).
- [Report a scam](research/report-scam.md): GitHub report form, checked list, warnings in the wallet scanner (item 71).
- [Starter app](research/starter-app.md): no small copy-and-run Koinos app existed; plain files, pinned libraries, preview before signing (item 101).
- [Code cookbook](research/code-cookbook.md): koilib docs show single calls; everyday recipes, each run on a local chain (item 102).
- [Boss raid](research/boss-raid.md): no Koinos boss game existed; a sealed raid contract with no owner, damage from the block id (item 123).
- [Word of the block](research/word-of-the-block.md): no Koinos word game existed; the last block of the day before picks the word (item 124).
- [Chain scavenger hunt](research/scavenger-hunt.md): ten weekly clues checked against real blocks and this site's lists (item 125).
- [Found in search, nice when shared](research/search-previews.md): Open Graph tags, sitemap and RSS feeds, made without a site generator (item 156).
- [Install the hub as an app](research/installable-app.md): a standard web app manifest and a network-first offline copy (item 129).
- [Partner links](research/partner-links.md): outside services we recommend, each labelled with how it pays us, if at all (item 154).
- [Weekly challenge](research/weekly-challenge.md): one shared weekly goal counted from This week on Koinos's data (item 117).
- [Classroom pack](research/classroom-pack.md): money and scam lessons that exist for schools, and how ours use the book and the tools (item 167).
- [Sponsor spots](research/sponsor-spots.md): paid, labelled spots without an ad network, and how bookings are checked on chain (item 151).
- [I think I got hacked](research/got-hacked.md): a calm 7-step plan, each step opening our page for it (item 114).
- [Proof of when](research/proof-of-when.md): OpenTimestamps on Bitcoin, nothing on Koinos; a KOIN transfer with the fingerprint in its memo, no new contract (item 161).
- [Vortex bridge exploit replay](research/vortex-exploit.md): how the December 10, 2026 exploit was traced on both chains, and what the case file holds (item 168).
- [Producer report cards](research/producer-cards.md): a card per producer and burn pool, blocks against VHP without calling luck "missed" (item 98).
- [Top tokens this week](research/top-tokens.md): the ticker board of every KOIN pool, and how this week's change is kept without GitHub Actions (item 93).
- [Token profile page](research/token-profile.md): profiles signed by the token's own address, logos kept inside them (item 86).
- [Token logos](research/token-logos.md): the open logo list wallets can read, filled only from signed token profiles (item 87).
- [Holder snapshot at a block](research/holder-snapshot.md): who held a token at a past block, by replaying its own events (item 88).
- [Yearly tax report](research/tax-report.md): Koinos wallets are not read by tax apps; a Koinly-format file from account history (item 79).
- [Event decoder](research/event-decoder.md): any contract's, transaction's or block's events in plain words, decoded only with checked ABIs (item 103).
- [Journeys](research/journeys.md): five guided paths across tools with "Step 2 of 5" (item 135).
- [Spam token filter](research/spam-filter.md): junk airdrops hidden in the portfolio and wallet history (item 141).
- [Big holder moves](research/big-holder-moves.md): a token's biggest recent moves, sells into pools flagged (item 137).
- [Bug bounty board](research/bug-bounty.md): rewards for bugs, with the reward money checked live and every payout listed (item 144).
- [Contract playground](research/contract-playground.md): a form for any checked contract's read functions, checked ABIs only (item 148).
- [Invoice tracker](research/invoice-tracker.md): invoices to print or send, optional KOIN Pay me links, paid or not read from the chain (item 149).
- [Mana sponsor for any app](research/mana-sponsor.md): Carl's Mana Station made into a station anyone can run: daily Mana per wallet, plans paid in a token, gifts, tickets (item 130).
- [Wallet profile](research/wallet-profile.md): what exists and how it is built (item 169).
- [DAO wallet](research/dao-wallet.md): what exists (the Koinos Fund, governance) and how the sealed community wallet is built (item 171).
- [Dot Domino](research/dot-domino.md): a one-tap chain reaction to send to a friend, and how it is built (item 172).
- [Games you send to a friend](dare-games.md): the parts Dot Domino and its sister games share: dare link, result card, sounds.
- [Gem Minute](research/gem-minute.md): a 60-second gem joining game to send to a friend, and how it is built (item 175).
- [Think Alike](research/think-alike.md): ten fast picks to compare with a friend, and how a link carries them (item 173).
- [Copy My Shot](research/copy-my-shot.md): a trick shot your friend has to copy, and how it plays the same on every phone (item 174).
- [Add a Beat](research/add-a-beat.md): a song that friends build together, one instrument each, and how it is built (item 176).

## Upstream proposals

Changes we offer to other open-source Koinos projects. Each one is a draft for Carl to post himself.

- [koilib: timeouts and reserved Mana](upstream/koilib-proposal.md): issue text, pull request text
  and a tested patch ([provider-timeout.patch](upstream/koilib/provider-timeout.patch)) for koilib,
  from [koilib fixes](../tools/koilib-fixes/).
- [Koinos node: faster back-to-back transactions](upstream/koinos-node-proposal.md): two small
  questions for koinos-mempool and koinos-chain (held Mana after a block, dry-run nonce), from
  [item 18](research/fast-back-to-back-transactions.md).
