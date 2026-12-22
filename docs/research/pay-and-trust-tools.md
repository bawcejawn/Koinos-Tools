# Pay and trust tools (items 52 to 57)

Carl approved these on 2026-12-06: a token report card, then a "Pay & Gift" family for everyday payments
(Pay me links, gift links, split the bill, a tip jar) and a way to prove you own a wallet. Each one is
built in its own pull request. This note says what already exists, what we reuse, and why each is built
the way it is. It names no addresses: those live in the code, next to the tests that check them.

## Item 52: Token report card

**Real-world use.** Someone sends you a new token in a chat, or you see one trending. Before you buy,
you paste its address and get one grade, A to F, with a short reason for each check.

**What exists.**
- Other chains have token checkers: Token Sniffer and the DEXTools score (Ethereum and others),
  RugCheck (Solana), GeckoTerminal's pool checks. They look for copies of famous names, owner powers,
  taxes, holder concentration and thin or locked liquidity.
- Koinos: we found no token checker. The pieces exist on this site already, each on its own page:
  the verified token list and look-alike check (item 2), source verification (item 1), upgrade
  transparency (item 5), token holders (item 25), the launch template's settings in words (item 32),
  token locks (item 37), and pool reads for A Few Pools and KoinDX (items 13 and 47).

**How it is built.** The report card adds no check of its own: every reason calls one of those
libraries, so a fix in one tool fixes the report card too. Two small changes made that possible
without copying code: the liquidity positions tool now exports its A Few Pools pool read
(`readAfpPool`), and the token lock's published build fingerprints moved to a file with no
dependencies (`tools/token-lock/src/template.js`), so a read-only page can spot a lock without koilib.

**The grade.** Every token starts at 100. Each reason takes points off: red 30, amber 10, grey
(like not being on a list) 2, green nothing; two or more checks that could not be made keep it below A. A is 90 or more, B 75, C 60, D 40, below that F. A copy
of a famous token, or an address that is not a token, is always F. The numbers are in `GRADING` in the
code and on the page, so anyone can see why a token got its grade.

**Choices.**
- Pools and token locks are not counted as people when looking at who holds a token: a pool holding 60%
  is normal, a wallet holding 60% is a risk.
- Holders are graded only when the token's whole history was read (up to 3,000 entries or 25 seconds).
  A partial list shows only recently active accounts and would mislead, so it is marked "not checked"
  and links to the token holders page, which can read all of it.
- Taxes can only be read from the launch template. For any other token the page says so and suggests a
  small test buy and sell.
- Pool depth is the KOIN side of each pool (stablecoin pools converted with the A Few Pools KOIN/vUSDT
  price). A Few Pools is read and shown first, then KoinDX, and the main button is "Swap on A Few Pools".
  There is no swap button for an F.
- Read only: no wallet, no key, nothing sent. The page shows chain text with textContent only.

## Item 53: Pay me links

**Real-world use.** A bakery prints one QR code, "5 KOIN, one loaf", at its stall. A friend sends
"Pay 12 KOIN to @jo for pizza" in a chat. The payer opens the link, checks a preview, pays in their own
wallet, and both see Paid.

**What exists.**
- Other chains: Solana Pay (a link and QR format with a reference key to find the payment), EIP-681
  links on Ethereum, Stellar payment requests in wallets like Scopuly, and payment links in custodial
  apps. Venmo and Cash App do the same with accounts on a server.
- Koinos: we found no payment link or QR format. Wallets show an address QR code only (no amount,
  no way to see it was paid). The KCS-4 token standard has a `memo` field on `transfer`, which koilib's
  built-in token ABI already supports.

**How it is built.**
- The link holds everything (address, @name, token, amount, note, a 12-letter random request number),
  so there is no server and nothing to keep online. The note never goes on the chain.
- Paying is one ordinary token transfer with the memo `pay:<request number>`, like Solana Pay's
  reference key, but with the memo field every Koinos token already has. Any wallet that can set a memo
  could pay a link by hand.
- Paid or not is read from the payee's account history: a transfer of that token, to that address,
  with that memo, in a transaction that did not fail. What the token's own transfer event says arrived
  is what counts, so a token with a tax shows "part paid" honestly.
