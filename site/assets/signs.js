// The site's own small drawings, one per tool and one per category, in place of emoji (Carl, 2026-12-26). Each is drawn on
// a 24 by 24 grid: [lines, yellow part]. Lines take the colour of the words around them. Drawn for this site; no icon
// library. sign(id) makes the SVG element. tests/signs.test.js checks every live tool has one of its own.

const box = 'M4 4h16v16H4z';
const page = 'M6 3h12v18H6z';
const coin = 'M12 3a9 9 0 110 18 9 9 0 010-18z';
const shield = 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z';
const lens = 'M10.5 4a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM15.5 15.5L21 21';
const purse = 'M3 7h17v13H3zM3 7l12-4v4';

export const SIGNS = Object.freeze({
  // my wallet
  see: [purse, 'M15 11h6v5h-6z'],
  portfolio: ['M3 8h18v12H3zM8 8V4h8v4M3 13h18', 'M10 11h4v4h-4z'],
  'wallet-history': ['M12 3a9 9 0 11-8 5M4 3v5h5M12 8v4l3 2', 'M11 11h2v2h-2z'],
  'liquidity-positions': ['M12 3c4 5 6 8 6 11a6 6 0 01-12 0c0-3 2-6 6-11z', 'M7 14h10a5 5 0 01-10 0z'],
  'koincity-stakes': ['M4 21V9h7v12M11 21V4h9v17M2 21h20M14 8h3M14 12h3M14 16h3', 'M6 12h3v3H6z'],
  'wallet-profile': ['M3 5h18v14H3zM14 10h4M14 14h4M5.5 16c.5-3 6-3 6.5 0', 'M8.75 8a2 2 0 110 4 2 2 0 010-4z'],
  'tax-report': [`${page}M9 7h6M9 17h6`, 'M9 10h2v5H9zM13 12h2v3h-2z'],
  'proof-of-when': ['M12 6a7.5 7.5 0 110 15 7.5 7.5 0 010-15zM10 3h4M12 3v3M12 13.5V10', 'M12 13.5l4.5 2A5 5 0 0112 18.5z'],
  // pay and get paid
  pay: ['M3 6h18v12H3zM3 7l9 7 9-7', 'M10 3h4v3h-4z'],
  'pay-links': ['M3 9h18v11H3zM3 10l9 6 9-6', 'M12 2a3 3 0 110 6 3 3 0 010-6z'],
  'gift-links': ['M4 11h16v10H4zM3 7h18v4H3zM12 7C8 7 6 3 9 3s3 4 3 4 0-4 3-4 1 4-3 4', 'M10.5 7h3v14h-3z'],
  'split-bill': [`${page}M9 7h6M9 16h2M13 16h2`, 'M8 10h3.5v3H8zM12.5 10H16v3h-3.5z'],
  'tip-jar': ['M7 4h10v3l2 3v11H5V10l2-3zM7 7h10', 'M6 14h12v6H6z'],
  'invoice-tracker': [`${page}M9 7h6M9 11h6`, 'M9 14l2 2 4-4 1.5 1.5L11 19l-3.5-3.5z'],
  names: ['M12 8a4 4 0 110 8 4 4 0 010-8zM16 8v5.5c0 3 5 2.5 5-1.5a9 9 0 10-4 7.5', 'M12 10a2 2 0 110 4 2 2 0 010-4z'],
  'koinos-card': ['M2 5h20v14H2zM5 15h6M5 12h4', 'M14 9h5v5h-5z'],
  // mana
  mana: ['M13 2L5 14h6l-1 8 8-12h-6z', 'M11.5 8L8 13h4l-.5 3 3-5h-3.5z'],
  'mana-sponsor': ['M4 3h10v18H4zM2 21h14M14 12h2v5a2 2 0 004 0V8l-3-3', 'M6 6h6v5H6z'],
  'mana-calculator': ['M2 8h17v9H2zM19 11h3v3h-3', 'M4 10h8v5H4z'],
  'why-wont-it-send': ['M21 3L3 10l7 3 3 7z', 'M17 15h5v6h-5z'],
  // stay safe
  safe: [shield, 'M8 11l1.5-1.5 2 2 4-4L17 9l-5.5 5.5z'],
  'wallet-scanner': [`M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 9h10v7H7z`, 'M3 12h18v1.5H3z'],
  allowances: ['M5 11h14v10H5zM8 11V7a4 4 0 017.5-2', 'M10.5 14h3v4h-3z'],
  'address-book': ['M5 3h14v18H5zM3 7h3M3 12h3M3 17h3M9 17c.5-4 6-4 6.5 0', 'M12.2 7a2.3 2.3 0 110 4.6 2.3 2.3 0 010-4.6z'],
  'tx-explainer': ['M3 4h18v12h-9l-5 5v-5H3z', 'M7 8h10v1.8H7zM7 11.5h6v1.8H7z'],
  'wallet-proof': ['M3 21c4 0 3-4 6-4s2 4 5 4h7M8 13L18 3l3 3-10 10-4 1z', 'M16 5l3 3 2-2-3-3z'],
  'token-list': [`${page}M12 8h4M12 12h4M12 16h4`, 'M8 7h2v2H8zM8 11h2v2H8zM8 15h2v2H8z'],
  'official-links': ['M10 14a4 4 0 005.5.5l3-3A4 4 0 0013 6l-1 1M14 10a4 4 0 00-5.5-.5l-3 3A4 4 0 0011 18l1-1', 'M17 15l1.3 2.5 2.7.4-2 1.9.5 2.7-2.5-1.3-2.5 1.3.5-2.7-2-1.9 2.7-.4z'],
  'contract-safety': [`${page}M9 7h6`, 'M12 10l4 1.5V14c0 2.5-2 4-4 4.5-2-.5-4-2-4-4.5v-2.5z'],
  'report-scam': ['M6 21V3M6 4h13l-3 5 3 5H6', 'M11 5.5h2V10h-2zM11 11h2v1.8h-2z'],
  'got-hacked': ['M12 3a9 9 0 110 18 9 9 0 010-18zM5.6 5.6l3.5 3.5M14.9 14.9l3.5 3.5M18.4 5.6l-3.5 3.5M9.1 14.9l-3.5 3.5', 'M12 8a4 4 0 110 8 4 4 0 010-8z'],
  // check a token
  check: [`${page}M9 7h6M9 11h4`, 'M9 16l1.5-1.5 1.5 1.5 3.5-3.5L17 14l-5 5z'],
  'token-report-card': [`${page}M9 17h6`, 'M12 6a4 4 0 110 8 4 4 0 010-8z'],
  'token-grades': ['M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v6', 'M12 7l4 2-4 2-4-2z'],
  'top-tokens': ['M7 3h10v7a5 5 0 01-10 0zM7 5H3c0 4 2 6 4 6M17 5h4c0 4-2 6-4 6M12 15v4M8 21h8', 'M10.5 6h3v5h-3z'],
  'token-holders': ['M8 5a3 3 0 110 6 3 3 0 010-6zM2 20c0-7 12-7 12 0M15 12.5c4-.5 7 2.5 7 7.5', 'M16.5 5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'big-holder-moves': ['M3 12c0-4 4-6 8-6 6 0 7 5 7 8 0 4-15 7-15-2zM18 13c2 0 3-2 3-5M21 8l-3-1M21 8l1.5-2.5M11 3v3', 'M7 10h2.5v2.5H7z'],
  // prices and swaps
  price: ['M3 4v16h18M7 15l4-5 3 3 6-8', 'M18 3h4v4h-4z'],
  'koin-usd-price': [coin, 'M11 6h2v1.5c1.5.2 2.5 1 2.5 2.2H13.5c0-.7-3-.8-3 .3s5.5.7 5.5 3.6c0 1.6-1.3 2.5-3 2.8V18h-2v-1.6c-1.8-.2-3-1.2-3-2.7h2c0 1.2 4 1.2 4-.1 0-1.4-5.5-.7-5.5-3.7 0-1.3 1.1-2.2 2.5-2.4z'],
  'twap-price': ['M12 4v17M7 21h10M4 7h16M4 7l-2.5 6h5zM20 7l-2.5 6h5z', 'M10 3h4v4h-4z'],
  'swap-quote': ['M4 8h15l-4-4M20 16H5l4 4', 'M10 10.5h4v3h-4z'],
  'pool-depth': ['M3 5v14h18V5M3 9c3-2 6 2 9 0s6 2 9 0', 'M4 14c3-1.5 5.5 1.5 8 0s5.5 1.5 8 0v4H4z'],
  'swap-links': ['M3 5h18v14H3zM7 14h8l-2.5 2.5', 'M9 8.5h8v2H9l2 2H9L6.5 9.5 9 7z'],
  'cross-chain-swap': ['M2 17h20M5 17V9M19 17V9M5 9c3 5 11 5 14 0M9 12.3V17M15 12.3V17', 'M3.5 5h3v4h-3zM17.5 5h3v4h-3z'],
  // make a token
  token: [coin, 'M10.8 7.5h2.4v3.3h3.3v2.4h-3.3v3.3h-2.4v-3.3H7.5v-2.4h3.3z'],
  'token-launch': ['M12 2c4 3 5 7 5 11l-2 3H9l-2-3c0-4 1-8 5-11zM7 12l-4 4 5 1M17 12l4 4-5 1M10 19l2 3 2-3', 'M12 7a2 2 0 110 4 2 2 0 010-4z'],
  'token-lock': ['M5 10h14v11H5zM8 10V7a4 4 0 018 0v3', 'M12 13a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'token-profile': ['M4 4h16v12H4zM12 16v5M8 21h8M12 8h5M12 12h5', 'M6 7h4v6H6z'],
  airdrop: ['M3 11a9 8 0 0118 0c-2-2-4-2-6 0-1-2-5-2-6 0-2-2-4-2-6 0zM3 11l7 7M21 11l-7 7', 'M9 17h6v5H9z'],
  'airdrop-claims': ['M4 13v8h16v-8M12 3v10M8 9.5l4 4 4-4', 'M7 16h10v2.5H7z'],
  // run a group
  group: ['M4 11h16v10H4zM8 11V3h8v8M8 15h8', 'M10 6l1.5 1.5L14 5l1 1-3.5 3.5L9 7z'],
  'community-polls': ['M4 20V12M10 20V5M16 20v-9M21 20H2', 'M8 5h4v15H8z'],
  'dao-voting': ['M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18M4 18h16', 'M12 5l2.5 2h-5z'],
  raffle: ['M3 7h18v4a2 2 0 000 4v4H3v-4a2 2 0 000-4zM15 7v12', 'M9 9.5l1 2.2 2.4.3-1.8 1.6.5 2.4L9 14.8 6.9 16l.5-2.4L5.6 12l2.4-.3z'],
  'dao-wallet': ['M3 6h18v14H3zM6 20v2M18 20v2M12 9a4 4 0 110 8 4 4 0 010-8z', 'M11 12h7v2h-7z'],
  multisig: ['M7 4a4 4 0 110 8 4 4 0 010-8zM10 10l9 9M16 16l2-2M19 19l2-2', 'M7 6.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3z'],
  escrow: ['M2 8l5-3 5 2 5-2 5 3v7l-4 1-6 4-6-4-4-1z', 'M9 9l3-1 5 4-2 2-3-2-2 1z'],
  // what is happening
  news: ['M2 12h5l3-8 4 16 3-8h5', 'M17 4h4v4h-4z'],
  'this-week': ['M3 5h18v16H3zM8 3v4M16 3v4M3 10h18', 'M6 13h3v5H6zM10.5 15h3v3h-3zM15 12h3v6h-3z'],
  'new-on-koinos': ['M12 21v-9M7 21h10M12 14C6 14 4 10 4 6c5 0 8 3 8 8z', 'M12 11c0-4 3-7 8-7 0 4-2 7-8 7z'],
  'health-board': ['M12 20C5 15 2 12 2 8.5 2 3 9 2 12 7c3-5 10-4 10 1.5C22 12 19 15 12 20z', 'M5 10.5h4l1.5-3 3 6 1.5-3h4V12h-3l-2.5 4.5-3-6L10 12H5z'],
  'governance-tracker': ['M4 14l7-7 4 4-7 7zM13 5l4 4M3 21h11M14 12l7 7', 'M10 8l4 4-1.5 1.5-4-4z'],
  'upgrade-transparency': ['M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4', 'M12 8l3.5 3.5H13V15h-2v-3.5H8.5z'],
  'burn-rewards': ['M12 2c1 5 6 6 6 12a6 6 0 01-12 0c0-3 2-4 2-7 2 1 3 2 3 4 2-3 1-6 1-9z', 'M12 13c1 2 2.5 2 2.5 4a2.5 2.5 0 01-5 0c0-2 1.5-2 2.5-4z'],
  'sponsor-spots': ['M3 9h5l11-5v16L8 15H3zM6 15l2 6h3l-1.5-5', 'M19 10a2.5 2.5 0 010 4.5z'],
  'vortex-exploit': ['M12 12c1-2 4-1 4 2 0 4-7 5-9 1-3-5 1-11 7-10 5 0 8 5 7 9M4 20c-2-3-2-7 0-10', 'M12 10.5a1.7 1.7 0 110 3.4 1.7 1.7 0 010-3.4z'],
  // play
  games: ['M4 4h16v16H4z', 'M8.5 7a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM15.5 14a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM15.5 7a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM8.5 14a1.5 1.5 0 110 3 1.5 1.5 0 010-3z'],
  'word-of-the-block': ['M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z', 'M13 3h8v8h-8zM3 13h8v8H3z'],
  'trivia-daily': [`${coin}M9 9.5c0-4 6-4 6 0 0 2.5-3 2-3 4.5`, 'M11 16h2v2h-2z'],
  'koin-clicker': ['M9 21l-3-6 2-1 2 2V7a1.5 1.5 0 013 0v5l6 1.5V21M6 8a5 5 0 0110-1', 'M4 2h2v3H4zM10.5 1h2v2h-2zM17 2h2v3h-2z'],
  'dot-domino': ['M12 5a7 7 0 110 14 7 7 0 010-14zM12 1v1M12 22v1M1 12h1M22 12h1M4 4l1 1M19 19l1 1M20 4l-1 1M4 20l1-1', 'M12 9a3 3 0 110 6 3 3 0 010-6z'],
  'gem-minute': ['M7 9h10l4 5-9 8-9-8zM3 14h18M9.5 14l2.5 8 2.5-8', 'M10 2h4l1.5 2L12 7 8.5 4z'],
  'think-alike': ['M4 4h9v9H4zM11 11h9v9h-9z', 'M11 11h2v2h-2z'],
  'copy-my-shot': ['M12 13h9M13.5 13l1 7h4l1-7M3 21l5-15 4 4', 'M8 2a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'add-a-beat': ['M12 3a9 9 0 110 18 9 9 0 010-18zM12 6.5a5.5 5.5 0 015.5 5.5M6.5 12a5.5 5.5 0 005.5 5.5', 'M12 9.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'streak-garden': ['M12 12v9M12 18c-3 0-4-2-4-3M12 18c3 0 4-2 4-3M12 5a3 3 0 013-3 3 3 0 011 5 3 3 0 01-2.5 5h-3A3 3 0 018 7a3 3 0 011-5 3 3 0 013 3z', 'M12 5.5a2 2 0 110 4 2 2 0 010-4z'],
  'spot-the-fake': [`M3 7h13v10H3z${'M14 12a4 4 0 110 8 4 4 0 010-8zM17 19l4 3'}`, 'M6 10h3v3H6z'],
  'scavenger-hunt': ['M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15', 'M11 10l1-1 1.5 1.5L15 9l1 1-1.5 1.5L16 13l-1 1-1.5-1.5L12 14l-1-1 1.5-1.5z'],
  'weekly-challenge': ['M5 22V3M5 4h15v10H5', 'M5 4h5v5H5zM15 4h5v5h-5zM10 9h5v5h-5z'],
  'boss-raid': ['M5 11a7 7 0 0114 0v4l-2 2v4H7v-4l-2-2zM10 21v-3M14 21v-3M3 5l3 3M21 5l-3 3', 'M8 11h3v3H8zM13 11h3v3h-3z'],
  'egg-hunt': ['M12 3c4 0 7 6 7 11a7 7 0 01-14 0c0-5 3-11 7-11z', 'M5.5 12l3 2 3.5-2 3.5 2 3-2 .5 3-3.5 2-3.5-2-3.5 2-3.5-2z'],
  // learn
  learn: ['M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14', 'M15 4.5h3V11l-1.5-1.5L15 11z'],
  'site-tour': [coin, 'M16 8l-2.5 5.5L8 16l2.5-5.5z'],
  glossary: ['M4 4h16v16H4zM9 16l3-9 3 9', 'M10.3 11.8h3.4v1.8h-3.4z'],
  'which-wallet': [purse, 'M10.7 10.5h2.6v2l1.7.5-3 3.5L9 13l1.7-.5z'],
  'get-koin': ['M7 8a5 5 0 110 10A5 5 0 017 8zM13 5h8M17 1v8', 'M7 10.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'installable-app': ['M7 2h10v20H7zM11 19h2', 'M11 6h2v5h2.5L12 15l-3.5-4H11z'],
  'partner-links': ['M9 12a5 5 0 110-8 5 5 0 010 8zM15 20a5 5 0 110-8 5 5 0 010 8z', 'M10.5 10h3v4h-3z'],
  'classroom-pack': ['M12 7c-3-3-9-1-8 6 1 6 5 9 8 7 3 2 7-1 8-7 1-7-5-9-8-6zM12 7c0-2 1-4 3-5', 'M13 4c1-2 4-3 6-2-1 2-3 3-6 2z'],
  // build
  build: ['M8 6l-6 6 6 6M16 6l6 6-6 6', 'M13 4h2.2L11 20H8.8z'],
  'starter-app': ['M3 4h18v16H3zM3 8h18M6 6h.01M8.5 6h.01', 'M10 11l5 3-5 3z'],
  'code-cookbook': ['M6 11C1 10 4 3 9 5c1-3 5-3 6 0 5-2 8 5 3 6v9H6zM6 17h12', 'M9 12h1.5v3H9zM13.5 12H15v3h-1.5z'],
  'connect-button-kit': ['M7 3v5M13 3v5M4 8h12v3a6 6 0 01-12 0zM10 17v2a3 3 0 006 0v-1h5', 'M7 10h6v3H7z'],
  'sign-preview': ['M2 12c5-8 15-8 20 0-5 8-15 8-20 0z', 'M12 9a3 3 0 110 6 3 3 0 010-6z'],
  'koilib-fixes': ['M4 14L14 4a4 4 0 016 6L10 20a4 4 0 01-6-6zM8 10l6 6M10 8l6 6', 'M11 11h2v2h-2z'],
  'local-chain': ['M9 3h6M10 3v7L4 20h16l-6-10V3', 'M7.5 15h9l2 4h-13z'],
  'fast-tx-research': ['M3 6l7 6-7 6zM11 6l7 6-7 6z', 'M19 6h2.5v12H19z'],
  'search-previews': [lens, 'M8 8h5v2H8zM8 11h3v1.8H8z'],
  'game-kit': ['M6 7h12c4 0 5 10 2 11-2 .5-3-3-5-3H9c-2 0-3 3.5-5 3C1 17 2 7 6 7zM8 9.5v4M6 11.5h4', 'M15.5 9.5h2.5v2.5h-2.5z'],
  'mana-budget': ['M6 3h12M6 21h12M7 3c0 6 10 6 10 18M17 3c0 6-10 6-10 18', 'M9 19c0-2 6-2 6 0z'],
  'fair-game-helpers': ['M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10', 'M12 5.5l2.5 1.5-2.5 1.5L9.5 7z'],
  'predeploy-check': [`${box}M12 8h5M12 12h5M12 16h5`, 'M6.5 7.5h3v3h-3zM6.5 13.5h3v3h-3z'],
  'contract-finder': [lens, 'M10.5 8a2.5 2.5 0 110 5 2.5 2.5 0 010-5z'],
  'contract-playground': ['M3 5h18v14H3zM6 9l3 3-3 3', 'M11 14h6v2h-6z'],
  'contract-diff': ['M3 4h7v16H3zM14 4h7v16h-7zM5 9h3', 'M16 11h3v2h-3zM5 14h3v2H5z'],
  'source-verification': ['M12 2l2.5 2.5H18V8l3 4-3 4v3.5h-3.5L12 22l-2.5-2.5H6V16l-3-4 3-4V4.5h3.5z', 'M8 12l1.5-1.5 2 2 4-4L17 10l-5.5 5.5z'],
  'abi-registry': ['M4 4h4v16H4zM8 6h4v14H8zM13 5l4-1 4 15-4 1z', 'M9.2 9h1.6v5H9.2z'],
  'known-contracts': ['M3 11V4h7l11 11-7 7z', 'M7 6.5a1.5 1.5 0 110 3 1.5 1.5 0 010-3z'],
  'event-decoder': ['M8 4C4 4 7 11 3 12c4 1 1 8 5 8M16 4c4 0 1 7 5 8-4 1-1 8-5 8', 'M11 8h2v2h-2zM11 13h2v3h-2z'],
  'chain-memory': ['M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0', 'M4.8 11c3 3 11.4 3 14.4 0v3c-3 3-11.4 3-14.4 0z'],
  'bug-bounty': ['M8 9a4 4 0 018 0v6a4 4 0 01-8 0zM8 12H3M21 12h-5M8 9L4 6M16 9l4-3M8 16l-4 3M16 16l4 3M10 5L8 2M14 5l2-3', 'M11 9h2v8h-2z'],
});

const NS = 'http://www.w3.org/2000/svg';
/** The drawing of a tool or category as an SVG element (a plain square for an id with none). */
export function sign(id, fallback) {
  const [lines, accent] = SIGNS[id] ?? SIGNS[fallback] ?? [box, 'M10 10h4v4h-4z'];
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'sign');
  svg.setAttribute('aria-hidden', 'true');
  for (const [cls, d] of [['sign-fill', accent], ['sign-line', lines]]) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('class', cls);
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
