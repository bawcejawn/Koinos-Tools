// "Sam's Big Koinos Day": the story, one chapter at a time. Readers do every step themselves,
// inside the book: make a wallet, claim airdrops, swap, add and remove liquidity on A Few Pools,
// launch a token, airdrop it, lock and stake, and run the FLOUR DAO.
//
// WHICH TOOLS GO IN THE BOOK (Carl, 2026-12-06): only tools a beginner would use, and only where they fit
// the story. Advanced and developer tools stay out, or go in an extra chapter at the end. Nothing checks
// that every tool is here.
//
// HOW THE STORY GROWS: chapters open one after another. A chapter opens when every step in the chapters
// before it is done (or skipped, where skipping is allowed). Finishing a chapter opens a bonus airdrop
// (CHAPTER_BONUS in ledger.js: once per wallet, like every airdrop). Extra chapters (extra: true) have no
// steps and open when the story is done. The book's "Chapters" list shows all of this.
//
// HOW TO ADD A CHAPTER (or a page):
//  1. Add an object to CHAPTERS below (chapters show in this order; extra chapters go last).
//  2. Each page has:
//     - id:    short and unique in the whole book (used in the link, like book/#claim-welcome).
//     - text:  the story, in easy words. At most 32 words (tests/book.test.js checks).
//     - scene: the picture. bg is one of BACKGROUNDS in art.js; cast is 'who:pose' or 'who:pose:mood'
//              (CAST, POSES, MOODS in art.js); props are PROPS in art.js; say is a short speech bubble.
//     - tools: ids of live tools from site/tools.json this page is about (can be empty). The real tool is
//              linked in small print under the page ("The real tool").
//     - action (optional): a "Your turn" step from ACTIONS in actions.js. The reader does it right
//              here in the book; Next waits until it is done (or skipped, where skipping is allowed).
//     - also (optional): [{ href, label }] links to Carl's sites (A Few Pools, Knode Games), https only.
//              They open in a new tab. Links only: never copy code from those projects.
//     - quiz (optional): { q, options: [2 to 4 short answers], answer: index of the right one, why }
//     - toy (optional): one of TOYS in toys.js, a small pretend version to play with.
//  3. Run npm test.
//
// Words: short sentences, everyday words, no jargon without a plain meaning next to it.

export const TITLE = "Sam's Big Koinos Day";
export const SUBTITLE = "A mystery you play: the Copycat is after Grandma's golden recipe! Make a wallet, collect coins, trade and launch your own coin before tonight's Bake-off. Finish chapters to open new ones and collect bonus coins.";

