# Official links

## Item 70: Official links

**Real-world use.** Someone gets a link in a chat ("KoinDX airdrop, claim here") or searches for a project and
finds an ad. They paste the link and see at once: the real site, a fake made to look like one, or unknown. Apps and
bots can use the same open file and check.

**What exists (checked 2026-12-08).** Each project shows its own links on its own site, and the Koinos docs list
the chain's sites. On other chains, wallets and explorers keep phishing lists (for example MetaMask's
eth-phishing-detect, a blocklist of bad domains). Nothing on Koinos kept every project's real sites in one checked
place, and a blocklist can't keep up with new fakes, so this is an allowlist with a look-alike check. Nothing copied.

**How it is built.**
- `tools/official-links/data/projects.json`: the hand-checked part (Koinos, Kondor, A Few Pools first among apps,
  KoinDX, Knode Games, Trade Koinos, Vortex, Burn Koin, Kanvas, explorers, this site). Sites are https only; each
  entry says where it was checked. Socials only where one of our lists already shows them.
- `npm run official-links` builds `site/official-links/links.json` (`koinos-official-links/1`): contracts come from
  the known contracts list, the upgrade watch list and the verified token list; every verified token with its own
  website is added. A test fails when the committed file differs from what the build makes.
- `checkLink(url, list)`: official when site and path match (www and subdomains of a project's own domain count;
  on shared hosts like GitHub, X or the Chrome Web Store only the project's own path counts). Danger for the same
  name on another domain, swapped look-alike letters (0/o, 1/l, rn/m, vv/w), one letter off (two for long names),
  punycode (other alphabets), a real host used as the start of another one, or an address hidden before an @.
  Warning for a project's name with extra words, or http. Anything else is unknown, never "fake".
- The page never opens a pasted link and reads only its own file. KoinCity is not listed (it no longer exists).

## Item 160: Is this message a scam?

**Real-world use.** Carl (2026-12-09): the scam check should work for any scam, not only crypto, as a mode of
Official links. People get texts about parcels, banks and "Hi Mum, new number" far more often than fake airdrops.

**What exists (checked 2026-12-09).** Phone carriers and some banks filter scam texts; consumer guides (FTC, Action
Fraud) list the same warning signs in prose. Paste-a-message checkers exist but send the text to a server or an AI.

**What we built.** A "Is this message a scam?" box on the Official links page (`site/official-links/message.js`,
`tools/official-links/src/message-check.js`): nine plain signs (asks for a seed phrase, key or password; pretends to
be support; screen sharing; pay first; rushes you; a prize you did not enter; everyday scam stories; moves you to a
private chat; short links), each with a one-line reason, and every link in the message checked against the official
list. Nothing leaves the page, and no link is opened. A message with no signs says it can still be a scam. English
only for now.
