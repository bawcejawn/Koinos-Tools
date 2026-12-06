// "Sam's Big Koinos Day": the story, one chapter at a time.
//
// HOW TO ADD A CHAPTER (or a page):
//  1. Add an object to CHAPTERS below (chapters show in this order).
//  2. Each page has:
//     - id:    short and unique in the whole book (used in the link, like book/#bun-coin).
//     - text:  the story, in easy words. At most 32 words (tests/book.test.js checks).
//     - scene: the picture. bg is one of BACKGROUNDS in art.js; cast is 'who:pose' or 'who:pose:mood'
//              (CAST, POSES, MOODS in art.js); props are PROPS in art.js; say is a short speech bubble.
//     - tools: ids from site/tools.json this page is about. Each gets a "Try it" button to the real
//              page when the tool is live. Every live tool must be in at least one page (test).
//     - quiz (optional): { q, options: [2 to 4 short answers], answer: index of the right one, why }
//     - toy (optional): one of TOYS in toys.js, a small pretend version to play with.
//  3. Tools still being built are added by themselves to the "Coming soon" page at the end (from
//     site/tools.json), so nothing needs to change here until they go live.
//  4. Run npm test.
//
// Words: short sentences, everyday words, no jargon without a plain meaning next to it.

export const TITLE = "Sam's Big Koinos Day";
export const SUBTITLE = 'A picture book about using a blockchain in everyday life, with every Koinos Tools page in it.';