export const CHAPTERS = [
  {
    id: 'morning',
    title: 'Good morning, Sam!',
    emoji: '🌅',
    pages: [
      {
        id: 'meet-sam',
        text: "This is Sam. Sam runs a little bakery. Tonight is the big Bake-off, and Sam will bake Grandma's secret golden recipe. Today Sam uses Koinos for everything. So will you!",
        scene: { bg: 'home', cast: ['sam:wave'], props: ['buns'] },
        tools: [],
      },
      {
        id: 'what-is-koinos',
        text: 'What is Koinos? It is like a big notebook that everyone shares. Everyone can read it. Nobody can erase anything.',
        scene: { bg: 'chain', cast: ['sam:point:wow'], props: ['blocks'] },
        tools: [],
        toy: 'notebook',
      },
      {
        id: 'secret-words',
        text: 'To use Koinos you need a wallet. A wallet has a secret key. Whoever knows the key owns the coins. So never share it!',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['lock'], say: 'Shh!' },
        tools: [],
        quiz: {
          q: 'A website asks for your secret key. What do you do?',
          options: ['Type it in', 'Say no and leave', 'Send it to a friend'],
          answer: 1,
          why: 'Real apps never ask for it. Your wallet signs for you, and the key stays inside.',
        },
      },
      {
        id: 'make-wallet',
        text: 'Your turn! Make your own guest wallet. It lives in this browser, so you can start right now. No download needed.',
        scene: { bg: 'home', cast: ['sam:cheer:happy'], props: ['phonebig'] },
        tools: [],
        action: 'make-wallet',
      },
      {
        id: 'backup',
        text: 'Sam writes the key on paper and hides it. If the browser forgets, the paper remembers. Back yours up too.',
        scene: { bg: 'home', cast: ['sam:think'], props: ['scroll', 'lock'] },
        tools: [],
        action: 'backup',
      },
      {
        id: 'the-note',
        text: "Then a note slides under the door. It has tiny paw prints! I will get your golden recipe before the Bake-off. Signed, the Copycat.",
        scene: { bg: 'bakery', cast: ['sam:think:wow'], props: ['scroll', 'paws'], say: 'Who is that?!' },
        tools: [],
      },
    ],
  },
  {
    id: 'first-coins',
    title: 'First coins',
    emoji: '🪙',
    pages: [
      {
        id: 'mana',
        text: 'Doing things on Koinos uses Mana, like energy. New wallets have none. So the book pays your Mana for you!',
        scene: { bg: 'home', cast: ['sam:cheer'], props: ['bolt'] },
        tools: ['mana-calculator'],
        also: [{ href: 'https://knodegames.com/mana.html', label: '⚡ Knode Games Mana tool' }],
        toy: 'mana',
      },
      {
        id: 'glossary',
        text: 'Mana, VHP, burn... so many new words! Sam keeps a little word book. Each word gets one short line and a picture.',
        scene: { bg: 'home', cast: ['sam:think:wow'], props: ['book'], say: 'What is VHP?' },
        tools: ['glossary'],
      },
      {
        id: 'claim-welcome',
        text: 'Flour, or FLOUR, is the bakery coin. You cannot buy it. You get it by reading! Claim your welcome gift.',
        scene: { bg: 'bakery', cast: ['sam:cheer:happy'], props: ['gift', 'coins'] },
        tools: ['airdrop-claims'],
        action: 'claim-welcome',
      },
      {
        id: 'history',
        text: 'What happened in my wallet? The history tells it like a diary, newest first, in plain words.',
        scene: { bg: 'home', cast: ['sam:think'], props: ['scroll'] },
        tools: ['wallet-history', 'tx-explainer'],
        action: 'history',
      },
      {
        id: 'portfolio',
        text: 'What do I have, and what is it worth? The portfolio adds it all up. It never counts fake coins.',
        scene: { bg: 'home', cast: ['sam:phone:happy'], props: ['coins', 'chart'] },
        tools: ['portfolio'],
        action: 'portfolio',
      },
      {
        id: 'names',
        text: 'Wallet addresses are long and hard to read. So Sam picks a short name: @sambakes. Pick yours!',
        scene: { bg: 'home', cast: ['sam:wave'], props: ['tag'], say: '@sambakes' },
        tools: ['names'],
        also: [{ href: 'https://knodegames.com/names.html', label: '🏷️ Knode Games names' }],
        action: 'name',
      },
      {
        id: 'address-book',
        text: 'Sam saves friends in an address book. Before sending, Sam checks: is this really Mia? Or a copy?',
        scene: { bg: 'home', cast: ['sam:think'], props: ['book', 'magnifier'] },
        tools: ['address-book'],
        action: 'contacts',
      },
      {
        id: 'paw-app',
        text: "Buzz! A new app wants to help Sam win the Bake-off. Its logo has tiny paw prints. Sam gets a funny feeling about it\u2026",
        scene: { bg: 'home', cast: ['sam:phone:wow'], props: ['phonebig', 'paws'], say: 'Hmm…' },
        tools: [],
      },
    ],
  },
  {
    id: 'safe',
    title: 'The Copycat',
    emoji: '🛡️',
    pages: [
      {
        id: 'copycat',
        text: "Uh oh. The Copycat makes fake coins and tricky apps to fool bakers. That is how it plans to get the recipe! Let us check your wallet.",
        scene: { bg: 'market', cast: ['sam:think:wow'], props: ['magnifier'], say: 'Hmm…' },
        tools: [],
      },
      {
        id: 'scan',
        text: 'First, a safety check. Like a doctor, the scanner looks for risky things in your wallet.',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['shield', 'magnifier'] },
        tools: ['wallet-scanner'],
        also: [{ href: 'https://knodegames.com/trust.html', label: '🛡️ Knode Games trust check' }],
        action: 'scan',
      },
      {
        id: 'allowances',
        text: 'The scan found it! An app may spend all your FLOUR. You never use it. Cancel that permission now.',
        scene: { bg: 'home', cast: ['sam:point'], props: ['lock'] },
        tools: ['allowances'],
        action: 'revoke',
      },
      {
        id: 'contract-safety',
        text: 'A new app asks Sam to deposit FLOUR. First Sam asks five questions. Can its owner freeze it? Make more coins? Change its code?',
        scene: { bg: 'home', cast: ['sam:think'], props: ['magnifier', 'lock'], say: 'Who is the boss?' },
        tools: ['contract-safety'],
      },
      {
        id: 'look-alikes',
        text: 'Look! A million K0IN just arrived. That is a zero, not an O. It is a copy. The token list knows.',
        scene: { bg: 'market', cast: ['sam:think:wow'], props: ['magnifier', 'coins'] },
        tools: ['token-list'],
        action: 'fake-coin',
      },
      {
        id: 'official-links',
        text: 'A message says: free KOIN at k0indx.com! Sam pastes the link into Official links. It says FAKE. Sam opens the real site from the list instead.',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['magnifier'], say: 'Nice try!' },
        tools: ['official-links'],
      },
      {
        id: 'report-card',
        text: "Jo wants Sam to buy a brand new coin, fast! Sam checks its report card: an F. One wallet holds almost all of it. Is Jo helping the Copycat?",
        scene: { bg: 'market', cast: ['sam:think:wow', 'jo:point'], props: ['magnifier', 'coins'], say: 'F?' },
        tools: ['token-report-card'],
        quiz: {
          q: 'A new coin gets an F on its report card. What do you do?',
          options: ['Buy it fast before it goes up', 'Read why, and keep my KOIN'],
          answer: 1,
          why: 'An F means big risks, like one wallet that can sell everything at once. Read the reasons first.',
        },
      },
      {
        id: 'token-grades',
        text: 'Sam sees every coin on Koinos at once, each with a grade. Green A coins on one side, red F coins on the other. Sam taps A.',
        scene: { bg: 'market', cast: ['sam:point'], props: ['chart', 'check'], say: 'All of them!' },
        tools: ['token-grades'],
      },
      {
        id: 'known-contracts',
        text: 'A long address pops up. What is it? Look it up. A known name helps. An unknown one means: slow down and check twice.',
        scene: { bg: 'lab', cast: ['sam:point:happy'], props: ['tag', 'magnifier'], say: 'Who is this?' },
        tools: ['known-contracts'],
        action: 'look-up',
      },
      {
        id: 'chain-memory',
        text: "Jo says sorry: a stranger sold Jo that coin. Then Jo shows Sam four coins all called BTC. Koinos remembers every one. Only the past tells them apart.",
        scene: { bg: 'chain', cast: ['sam:think:wow', 'jo:point'], props: ['blocks', 'magnifier'], say: 'Four BTCs?' },
        tools: ['chain-memory'],
        quiz: {
          q: 'Two coins have the same name. How do you know which is real?',
          options: ['Pick the cheaper one', 'Look up its address and history'],
          answer: 1,
          why: 'Anyone can copy a name. The address and its past cannot be copied.',
        },
      },
      {
        id: 'contract-finder',
        text: 'Sam types BTC into a big search box. Four coins pop up. Only one has the green Verified badge. That is the one.',
        scene: { bg: 'lab', cast: ['sam:point:happy'], props: ['magnifier', 'tag'], say: 'Found it!' },
        tools: ['contract-finder'],
      },
      {
        id: 'report-scam',
        text: 'The Copycat sends Kim a fake free gift. Kim reports it. Once checked, everyone who scans their wallet sees a red warning.',
        scene: { bg: 'town', cast: ['kim:point', 'sam:think:wow'], props: ['shield'], say: 'Watch out!' },
        tools: ['report-scam'],
      },
      {
        id: 'explain',
        text: 'Every time you act in this book, you first see what will happen, in plain words. Then you choose: Continue or Cancel.',
        scene: { bg: 'home', cast: ['sam:phone:happy'], props: ['shield'], say: 'Continue?' },
        tools: ['tx-explainer', 'sign-preview'],
        quiz: {
          q: 'You do not understand what you are about to sign. What do you do?',
          options: ['Press Cancel', 'Sign it anyway'],
          answer: 0,
          why: 'If it is not clear, do not sign. You can always ask and try again later.',
        },
      },
      {
        id: 'one-address',
        text: "The F coin came from one address. So did the fake K0IN and the risky app. Three tricks, one address. Sam writes it down. Now Sam knows the Copycat's wallet.",
        scene: { bg: 'home', cast: ['sam:think:wow'], props: ['magnifier', 'paws'], say: 'One address!' },
        tools: [],
      },
      {
        id: 'spot-the-fake',
        text: 'Game time! Two coins, same name. Which is real? Sam checks the address, not the name, and wins ten in a row.',
        scene: { bg: 'home', cast: ['sam:cheer', 'jo:wave'], props: ['twocoins', 'magnifier'], say: 'Got it!' },
        tools: ['spot-the-fake'],
      },
    ],
  },
  {
    id: 'friends',
    title: 'Paying friends',
    emoji: '💌',
    pages: [
      {
        id: 'pay-link',
        text: 'A customer wants a loaf. Sam shows a QR code: Pay 5 KOIN for one loaf. The customer scans it, checks it and pays. Sam\'s phone says Paid!',
        scene: { bg: 'market', cast: ['sam:phone:happy', 'lee:cheer'], props: ['buns', 'phonebig'], say: 'Paid!' },
        tools: ['pay-links'],
        action: 'pay-link',
        quiz: {
          q: 'Why is a pay link safer than typing an address?',
          options: ['Nobody types the address or amount, so nothing goes to the wrong place', 'It is faster to type'],
          answer: 0,
          why: 'The link carries the address and amount. You only check them and say yes in your wallet.',
        },
      },
      {
        id: 'gift-link',
        text: 'It is Lee\'s birthday! Sam sends 3 FLOUR straight to @lee with a note: Happy birthday! It lands in Lee\'s wallet at once. Nothing to claim.',
        scene: { bg: 'market', cast: ['sam:cheer', 'lee:cheer:wow'], props: ['gift', 'phonebig'], say: 'For you!' },
        tools: ['gift-links'],
        action: 'gift-link',
        quiz: {
          q: 'What does Lee have to do to get the gift?',
          options: ['Nothing: it is already in Lee\'s wallet, with Sam\'s note', 'Pay a fee to open it'],
          answer: 0,
          why: 'A gift arrives by itself. The giver signs and pays the tiny Mana cost. Friend has no wallet yet? Then send a gift link.',
        },
      },
      {
        id: 'split-bill',
        text: 'Lunch with friends! Lee pays 12 KOIN for the whole table, then sends one link. Sam and Ana each tap their name and pay 4 KOIN back.',
        scene: { bg: 'market', cast: ['lee:phone:happy', 'sam:cheer'], props: ['buns', 'phonebig'], say: 'All paid!' },
        tools: ['split-bill'],
        action: 'split-bill',
        quiz: {
          q: 'How does Lee know who has paid?',
          options: ['The bill link shows a tick next to each name, read from the chain', 'Lee has to ask everyone'],
          answer: 0,
          why: 'Each share is paid with its own number in the memo, so the page can find it on the chain.',
        },
      },
      {
        id: 'tip-jar',
        text: 'A street singer has a tip button on her page. Lee loved the song, taps the button, picks 2 KOIN, checks the box and tips her.',
        scene: { bg: 'market', cast: ['lee:phone:happy', 'sam:cheer'], props: ['phonebig'], say: 'Thank you!' },
        tools: ['tip-jar'],
        action: 'tip-jar',
        quiz: {
          q: 'Where does a tip go?',
          options: ['Straight to the singer\'s own wallet', 'To a company that keeps part of it'],
          answer: 0,
          why: 'The button is just a link. The tip goes from your wallet to hers, with nobody in between.',
        },
      },
      {
        id: 'koinos-card',
        text: 'Sam makes a Koinos card: @sam, a QR code, a Pay me button. Now Sam shares one short link instead of a long address.',
        scene: { bg: 'market', cast: ['sam:phone:happy', 'mia:wave'], props: ['phonebig'], say: 'Scan me!' },
        tools: ['koinos-card'],
      },
      {
        id: 'wallet-proof',
        text: "Sam won the cupcake contest and a Bake-off spot! The host asks: is that wallet really yours? Sam signs a note. No coins move, and the host sees a green tick.",
        scene: { bg: 'market', cast: ['sam:phone:happy', 'lee:cheer'], props: ['phonebig'], say: 'It is mine!' },
        tools: ['wallet-proof'],
        action: 'wallet-proof',
        quiz: {
          q: 'What does signing a wallet proof cost?',
          options: ['Nothing: no coins move and no Mana is spent', 'A small fee in KOIN'],
          answer: 0,
          why: 'Signing a message is not a transaction. Only sign messages that start with Koinos wallet proof.',
        },
      },
      {
        id: 'recipe-box',
        text: "Back at the bakery, the recipe box is open! Paw prints everywhere. But Sam smiles. The paper inside was only a copy. So where is the real recipe?",
        scene: { bg: 'bakery', cast: ['sam:think:happy'], props: ['chest', 'paws'], say: 'Ha!' },
        tools: [],
      },
    ],
  },
  {
    id: 'market',
    title: 'At the market',
    emoji: '🛒',
    pages: [
      {
        id: 'claim-flour',
        text: 'Market day! The baker gives away 10 Bun Coins. BUN is rare. Now you hold two coins: FLOUR and BUN.',
        scene: { bg: 'market', cast: ['sam:cheer'], props: ['gift', 'buns'] },
        tools: ['airdrop-claims'],
        action: 'claim-flour',
      },
      {
        id: 'early-bird',
        text: 'The bakery opens an early bird airdrop. Each claim gets a little less than the one before. Mia, Lee and Ana came first. Hurry!',
        scene: { bg: 'bakery', cast: ['sam:cheer:wow', 'mia:wave'], props: ['gift', 'buns'], say: 'Early bird!' },
        tools: ['airdrop-claims'],
        action: 'early-bird',
      },
      {
        id: 'swap',
        text: 'Sam wants more BUN. Swap some FLOUR for BUN on A Few Pools. FLOUR trades pay a 2% tax. See the price, then swap.',
        scene: { bg: 'market', cast: ['sam:point'], props: ['scale'] },
        tools: ['swap-quote'],
        also: [{ href: 'https://afewpools.com/liquidity.html?pool=BUN/FLOUR&ref=book', label: '🏊 The BUN/FLOUR pool on A Few Pools' }],
        action: 'swap',
      },
      {
        id: 'koin-price',
        text: 'What is one KOIN worth in dollars? Sam checks the big pools on A Few Pools and KoinDX. Bigger pools count more.',
        scene: { bg: 'market', cast: ['sam:point:happy'], props: ['coins', 'chart'], say: 'One KOIN is…' },
        tools: ['koin-usd-price'],
        quiz: {
          q: 'A tiny pool shows a strange price. What happens?',
          options: ['It is skipped', 'It sets the price'],
          answer: 0,
          why: 'Pools with little money in them are left out, so they cannot fake the price.',
        },
      },
      {
        id: 'add-liquidity',
        text: 'Where do swaps come from? From a pool that people fill. Put FLOUR and BUN in A Few Pools. You get a share of swap fees!',
        scene: { bg: 'market', cast: ['sam:cheer:happy'], props: ['coins', 'chart'] },
        tools: [],
        also: [{ href: 'https://afewpools.com/liquidity.html?pool=BUN/FLOUR&action=add&amount=5&ref=book', label: '🏊 Add to BUN/FLOUR on A Few Pools' }],
        action: 'add-liquidity',
      },
      {
        id: 'pool-share',
        text: 'Shoppers swap all day, and the pool keeps a small fee each time. Did pooling beat just keeping your coins? Check both, side by side.',
        scene: { bg: 'market', cast: ['sam:think'], props: ['twocoins', 'scale'], say: 'Pool or keep?' },
        tools: ['liquidity-positions'],
        action: 'pool-share',
      },
      {
        id: 'remove-liquidity',
        text: 'Your coins are not stuck. Take some back out of the pool whenever you like. You get both coins back.',
        scene: { bg: 'market', cast: ['sam:point'], props: ['coins'] },
        tools: [],
        also: [{ href: 'https://afewpools.com/liquidity.html?pool=BUN/FLOUR&action=remove&ref=book', label: '🏊 Take out of BUN/FLOUR on A Few Pools' }],
        action: 'remove-liquidity',
      },
      {
        id: 'escrow',
        text: 'Lee wants to trade with Sam, but they never met. The escrow box holds both sides. The swap happens only when both are in.',
        scene: { bg: 'market', cast: ['sam:point', 'lee:wave'], props: ['chest'] },
        tools: ['escrow'],
        toy: 'escrow',
      },
      {
        id: 'why-wont-it-send',
        text: 'Mia presses Send, but nothing happens. Is it stuck? Sam checks: one send is waiting, and Mana is low. Wait a minute, then it works.',
        scene: { bg: 'market', cast: ['mia:think', 'sam:point'], props: ['bolt', 'magnifier'], say: 'Just wait!' },
        tools: ['why-wont-it-send'],
      },
      {
        id: 'big-hat',
        text: "A stranger in a big hat offers Sam 1,000 KOIN for the golden recipe. You send first! Sam says: only through escrow. The stranger runs off. Was that a tail?",
        scene: { bg: 'market', cast: ['sam:point:wow'], props: ['chest', 'paws'], say: 'Escrow only!' },
        tools: [],
      },
      {
        id: 'which-wallet',
        text: 'Kim asks which wallet to get. Sam says: Kondor on a computer, a fingerprint wallet on a phone. And never tell anyone your secret words!',
        scene: { bg: 'home', cast: ['kim:think', 'sam:phone:smile'], props: ['shield'], say: 'Pick one!' },
        tools: ['which-wallet'],
      },
      {
        id: 'get-koin',
        text: 'Jo wants real KOIN. Sam says: check the address, pick the Koinos network, and send a little first. A coin just named KOIN may be a fake!',
        scene: { bg: 'market', cast: ['jo:think', 'sam:point'], props: ['magnifier', 'coins'], say: 'Little first!' },
        tools: ['get-koin'],
      },
      {
        id: 'site-tour',
        text: 'Kim is new. Sam shows the short tour of Koinos Tools. Eight stops: make a wallet, connect it, spot tricks. Skip any stop!',
        scene: { bg: 'home', cast: ['sam:point:smile', 'kim:think'], props: ['book'], say: 'Take the tour!' },
        tools: ['site-tour'],
      },
      {
        id: 'classroom-pack',
        text: 'Sam\'s teacher reads this book with the whole class, then everyone plays the scam text quiz. Teachers get three free lessons, ready to print.',
        scene: { bg: 'home', cast: ['sam:point:happy', 'kim:wave'], props: ['book'], say: 'Class game!' },
        tools: ['classroom-pack'],
      },
      {
        id: 'got-hacked',
        text: 'Oh no! Kim signed on a fake site. Sam stays calm. Cancel spending rights. Make a new wallet. Move what is left. Warn others.',
        scene: { bg: 'home', cast: ['kim:think', 'sam:point'], props: ['shield'], say: 'Stay calm!' },
        tools: ['got-hacked'],
      },
      {
        id: 'proof-of-when',
        text: 'Mia writes a song. She stamps its fingerprint on Koinos. The song stays at home, but now anyone can see she had it first.',
        scene: { bg: 'home', cast: ['mia:happy', 'sam:point'], props: ['book'], say: 'Mine first!' },
        tools: ['proof-of-when'],
      },
      {
        id: 'top-tokens',
        text: 'Sam sees a big board of every token. He taps a column to sort it. A tiny pool jumps a lot, so it says thin.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['top-tokens'],
      },
      {
        id: 'tax-report',
        text: 'Tax time! Sam picks a year. The book makes one neat list of every swap, reward and send, ready for his helper.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['tax-report'],
      },
      {
        id: 'invoice-tracker',
        text: 'Sam bakes cakes for a party. He makes a neat bill with a pay link. When they pay, his list says Paid by itself.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['invoice-tracker'],
      },
      {
        id: 'wallet-profile',
        text: 'Sam taps his address. One card shows his coins, his pool share, his @name and his game. Only he gets the buttons.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['wallet-profile'],
      },
    ],
  },
  {
    id: 'kondor',
    title: 'A real wallet',
    emoji: '🔐',
    pages: [
      {
        id: 'kondor',
        text: 'Guest wallets are for learning. Real wallets, like Kondor or Koin Vault, keep keys safer. Move your wallet there, or keep going as a guest.',
        scene: { bg: 'home', cast: ['sam:phone:happy'], props: ['lock', 'shield'] },
        tools: [],
        action: 'kondor',
      },
      {
        id: 'claim-holders',
        text: 'A thank-you from the bakery! This gift is only for people who hold FLOUR. You do. Claim it!',
        scene: { bg: 'bakery', cast: ['sam:cheer', 'ana:cheer'], props: ['gift2'] },
        tools: ['airdrop-claims', 'token-holders'],
        action: 'claim-holders',
      },
      {
        id: 'ana-key',
        text: "Ana runs in. Someone tried to open Ana's old guest wallet last night! Good thing Ana moved to a real wallet. What is the Copycat after now?",
        scene: { bg: 'bakery', cast: ['ana:wave:wow', 'sam:think:wow'], props: ['keys', 'paws'] },
        tools: [],
      },
    ],
  },
  {
    id: 'your-coin',
    title: 'Your own coin',
    emoji: '🚀',
    pages: [
      {
        id: 'launch',
        text: 'Sam made Flour. Now it is your turn! Pick a name and a symbol, and launch your own coin from a checked recipe.',
        scene: { bg: 'bakery', cast: ['sam:cheer:happy'], props: ['rocket'] },
        tools: ['token-launch', 'source-verification'],
        action: 'create-token',
      },
      {
        id: 'launch-rules',
        text: 'Good coins have fair rules. Tax on buys and sells is 10% at most. It can only go down. The code can be locked forever.',
        scene: { bg: 'bakery', cast: ['sam:point'], props: ['lock', 'coins'] },
        tools: ['token-launch', 'contract-diff'],
        quiz: {
          q: 'What is the biggest tax a coin made here can have?',
          options: ['10%', '50%', '100%'],
          answer: 0,
          why: 'The template stops at 10%, and the owner can only lower it.',
        },
      },
      {
        id: 'airdrop-send',
        text: 'Share your coin! Send some to every FLOUR holder at once. They get it without claiming. Or keep it all. Your choice.',
        scene: { bg: 'bakery', cast: ['sam:cheer'], props: ['gift', 'people'] },
        tools: ['airdrop', 'token-holders'],
        action: 'airdrop-send',
      },
      {
        id: 'lock',
        text: 'Lock some of your coins in a time box. They come out later, bit by bit. Buyers can see you will not sell them all at once.',
        scene: { bg: 'bakery', cast: ['sam:think'], props: ['lock', 'clock'] },
        tools: ['token-lock'],
        action: 'lock',
      },
      {
        id: 'stake',
        text: 'Make a staking pool: people park your coin and get rewards. Then try one yourself: stake FLOUR, wait a week, collect.',
        scene: { bg: 'bakery', cast: ['sam:happy', 'ana:cheer'], props: ['coins', 'lock'] },
        tools: ['token-lock'],
        action: 'stake',
      },
      {
        id: 'copy-coin',
        text: "Sam's coin is out! Then a copy pops up, with the same name and picture. Its report card: F, and nothing locked. The Copycat copies everything. But it cannot copy the past.",
        scene: { bg: 'bakery', cast: ['sam:think:wow'], props: ['coins', 'paws', 'magnifier'], say: 'A copy?!' },
        tools: [],
      },
    ],
  },
  {
    id: 'team',
    title: 'The bakery team',
    emoji: '🏛️',
    pages: [
      {
        id: 'multisig',
        text: 'The bakery wallet has 3 keys: Sam, Ana and Lee. 2 must agree to send. One lost key cannot empty it.',
        scene: { bg: 'bakery', cast: ['sam:point', 'ana:wave', 'lee:stand'], props: ['keys'] },
        tools: ['multisig'],
        toy: 'multisig',
      },
      {
        id: 'recipe-safe',
        text: "Now Sam tells the secret: the golden recipe is locked in the bakery wallet. The Copycat got Lee's key! But one key opens nothing. Two must agree.",
        scene: { bg: 'bakery', cast: ['sam:point', 'lee:think:wow'], props: ['keys', 'recipe', 'lock'], say: 'Phew!' },
        tools: [],
      },
      {
        id: 'poll',
        text: 'Just asking? Sam opens a free poll: which bun next? Every wallet taps thumbs up or down. Nothing gets locked.',
        scene: { bg: 'town', cast: ['sam:point', 'lee:cheer:happy'], props: ['ballot'], say: '👍 or 👎?' },
        tools: ['community-polls'],
        action: 'poll',
        quiz: {
          q: 'Sam just wants to know what people like. Which is best?',
          options: ['A free poll', 'A locked token vote'],
          answer: 0,
          why: 'A free poll is a quick signal. A token vote locks coins and decides for real.',
        },
      },
      {
        id: 'raffle',
        text: 'Cake giveaway! Who wins? A block that nobody has seen yet picks the winner. Nobody can cheat, not even Sam.',
        scene: { bg: 'bakery', cast: ['sam:cheer:wow'], props: ['ticket', 'cake'] },
        tools: ['raffle'],
        toy: 'raffle',
      },
      {
        id: 'game-time',
        text: 'Break time! Kim and Lee play a real game on Koinos at Knode Games. Tap the button to play too.',
        scene: { bg: 'town', cast: ['kim:cheer', 'lee:happy'], props: ['phonebig', 'cake'] },
        tools: [],
        also: [{ href: 'https://knodegames.com/', label: '🎮 Play Knode Games' }],
      },
    ],
  },
  {
    id: 'bun-dao',
    title: 'The FLOUR DAO',
    emoji: '🗳️',
    pages: [
      {
        id: 'dao',
        text: 'A DAO is a club where the members decide together. In the FLOUR DAO, anyone holding FLOUR can make a proposal. Make one!',
        scene: { bg: 'town', cast: ['sam:point', 'mia:wave', 'lee:stand'], props: ['ballot'], say: 'Your idea?' },
        tools: ['dao-voting'],
        action: 'dao',
      },
      {
        id: 'vote',
        text: 'Now FLOUR holders vote yes or no. Your FLOUR is locked while you vote, so nobody can vote twice. Then count the votes!',
        scene: { bg: 'town', cast: ['sam:cheer', 'mia:wave', 'kim:cheer'], props: ['ballot'] },
        tools: ['dao-voting'],
        action: 'vote',
      },
      {
        id: 'dao-wallet',
        text: 'The club gets a shared wallet with no key. Members vote to pay the oven fixer. After a waiting day, anyone presses Pay. Nobody can grab the rest.',
        scene: { bg: 'town', cast: ['sam:happy', 'ana:cheer'], props: ['chest', 'ballot'] },
        tools: ['dao-wallet'],
      },
      {
        id: 'green-eyes',
        text: "The town votes: everyone will watch the Bake-off tonight. Sam's oven is warm. The cake smells golden. And at the window, two green eyes are watching\u2026",
        scene: { bg: 'night', cast: ['sam:cheer:happy'], props: ['cake', 'paws'] },
        tools: [],
      },
    ],
  },
  {
    id: 'night',
    title: 'The Bake-off',
    emoji: '⭐',
    pages: [
      {
        id: 'bake-off',
        text: "The Bake-off! A baker in a mask brings a golden cake. It is Grandma's recipe, says the baker. Sam looks up the baker's wallet. Three tricks, one address. The Copycat!",
        scene: { bg: 'night', cast: ['sam:point:wow', 'jo:cheer:wow'], props: ['cake', 'magnifier', 'paws'], say: 'Gotcha!' },
        tools: [],
        quiz: {
          q: "How did Sam know the masked baker was the Copycat?",
          options: ["The same wallet address did all three tricks", "The mask was green"],
          answer: 0,
          why: "Koinos keeps every action forever. One address did every trick.",
        },
      },
      {
        id: 'mask-off',
        text: "Off comes the mask. It is a little cat who only wanted to bake! Sam smiles: Copying is not baking. Come, I will teach you. They bake together.",
        scene: { bg: 'night', cast: ['sam:happy:happy'], props: ['copycat', 'cake'], say: 'Welcome!' },
        tools: [],
      },
      {
        id: 'recap',
        text: "What a day! You made a wallet, got coins, stayed safe, traded and launched your own coin. And you solved a mystery!",
        scene: { bg: 'night', cast: ['sam:cheer:happy', 'jo:wave'], props: ['buns'] },
        tools: [],
        quiz: {
          q: 'What should you do before you sign anything?',
          options: ['Read what it will do', 'Sign fast', 'Share your secret key'],
          answer: 0,
          why: 'Read first, then sign. And your secret key stays yours.',
        },
      },
      {
        id: 'rules',
        text: "Sam's three rules: Never share your secret key. Read before you sign. Check coins and addresses before you send.",
        scene: { bg: 'night', cast: ['sam:point'], props: ['shield'] },
        tools: [],
      },
      {
        id: 'tomorrow',
        text: "Oh! Three golden crumbs of Grandma's recipe blew away, onto the Koinos Tools pages. Find them for secret BUN. And tomorrow? A new mystery is waiting\u2026",
        scene: { bg: 'night', cast: ['sam:wave:happy'], props: ['recipe', 'paws'] },
        tools: [],
      },
    ],
  },
  {
    id: 'evening',
    title: 'Who keeps it running?',
    emoji: '🌙',
    extra: true, // for the curious: opens when the story is done; no steps
    pages: [
      {
        id: 'nodes',
        text: 'Many computers keep the notebook going. They are called nodes. The health board shows if they are well.',
        scene: { bg: 'night', cast: ['sam:point'], props: ['server', 'heart'] },
        tools: ['health-board'],
        also: [{ href: 'https://knodegames.com/node.html', label: '🖥️ Knode Games node check' }],
      },
      {
        id: 'node-list',
        text: 'If one node sleeps, apps switch to another one that is awake. A ranked list tells them which.',
        scene: { bg: 'night', cast: ['sam:think'], props: ['server', 'server2'] },
        tools: ['health-board'],
      },
      {
        id: 'burn',
        text: 'Some people burn KOIN to get VHP and help make blocks. They get new KOIN for it. The calculator shows how much.',
        scene: { bg: 'night', cast: ['ana:cheer'], props: ['fire', 'coins'] },
        tools: ['burn-rewards'],
      },
      {
        id: 'upgrades',
        text: 'Sometimes an app on Koinos changes. The upgrade watcher shows what changed, and who is allowed to change it.',
        scene: { bg: 'night', cast: ['sam:think:wow'], props: ['bell', 'scroll'] },
        tools: ['upgrade-transparency'],
      },
      {
        id: 'governance',
        text: 'The whole Koinos town votes too, on changes to Koinos itself. Sam reads the open ideas in plain words.',
        scene: { bg: 'town', cast: ['sam:think'], props: ['ballot', 'scroll'] },
        tools: ['governance-tracker'],
      },
      {
        id: 'koincity',
        text: 'Sam staked coins on KoinCity long ago. Any rewards left? Sam pastes the address and finds a forgotten gift.',
        scene: { bg: 'town', cast: ['sam:think:wow'], props: ['gift', 'magnifier'], say: 'Rewards!' },
        tools: ['koincity-stakes'],
        quiz: {
          q: 'A pool pays rewards in a copy of KOIN. What is it worth?',
          options: ['Likely nothing', 'The same as KOIN'],
          answer: 0,
          why: 'A copy only looks like KOIN. The viewer marks it in red.',
        },
      },
      {
        id: 'new-on-koinos',
        text: 'Every morning Sam checks what is new on Koinos. A new coin called ETH? Sam sees the warning: that name is borrowed. Not today!',
        scene: { bg: 'home', cast: ['sam:think:wow'], props: ['bell', 'magnifier'], say: 'Borrowed name!' },
        tools: ['new-on-koinos'],
      },
      {
        id: 'this-week',
        text: 'On Sunday Sam reads the week on Koinos. How busy was the chain? Which Koinos Fund ideas get paid next? Sam backs a favourite.',
        scene: { bg: 'home', cast: ['sam:think:happy'], props: ['blocks'], say: 'Busy week!' },
        tools: ['this-week'],
      },
      {
        id: 'trivia-daily',
        text: 'Five quick questions a day. Sam learns why Mana comes back and how to spot a fake coin.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['trivia-daily'],
      },
      {
        id: 'koin-clicker',
        text: 'Sam taps the coin. Each tap uses Mana. Tap too fast and the bar runs dry, so Sam taps steadily.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['koin-clicker'],
      },
      {
        id: 'streak-garden',
        text: 'Sam waters a little plant every day. Miss one day and the rain helps. Seven days in a row, and it has leaves!',
        scene: { bg: 'home', cast: ['sam:cheer'], props: ['clock'], say: 'Grow!' },
        tools: ['streak-garden'],
      },
      {
        id: 'egg-hunt',
        text: 'Sam spots a tiny egg on a page and taps it. Real coins pop out! Each wallet finds each egg once.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['egg-hunt'],
      },
      {
        id: 'boss-raid',
        text: 'Everyone in town hits the big dragon once a day. The block picks how hard Sam hits. Kim gives the last hit and wins the day!',
        scene: { bg: 'home', cast: ['sam:point', 'kim:cheer:wow'], props: ['shield'], say: 'Hit!' },
        tools: ['boss-raid'],
      },
      {
        id: 'word-of-the-block',
        text: 'A new word every day, and a block picks it, so nobody can cheat. Sam guesses BREAD. Five green boxes!',
        scene: { bg: 'home', cast: ['sam:cheer:happy'], props: ['book'], say: 'Got it!' },
        tools: ['word-of-the-block'],
      },
      {
        id: 'scavenger-hunt',
        text: 'Ten clues a week send Sam and Jo to real blocks and tokens on the chain. They find all ten and get a shiny badge.',
        scene: { bg: 'home', cast: ['sam:think', 'jo:happy:smile'], props: ['magnifier'], say: 'Found it!' },
        tools: ['scavenger-hunt'],
      },
      {
        id: 'weekly-challenge',
        text: 'This week the whole town has one goal: lots of new @names. Sam makes one, and the big bar fills up a little more.',
        scene: { bg: 'home', cast: ['sam:cheer:happy', 'mia:wave'], props: ['blocks'], say: 'Go team!' },
        tools: ['weekly-challenge'],
      },
      {
        id: 'vortex-exploit',
        text: 'A bridge keeps real coins safe while copies visit another town. A trickster fooled it into printing fake copies. Sam watches the replay and learns which locks would have stopped it.',
        scene: { bg: 'home', cast: ['sam:think'], props: ['magnifier'], say: 'Locks matter!' },
        tools: ['vortex-exploit'],
      },
      {
        id: 'token-profile',
        text: 'Sam sees a token link in a chat. He opens its profile. The token itself signed its real links, so he knows which one is true.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['token-profile'],
      },
      {
        id: 'big-holder-moves',
        text: 'A whale is a wallet with lots of coins. Sam sees one move a big pile into a pool. That is a sell, so he waits.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['big-holder-moves'],
      },
      {
        id: 'bug-bounty',
        text: 'Sam finds a bug in a game. He tells the makers in secret, not in the chat. They fix it and pay his reward.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['bug-bounty'],
      },
      {
        id: 'dot-domino',
        text: 'Sam taps one dot. Pop! It pops the next, and the next. "Beat my score!" says Sam, and sends the same dots to a friend.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['dot-domino'],
      },
      {
        id: 'gem-minute',
        text: 'Sam drops a gem on its twin. Clink! They join into a bigger one. One minute to go! Then a friend tries with the very same gems.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['gem-minute'],
      },
      {
        id: 'think-alike',
        text: 'Pizza or sushi? Dog or cat? Sam picks fast. A friend picks too. How many did they pick the same? "We think alike!"',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['think-alike'],
      },
      {
        id: 'copy-my-shot',
        text: 'Sam throws. Off the wall, off the roof, and into the hoop! "Copy my shot!" he says. His friend gets five tries.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['copy-my-shot'],
      },
      {
        id: 'add-a-beat',
        text: 'Sam taps a drum. Boom, boom, clap! Then Sam sends the song to a friend, who adds a tune on top. Now it is their song.',
        scene: { bg: 'home', cast: ['sam:think'], props: [] },
        tools: ['add-a-beat'],
      },
    ],
  },
  {
    id: 'pools-up-close',
    title: 'Pools up close',
    emoji: '🔬',
    extra: true, // for the curious: opens when the story is done; no steps
    pages: [
      {
        id: 'fair-price',
        text: 'Is the price fair right now? One big trade can push it up for a moment. The fair price looks at the last few minutes instead.',
        scene: { bg: 'market', cast: ['sam:think'], props: ['chart'] },
        tools: ['twap-price'],
        quiz: {
          q: 'One big trade makes the price jump. What does the fair price do?',
          options: ['Jumps too', 'Stays calm'],
          answer: 1,
          why: 'It is an average over time, so one trade cannot fake it.',
        },
      },
      {
        id: 'pool-depth',
        text: 'Before a big swap, Sam checks the pools. Deep pools give fair prices. A red warning means a pool just lost most of its KOIN.',
        scene: { bg: 'market', cast: ['sam:think'], props: ['chart', 'magnifier'], say: 'Deep enough?' },
        tools: ['pool-depth'],
      },
      {
        id: 'swap-link',
        text: 'Mia wants to swap too. Sam makes a swap link and sends it. Mia taps it, and A Few Pools opens, ready to go.',
        scene: { bg: 'market', cast: ['sam:phone:happy', 'mia:wave'], props: ['tag'], say: 'Tap this!' },
        tools: ['swap-links'],
      },
      {
        id: 'cross-chain',
        text: 'Cousin Kim uses another blockchain. Can they trade? Yes! Both lock coins with one secret. Both get paid, or both get coins back.',
        scene: { bg: 'market', cast: ['sam:wave', 'kim:wave'], props: ['twocoins'], say: 'No bridge!' },
        tools: ['cross-chain-swap'],
      },
    ],
  },
  {
    id: 'builder',
    title: 'Jo builds an app',
    emoji: '🛠️',
    extra: true, // for the curious: opens when the story is done; no steps
    pages: [
      {
        id: 'test-chain',
        text: "Sam's friend Jo builds apps. Jo starts a pretend Koinos on the laptop, with free test coins. Mistakes cost nothing there.",
        scene: { bg: 'lab', cast: ['jo:wave'], props: ['laptop'] },
        tools: ['local-chain'],
      },
      {
        id: 'koilib-fixes',
        text: "Jo's app froze when a node was slow. Small fixes stop the freeze, and explain errors in plain words.",
        scene: { bg: 'lab', cast: ['jo:think'], props: ['wrench'] },
        tools: ['koilib-fixes'],
      },
      {
        id: 'abi',
        text: 'What buttons does a contract have? The ABI list shows the name of each button and what it needs.',
        scene: { bg: 'lab', cast: ['jo:point'], props: ['book'] },
        tools: ['abi-registry'],
      },
      {
        id: 'source',
        text: 'Jo shares the recipe, the source code. Anyone can bake it again and get the very same fingerprint. That proves it is honest.',
        scene: { bg: 'lab', cast: ['jo:happy'], props: ['scroll', 'check'] },
        tools: ['source-verification'],
      },
      {
        id: 'diff',
        text: 'Jo makes version 2. What changed? Contract diff shows it, like a spot-the-difference game.',
        scene: { bg: 'lab', cast: ['jo:think:wow'], props: ['magnifier'] },
        tools: ['contract-diff'],
        quiz: {
          q: 'A new version can suddenly move your coins. Where do you see that?',
          options: ['In the contract diff', 'Nowhere'],
          answer: 0,
          why: 'It lists rights a contract gained, plus every function added, removed or changed.',
        },
      },
      {
        id: 'fast',
        text: "Jo's app sends many things in a row. It does not need to wait each time: up to 10 can wait in line at once.",
        scene: { bg: 'lab', cast: ['jo:cheer'], props: ['blocks'] },
        tools: ['fast-tx-research'],
      },
      {
        id: 'one-line',
        text: 'Jo adds one line to the app. Now every user sees plain words and Continue or Cancel before signing.',
        scene: { bg: 'lab', cast: ['jo:point', 'sam:happy'], props: ['laptop', 'shield'] },
        tools: ['sign-preview'],
      },
      {
        id: 'predeploy-check',
        text: 'Before Jo uploads a contract, a checklist looks for old traps: the wrong KOIN, a missing owner check. Jo fixes them first.',
        scene: { bg: 'lab', cast: ['jo:think'], props: ['laptop', 'check'], say: 'All clear?' },
        tools: ['predeploy-check'],
      },
      {
        id: 'event-decoder',
        text: 'Jo wants to see what the app did. Every contract leaves notes called events. The decoder reads them in plain words.',
        scene: { bg: 'lab', cast: ['jo:point'], props: ['laptop'] },
        tools: ['event-decoder'],
      },
      {
        id: 'contract-playground',
        text: 'Jo wants to ask a contract a question, like how many coins a wallet holds. The playground asks it, no code needed.',
        scene: { bg: 'lab', cast: ['jo:point'], props: ['laptop'] },
        tools: ['contract-playground'],
      },
      {
        id: 'mana-sponsor',
        text: 'Jo\'s game helper has no KOIN. A Mana Station pays its Mana, up to a daily limit, so it can still send rewards.',
        scene: { bg: 'lab', cast: ['jo:point'], props: ['laptop'] },
        tools: ['mana-sponsor'],
      },
    ],
  },
];
