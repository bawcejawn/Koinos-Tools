// Guided tour: the stops of an optional, few-minute walk through Koinos Tools for a newcomer.
// Fixed text only: no network, nothing saved, nothing signed. Runs in Node.js 22+ and in the browser.
// Every "try it" link points at a LIVE tool (checked by linkOf and by the tests), or at a fixed https site.

export const BOOK_URL = 'https://sams-koinos-book.pages.dev/';
export const AFP_URL = 'https://afewpools.com/';
export const KONDOR_URL = 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl';

/**
 * The stops, in order. Each: id, icon, title, says (what it is), look (what to look for),
 * pic (the words for its picture, site/site-tour/pics/<id>.webp; a stop with no picture has none),
 * tries (links: { tool } = a live tool's page, { page } = a page of this site, { href, label } = another site).
 * action 'connect' marks the stop that offers the site's own Connect wallet.
 */
export const STOPS = Object.freeze([
  {
    id: 'welcome',
    pic: 'The list of every tool',
    icon: '👋',
    title: 'Welcome',
    says: 'Koinos Tools is a free set of pages for the Koinos blockchain: see your coins, send and receive, check that a token or link is safe, and learn as you go.',
    look: 'The tool comes first on every page. "How it works" under its name says what it is, why it matters and how to use it. Nothing here costs money, and no page ever asks for your private key or seed phrase.',
    tries: [{ page: 'contents', label: 'See every tool on one page' }],
  },
  {
    id: 'pick',
    pic: 'The three questions of Which wallet should I use?',
    icon: '👛',
    title: 'Pick a wallet',
    says: 'A wallet holds your key and signs for you. Kondor runs in a computer browser, KOIN Vault on a phone with a fingerprint, and the picture book gives you a practice guest wallet.',
    look: 'Pick by where you are (phone or computer) and how you want to get back in if you lose the device.',
    tries: [{ tool: 'which-wallet', label: 'Answer 3 questions, get a pick' }],
  },
  {
    id: 'make',
    icon: '🔑',
    title: 'Make your wallet',
    says: 'Install the wallet you picked and make a new account. It shows a seed phrase once: write it on paper and keep it offline.',
    look: 'Anyone with your seed phrase owns your coins. Never type it into a website, a chat or a form, not even here.',
    tries: [
      { href: KONDOR_URL, label: 'Get Kondor for Chrome' },
      { href: BOOK_URL, label: 'Or practice first with the picture book' },
    ],
  },
  {
    id: 'connect',
    pic: 'The Portfolio page',
    icon: '🔌',
    title: 'Connect it here',
    action: 'connect',
    says: 'Press "Connect wallet" at the top of any page. Your wallet asks if this site may see your address: only the address, never the key.',
    look: 'Once connected, every page fills in your address by itself. Disconnect is in the same menu, whenever you like.',
    tries: [{ tool: 'portfolio', label: 'See what your wallet holds' }],
  },
  {
    id: 'safe',
    pic: 'The Wallet safety scanner page',
    icon: '🛡️',
    title: 'Stay safe',
    says: 'Scams on every chain look alike: fake tokens with famous names, addresses that look like yours, and old permissions that let a contract move your coins.',
    look: 'Check before you trust. A red box means stop and look again.',
    tries: [
      { tool: 'wallet-scanner', label: 'Scan your wallet' },
      { tool: 'allowances', label: 'See who may spend your coins' },
      { tool: 'address-book', label: 'Check an address before you send' },
    ],
  },
  {
    id: 'pay',
    pic: 'The Pay me links page',
    icon: '💸',
    title: 'Pay and get paid',
    says: 'Send KOIN or a token from your own wallet, or make a link or QR code that anyone can pay in one tap.',
    look: 'Every send shows a "Check before you sign" box: who gets what. Your wallet asks you once more before anything leaves.',
    tries: [
      { tool: 'pay-links', label: 'Make a "Pay me" link' },
      { tool: 'koinos-card', label: 'Make your Koinos card' },
    ],
  },
  {
    id: 'trade',
    pic: 'The Verified token list page',
    icon: '🔁',
    title: 'Tokens and trading',
    says: 'Look up any token before you buy it: who made it, whether it can change, and if a famous name is a copy. Swaps happen on A Few Pools.',
    look: 'The checked token list shows the real KOIN and the real stable coins. A report card grades any token in plain words.',
    tries: [
      { tool: 'token-list', label: 'See the checked tokens' },
      { tool: 'token-report-card', label: 'Grade a token' },
      { href: AFP_URL, label: 'Swap on A Few Pools' },
    ],
  },
  {
    id: 'learn',
    pic: 'The Plain-word glossary page',
    icon: '📚',
    title: 'Learn and play',
    says: 'New words like Mana, allowance or nonce are explained in plain words. The picture book walks you through it all as a story, on a practice chain.',
    look: 'That is the tour. Come back any time: everything is in the menu at the top.',
    tries: [
      { tool: 'glossary', label: 'Look up a word' },
      { href: BOOK_URL, label: 'Read the picture book' },
    ],
  },
]);

const WORDS_PER_MINUTE = 120; // slow reading, plus a look at each page

/** Minutes to read the stops' text, rounded up (at least 1). */
export function readingTime(stops = STOPS) {
  let words = 0;
  for (const s of stops) {
    for (const text of [s.title, s.says, s.look, ...s.tries.map((t) => t.label)]) words += String(text).split(/\s+/).filter(Boolean).length;
  }
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

/** The stop index (0-based) a link asks for: ?stop=3 (1-based) or ?stop=<id>; 0 for anything else. */
export function stopFromLink(value, stops = STOPS) {
  const v = String(value ?? '').trim();
  if (/^\d{1,2}$/.test(v)) {
    const n = Number(v);
    return n >= 1 && n <= stops.length ? n - 1 : 0;
  }
  const at = stops.findIndex((s) => s.id === v);
  return at < 0 ? 0 : at;
}

/**
 * Where a "try it" link goes, from the tour's page. tools = site/tools.json's list, or site-map.js's
 * TOOLS (live tools only, no status field).
 * Throws for a tool that is not live, or for a link to another site that is not https.
 */
export function linkOf(t, tools) {
  if (t.tool) {
    const tool = tools.find((x) => x.id === t.tool);
    if (!tool || (tool.status ?? 'live') !== 'live' || !tool.page) throw new Error(`The tour links to ${t.tool}, which is not live`);
    return { href: `../${tool.page}/`, outside: false };
  }
  if (t.page) {
    if (!/^[a-z0-9-]+$/.test(t.page)) throw new Error(`Bad page name ${t.page}`);
    return { href: `../${t.page}/`, outside: false };
  }
  const url = new URL(t.href);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`The tour links only to https sites: ${t.href}`);
  return { href: url.href, outside: true };
}