export const CHAPTERS = [
  {
    id: 'morning',
    title: 'Good morning, Sam!',
    emoji: '🌅',
    pages: [
      {
        id: 'meet-sam',
        text: 'This is Sam. Sam runs a little bakery. Today Sam will use Koinos for everything. Come along!',
        scene: { bg: 'home', cast: ['sam:wave'], props: ['buns'] },
        tools: [],
      },
      {
        id: 'what-is-koinos',
        text: 'What is Koinos? It is like a big notebook that everyone shares. Everyone can read it. Nobody can rub anything out.',
        scene: { bg: 'chain', cast: ['sam:point:wow'], props: ['blocks'] },
        tools: [],
        toy: 'notebook',
      },
      {
        id: 'secret-words',
        text: 'Sam keeps coins in a wallet app called Kondor. Only Sam knows its secret words. Sam never shows them to anyone. Not even to us!',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['lock'], say: 'Shh!' },
        tools: [],
        quiz: {
          q: 'A website asks for your secret words. What do you do?',
          options: ['Type them in', 'Say no and leave', 'Send them to a friend'],
          answer: 1,
          why: 'Your secret words open your wallet. Real apps never ask for them. These tools never will.',
        },
      },
      {
        id: 'portfolio',
        text: 'Sam looks at the wallet. What do I have? What is it worth? The portfolio shows it all, and skips fake coins.',
        scene: { bg: 'home', cast: ['sam:phone:happy'], props: ['coins', 'chart'] },
        tools: ['portfolio'],
      },
      {
        id: 'history',
        text: 'What happened while Sam slept? The history reads like a diary: "You got 20 KOIN from Mia."',
        scene: { bg: 'home', cast: ['sam:think'], props: ['scroll'], say: '+20 KOIN!' },
        tools: ['wallet-history'],
      },
      {
        id: 'mana',
        text: 'Doing things on Koinos uses Mana. Mana is like energy. When it runs low, just wait. It fills up again, for free!',
        scene: { bg: 'home', cast: ['sam:cheer'], props: ['bolt'] },
        tools: ['mana-calculator'],
        toy: 'mana',
      },
      {
        id: 'names',
        text: 'Wallet addresses are long and hard to read. So Sam makes a short, free name: @sambakes.',
        scene: { bg: 'home', cast: ['sam:wave'], props: ['tag'], say: '@sambakes' },
        tools: ['names'],
        quiz: {
          q: 'Which one is easier to tell a friend?',
          options: ['@sambakes', '1Lq8mZt3oP2wq9DxvR7yh5Kc'],
          answer: 0,
          why: 'A name is easy to say. The tool also warns you when a name looks like another one.',
        },
      },
      {
        id: 'address-book',
        text: 'Sam saves friends in an address book. Before sending, Sam checks: is this really Mia? Or a copy?',
        scene: { bg: 'home', cast: ['sam:think'], props: ['book', 'magnifier'] },
        tools: ['address-book'],
      },
    ],
  },
  {
    id: 'safe',
    title: 'Staying safe',
    emoji: '🛡️',
    pages: [
      {
        id: 'scan',
        text: 'First, a safety check. Like a doctor, the scanner looks for risky things in the wallet.',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['shield', 'magnifier'] },
        tools: ['wallet-scanner'],
      },
      {
        id: 'allowances',
        text: 'Long ago, Sam let a game spend some coins. Sam does not play it anymore. Tap! Permission cancelled.',
        scene: { bg: 'home', cast: ['sam:point'], props: ['lock'] },
        tools: ['allowances'],
        toy: 'allowance',
      },
      {
        id: 'look-alikes',
        text: 'A coin called K0IN shows up. Look closely! That is a zero, not an O. It is a copy. The token list warns Sam.',
        scene: { bg: 'market', cast: ['sam:think:wow'], props: ['magnifier', 'coins'] },
        tools: ['token-list'],
        toy: 'lookalike',
      },
      {
        id: 'explain',
        text: 'An app asks Sam to sign. But what will it do? The explainer says it in plain words: "Send 5 KOIN to @mia."',
        scene: { bg: 'home', cast: ['sam:phone'], props: ['scroll'], say: 'Send 5 KOIN?' },
        tools: ['tx-explainer'],
      },
      {
        id: 'preview',
        text: 'Good apps show those plain words before Sam signs, with two buttons: Continue or Cancel.',
        scene: { bg: 'home', cast: ['sam:phone:happy'], props: ['shield'] },
        tools: ['sign-preview'],
        quiz: {
          q: 'You do not understand what you are about to sign. What do you do?',
          options: ['Press Cancel', 'Sign it anyway'],
          answer: 0,
          why: 'If it is not clear, do not sign. You can always ask and try again later.',
        },
      },
    ],
  },
  {
    id: 'market',
    title: 'At the market',
    emoji: '🛒',
    pages: [
      {
        id: 'swap',
        text: 'Sam needs money for flour, so Sam swaps some KOIN. Which shop pays the most? Swap quotes compare them all.',
        scene: { bg: 'market', cast: ['sam:point'], props: ['scale'] },
        tools: ['swap-quote'],
      },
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
        id: 'escrow',
        text: 'Lee wants to trade with Sam, but they never met. The escrow box holds both sides. The swap happens only when both are in.',
        scene: { bg: 'market', cast: ['sam:point', 'lee:wave'], props: ['chest'] },
        tools: ['escrow'],
        toy: 'escrow',
      },
      {
        id: 'open-deals',
        text: 'Sam can also look at a list of open deals. They are like price tags at a market. Pick one and take it!',
        scene: { bg: 'market', cast: ['sam:think:happy'], props: ['tag', 'coins'] },
        tools: ['escrow'],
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
    id: 'bun-coin',
    title: 'Sam makes Bun Coin',
    emoji: '🚀',
    pages: [
      {
        id: 'launch',
        text: 'Sam has an idea: Bun Coin! Every customer gets one with each bun. Sam makes it from a checked recipe, called a template.',
        scene: { bg: 'bakery', cast: ['sam:cheer:happy'], props: ['rocket', 'buns'] },
        tools: ['token-launch'],
      },
      {
        id: 'launch-rules',
        text: 'Sam can add a small tax on buys and sells: 10% at most. It can only go down, never up. Then Sam can lock the code forever.',
        scene: { bg: 'bakery', cast: ['sam:point'], props: ['lock', 'coins'] },
        tools: ['token-launch'],
        quiz: {
          q: 'What is the biggest tax a Bun Coin can have?',
          options: ['10%', '50%', '100%'],
          answer: 0,
          why: 'The template stops at 10%, and the owner can only lower it.',
        },
      },
      {
        id: 'fair-sale',
        text: 'Time to sell Bun Coin! The price starts low and goes up as more are sold. The same public rule for everyone.',
        scene: { bg: 'bakery', cast: ['sam:point', 'mia:cheer'], props: ['chart'] },
        tools: ['fair-sale'],
        toy: 'fairsale',
      },
      {
        id: 'lock',
        text: "Sam locks the team's coins in a time box. They come out bit by bit over a year, so nobody can sell them all at once.",
        scene: { bg: 'bakery', cast: ['sam:think'], props: ['lock', 'clock'] },
        tools: ['token-lock'],
      },
      {
        id: 'stake',
        text: 'Holders can put Bun Coin in a staking pool and earn rewards. Sam also locks the trading pool, so it cannot vanish overnight.',
        scene: { bg: 'bakery', cast: ['sam:happy', 'ana:cheer'], props: ['coins', 'lock'] },
        tools: ['token-lock'],
      },
      {
        id: 'airdrop',
        text: 'A thank-you gift! Sam sends Bun Coin to 100 customers at once. The coin must pass the safety checks first.',
        scene: { bg: 'bakery', cast: ['sam:cheer'], props: ['gift', 'gift2'] },
        tools: ['airdrop'],
      },
      {
        id: 'claims',
        text: 'Some gifts wait to be picked up. Mia types in an address, sees the gift, and taps Claim. Gifts that wait too long expire.',
        scene: { bg: 'home', cast: ['mia:phone:happy'], props: ['gift'] },
        tools: ['airdrop-claims'],
      },
      {
        id: 'holders',
        text: 'Who has Bun Coin now? The holder list shows how many there are, who holds the most, and how spread out it is.',
        scene: { bg: 'bakery', cast: ['sam:think'], props: ['chart', 'people'] },
        tools: ['token-holders'],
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
        id: 'vote',
        text: 'New flavor? Bun Coin holders vote! Each locked coin counts once, so nobody can vote twice.',
        scene: { bg: 'town', cast: ['sam:cheer', 'mia:wave'], props: ['ballot'] },
        tools: ['dao-voting'],
        quiz: {
          q: 'Why are coins locked while you vote?',
          options: ['So nobody can vote twice', 'To make voting slow'],
          answer: 0,
          why: 'If coins could move, one person could pass them around and vote again.',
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
        id: 'governance',
        text: 'The whole Koinos town votes too, on changes to Koinos itself. Sam reads the open ideas in plain words.',
        scene: { bg: 'town', cast: ['sam:think'], props: ['ballot', 'scroll'] },
        tools: ['governance-tracker'],
      },
    ],
  },
  {
    id: 'evening',
    title: 'Who keeps it running?',
    emoji: '🌙',
    pages: [
      {
        id: 'nodes',
        text: 'Many computers keep the notebook going. They are called nodes. The health board shows if they are well.',
        scene: { bg: 'night', cast: ['sam:point'], props: ['server', 'heart'] },
        tools: ['health-board'],
      },
      {
        id: 'node-list',
        text: 'If one node sleeps, apps switch to another one that is awake. A ranked list tells them which.',
        scene: { bg: 'night', cast: ['sam:think'], props: ['server', 'server2'] },
        tools: ['health-board'],
      },
      {
        id: 'burn',
        text: 'Some people burn KOIN to get VHP and help make blocks. They earn new KOIN for it. The calculator shows how much.',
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
        id: 'alerts',
        text: 'Sam wants a ding when coins arrive. An alert recipe sends Sam an email. Set it up once, free.',
        scene: { bg: 'night', cast: ['sam:phone:happy'], props: ['mail'], say: 'Ding!' },
        tools: ['event-recipes'],
      },
    ],
  },
  {
    id: 'builder',
    title: 'Jo builds an app',
    emoji: '🛠️',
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
    ],
  },
  {
    id: 'night',
    title: 'Good night',
    emoji: '⭐',
    pages: [
      {
        id: 'recap',
        text: 'What a day! Sam got paid, checked, traded, made a coin, voted and stayed safe. All on Koinos.',
        scene: { bg: 'night', cast: ['sam:cheer:happy', 'jo:wave'], props: ['buns'] },
        tools: [],
        quiz: {
          q: 'What should you do before you sign anything?',
          options: ['Read what it will do', 'Sign fast', 'Share your secret words'],
          answer: 0,
          why: 'Read first, then sign. And your secret words stay yours.',
        },
      },
      {
        id: 'rules',
        text: "Sam's three rules: Never share your secret words. Read before you sign. Check coins and addresses before you send.",
        scene: { bg: 'night', cast: ['sam:point'], props: ['shield'] },
        tools: [],
      },
    ],
  },
];