- The page reuses the address book (pick a saved contact; the payee is checked for look-alike
  addresses of saved contacts; save a payee), @names (a link made with @sam shows a red warning if
  @sam later points to another wallet, and the payment still goes to the link's address), and the same
  safety steps as every sending page: koilib's built-in token ABI only, a free dry run for the Mana,
  every signed transaction checked field by field, a paid request refused a second time.
- QR codes come from qrcode-generator 2.0.4 (MIT, Kazuhiko Arase, no dependencies, pinned), drawn on a
  canvas from its module grid so no HTML from the library reaches the page.

## Item 54: Gift links

**Update (Carl, 2026-12-06): gifts just arrive.** "Gifts and tips shouldn't need to be claimed. They should
just arrive with an informative note." The default is now a plain token transfer to the friend's address or @name
with the memo `gift:<note>`, signed and paid by the giver; the friend's history and "Gifts I got" show it with
the note. Gift links stay only for a friend with no wallet yet. Prior art: every Koinos wallet can send a transfer
with a memo, but none shows a gift with its note; this adds the convention and the reading side.

**Real-world use.** A birthday card with a QR code for 20 KOIN. A streamer drops a gift link in chat
for the first viewer to grab. A friend who is new to Koinos gets their first tokens without sending
anyone an address first.

**What exists.**
- Other chains: claim links ("Linkdrop" on Ethereum, Solana's gift links in some wallets), and red
  envelopes in Asian wallet apps. They either put a whole throwaway wallet's key in the link (the
  claimer's page then signs as that wallet) or lock tokens to a secret in a contract.
- Koinos: we found no gift or claim-link contract. The airdrop claims tool (item 43) pays a fixed list
  of addresses, which is the opposite case (the giver knows who).

**How it is built.**
- One shared contract (`koinos-tools-gifts/2`) holds every gift, on the escrow's proven pattern:
  reentrancy lock, fee tokens refused, only direct calls act for a person, code sealed forever, no owner.
- The page makes a new one-time gift key per gift; only its address goes on the chain. The key sits
  after the `#` of the link, so browsers never send it to a server.
- To claim, the key signs `sha256("koinos-tools-gift/1 claim", chain id, contract, gift id, wallet)`.
  The contract recovers the signer and sends the tokens only to that wallet. A plain secret ("whoever
  shows the password gets it") would let anyone who sees the claim on its way copy the secret and send
  the gift to themselves; the signature binds the wallet, so that can't happen. Because of that, anyone
  may send the claim (and pay its Mana).
- The giver can take a gift back until it is claimed; after it expires anyone can send it back to the
  giver, so nothing gets stuck. The link can be copied before the giver signs (the gift is found from
  the key's address), so a closed tab never loses a gift.
- Free to claim (Carl, 2026-12-06: "Receiving tips or gifts should not require holding koin. The sender
  should pay for mana costs", and no separate Mana helper): the giver adds 0.2 KOIN to the gift, and the gift
  contract pays the claim's Mana from it. The claim names the gift contract as payer and the gift key as
  payee, signed by the gift key only, so a brand-new wallet (or just an address) can claim. The contract pays
  only for one good claim of that gift (see tools/gift-links/README.md). Koinos lets a contract be a
  transaction's payer when its `authorize` says yes, which is what the picture book's sponsor uses too.
- Tips (item 56) already need no KOIN to receive: a tip is a plain transfer, and the sender pays its Mana.

## Item 55: Split the bill

**Real-world use.** Friends have dinner and one of them pays 120 KOIN for the table. They send one
link in the group chat. Sam, Lee and Ana each tap their own name and pay 40 KOIN back, and everyone
can see who has paid.

**What exists.**
- Splitwise, Venmo and Cash App split bills, with the list kept on their servers. Some wallets on
  other chains split one payment between addresses (the payer pays everyone at once), which is the
  other way round.
- Koinos: we found nothing for splitting a bill. Pay me links (item 53) already do one payment request.

**How it is built.**
- A bill is a list of Pay me requests to the same person, one per share, each with its own request
  number. The bill link holds them all (name, share, number), plus who gets paid, the token and a note.
- "Pay my share" opens that share's Pay me link, so the payment goes through the reviewed payment code,
  preview and checks of item 53. The split bill page builds, signs and sends nothing.
- Who has paid: the receiver's history is read once and checked for every share's memo, with the same
  rules as Pay me links (what arrived counts, failed transactions don't, each delivery counts once).
- Shares: people with an amount after their name pay that; the rest of the total is split evenly.
  What cannot be split evenly (the last tiny units) goes one unit at a time to the first people, so the
  shares always add up to the total exactly.
- Up to 20 people per bill, so the link still fits in a chat message. Anyone can pay any share: the
  page does not know who is who, and says so.

## Item 56: Tip jar

**Real-world use.** A streamer puts "Buy me a coffee" under their stream, a blogger at the end of a
post, a developer in a GitHub README. A fan taps it, picks 5 KOIN and tips from their own wallet.

**What exists.**
- Ko-fi, Buy Me a Coffee and Patreon do tip buttons with card payments, on their servers, for a fee.
- Crypto tip widgets on other chains (for example on Ethereum and Solana) usually load a script on
  the site, which then runs with the site's own powers.
- Koinos: we found no tip button. Pay me links (item 53) already do one payment request.

**How it is built.**
- The "one line" is a plain link styled as a button (and a Markdown line for READMEs). No script runs
  on the site it sits on, so it works on sites with a strict Content Security Policy and can't read or
  change them. Everything in it is escaped, and its look is inline so it needs no stylesheet.
- The link opens the tip page with the jar's address, @name, title and up to four suggested amounts.
  The visitor picks one; that makes a new Pay me request (its own request number) and opens it on the
  Pay me links page, where the reviewed payment code shows the preview and the visitor pays in Kondor.
  The tip jar builds no transaction.
- Carl wants the button on A Few Pools too: A Few Pools pastes the same line (a link to this page), so
  nothing of A Few Pools' code is shared and nothing of ours runs there.

## Item 57: Prove I own this wallet

**Real-world use.** A giveaway host on Discord needs to know the winner's wallet is really theirs
before paying. A buyer meeting a seller face to face wants to see the seller controls the wallet with
the tokens. Support staff want proof before helping with an account.

**What exists.**
- Bitcoin wallets have "sign message" and "verify message"; Ethereum has EIP-191 personal messages and
  EIP-4361 "Sign-In with Ethereum". Etherscan has a verify-signature page.
- Koinos: koilib has `Signer.signMessage` (the SHA-256 of the message) and `Signer.recoverAddress`, and
  Kondor's signer has `signMessage`. We found no page that makes or checks a wallet proof.

**How it is built.**
- The message is plain lines a person can read in Kondor before signing: "Koinos wallet proof", the
  wallet, a note, an optional challenge code, the time, and "Signing this moves no coins and gives no
  access". Its first line is fixed text, so it can never be a transaction's or block's hash, and the
  page only ever asks Kondor to sign a message in this exact shape.
- The proof is the message plus the signature, in a link. Checking it needs no node: the public key is
  recovered from the signature and turned into an address, which must be the wallet in the message.
- A proof can be copied and shown again by someone else. The answer, as with Sign-In with Ethereum's
  nonce, is a challenge: the person asking makes a fresh 8-letter code (a challenge link), and only
  accepts a proof that holds it. The check page turns green only when the asker types that code; a good
  signature without it stays amber ("signed by this wallet, but not yet proof it was made for you"). It
  also shows the proof's age, and the note should name who asked, so a proof can't be passed on.
- The checker refuses messages with extra, repeated, reordered or hidden-character lines, so what is
  shown is exactly what was signed.

## Item 131: Fairer report cards

**Real-world use.** A project owner sees a C for their token and wants to know why, and what they can
honestly do about it. A holder wants to trust that the grade is fair.

**What exists.** Token Sniffer and similar checkers on other chains list the reasons for a score, but
rarely what a project can do to fix each one, and some sell "audits" that raise a score. Koinos had no
token grade before item 52.

**What we did.** Built in PR 241 (2026-12-09, after Carl said some cards felt unfair): a check this
site cannot make no longer costs points (two or more missing checks only cap the grade at B), a
contract holding most of the supply is amber instead of red (it is often a staking pool), and every
card lists the real, fair fixes for each reason that isn't green: verify the source, put upgrades
behind a multisig, lock tokens or pool shares, add a pool, get on the token list. Nobody can pay for a
better grade. Put on the roadmap in PR 239.

## Item 159: QR codes for anything

**Real-world use.** Carl (2026-12-09): everyday tools are modes of existing tools, never duplicates. A market stall,
a club or a teacher wants a QR code for a menu, a website or a note; Pay me links already draws QR codes, so it does
this too, with "get paid in KOIN" one click away.

**What exists (checked 2026-12-09).** Many free QR makers exist, most with ads, sign-ups or tracking short links. Ours
puts the text straight into the code (no short link, nothing stored), using the same pinned qrcode-generator 2.0.4.

**What we built.** A "QR code for any link or text" card on the Pay me links page (`site/pay-links/qr-any.js`,
`tools/pay-links/src/qr-text.js`): up to 1,000 characters, UTF-8 so any language works, saved as a PNG. Links must be
web links; a link with a name hidden before the host (`https://afewpools.com@evil.example/`) and hidden
right-to-left characters are refused, and an http link is flagged. Nothing is signed or sent, and it never touches the
payment code.

## Item 152: Supporters wall

**Real-world use.** People who tip Koinos Tools get a thank-you anyone can see: their @name (or address) on the tip
jar page for 30 days. No sign-up, nothing to send us but the tip itself.

**What exists (checked 2026-12-10).** Supporter walls on Ko-fi, Buy Me a Coffee and GitHub Sponsors need an account
and show what the platform records. On Koinos nothing like it exists; the chain already records every tip.

**What we built.** `tools/tip-jar/src/supporters.js`, run by hand (`npm run supporters-wall`, read only; GitHub Actions only test and publish our own code):
it pages back through the donate address's account history on the public nodes until it passes 30 days, keeps KOIN
transfer events INTO the address (reverted transactions never count, sends out never count), and keeps wallets that
gave at least 1 KOIN in total in the window. Amounts are left out of the file on purpose: the wall thanks people, it
does not rank them. A wallet's main @name is shown only when it is clean and has no look-alike warning (a copy of
"koinos" shows as the address). The page (`site/tip-jar/supporters.js`) reads only `supporters.json` and
`tools.json`, checks the file, drops lines past their 30 days, and shows text only. If an update fails, the
published file is put back, so the wall never empties by accident. Honest limits: a tip counts only once a node
has its time; at most 100 supporters and 40 history pages per run.

## Item 67: Dead or alive (part of the token report card)

The report card now says when a token was last used, how often in the last 30 days, and how many accounts still hold it.

- **Prior art:** on other chains, token pages show "last transfer" and holder counts (explorers, DEXTools); Koinos explorers
  list transfers but don't date the last one in plain words. Nothing to reuse.
- **How:** one `account_history.get_account_history` read of the token's newest 50 entries, dated through the transaction and
  block stores (the wallet history's `addTimes`). System tokens (KOIN, VHP) need no read.
- **Grading (fair):** used in the last 90 days: green; 90 days to a year: quiet, no points; over a year: "looks abandoned",
  amber (10 points), with a fair way back (an airdrop claim anyone can take). A read that fails costs nothing and says so.
## Item 166: Split the bill, plain calculator

**Real-world use.** Carl (2026-12-09) picked the split bill calculator from the outsider (non-crypto) list, as a mode
of Split the bill rather than a new tool. Most people splitting a dinner just need the sums, with a tip.

**What exists (checked 2026-12-09).** Plenty of tip and split calculators exist, many with ads. Ours has none, works in
any money, and turns into a KOIN bill with one optional button.

**What we built.** A "Just work out the shares" card on the Split the bill page (`site/split-bill/calculator.js`,
`tools/split-bill/src/calculator.js`): total, tip in %, a head count or names (with "Ana: 30" for someone who had
more). Sums are whole cents, the same rule as the KOIN bill: leftover cents go to the first people, so shares always
add up to the total exactly. It reads nothing from a node. "Get paid back in KOIN" only copies the shares into the
bill form below; the person still adds their address and presses Split it.

## Item 78: Receipts (part of Pay me links)

**Real-world use.** A seller or a payer needs proof a payment happened: for a shop's books, a refund question or a
tax helper. A screenshot of a wallet proves little; a receipt that anyone can check again is better.

**What exists (checked 2026-12-11).** Kondor and KoinosScan show a transaction, but not as a receipt tied to what
was bought. Nothing in the Koinos community makes receipts from payment requests.

**How it is built.** `tools/pay-links/src/receipt.js` arranges what `findPayment` already found (no new chain
reads, no new signing code): who was paid, the note, every payer with the amount that arrived and its transaction
(linked to the transaction explainer), the date it was checked, and the request's own link, which shows Paid from
the chain to anyone who opens it. The page shows it once a request is paid, with Print (the shared `.paper` sheet,
also used by the invoice tracker) and Copy receipt.
