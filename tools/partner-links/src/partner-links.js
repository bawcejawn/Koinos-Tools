// Partner links (roadmap item 154): a short list of outside services that really help, each clearly marked with how
// it is tied to Koinos Tools. Runs in Node.js 22+ and the browser. No network.
//
// Carl's rule (2026-12-09): free tools, hands-off money, no ad networks. A partner link may pay Koinos Tools when
// someone signs up through it; it never changes a grade, warning or verified mark anywhere on the site, and a
// service is listed only because it helps, never because it pays.

// How each service is tied to Koinos Tools. Every card shows its label; nothing is listed without one.
export const TIES = Object.freeze({
  own: { label: 'Made by the maker of Koinos Tools', tone: 'info' },
  partner: { label: 'Partner link: may pay Koinos Tools if you sign up', tone: 'warn' },
  recommended: { label: 'Recommended, pays us nothing', tone: 'good' },
});

// Partner codes Carl gets when he joins a service's partner program. While a code is null the plain address is used
// and the service shows as "Recommended, pays us nothing". Codes are public parts of links, never secrets.
export const PARTNER_CODES = Object.freeze({
  koinly: null, // https://koinly.io/affiliate/ : Carl signs up, then puts the code here
});

export const SERVICES = Object.freeze([
  {
    id: 'a-few-pools', icon: '💧', name: 'A Few Pools', tie: 'own', url: 'https://afewpools.com/?ref=tools',
    what: 'Swap Koinos tokens across pools in one place, add liquidity, escrow deals and cross-chain swaps.',
    goal: 'Swap, or put tokens in a pool',
    when: 'You want to swap or put tokens in a pool.',
  },
  {
    id: 'knode-games', icon: '🎮', name: 'Knode Games', tie: 'own', url: 'https://knodegames.com/',
    what: 'Games on Koinos, plus node, Mana and @name tools.',
    goal: 'Play a game, or check a node',
    when: 'You want to play, or check a node.',
  },
  {
    id: 'koindx', icon: '🔁', name: 'KoinDX', tie: 'recommended', url: 'https://koindx.com/',
    what: 'A Koinos exchange where anyone can make a pool for any token.',
    goal: 'Make the first pool for a token you launched',
    when: 'You launched a token and want its first pool.',
  },
  {
    id: 'koinflow', icon: '📈', name: 'KoinFlow', tie: 'recommended', url: 'https://koinflow.netlify.app/trade/UP-KOIN',
    what: 'Price charts for Koinos pairs.',
    goal: 'See how a price moved over time',
    when: 'You want to see how a price moved over time.',
  },
  {
    id: 'koinly', icon: '🧾', name: 'Koinly', tie: 'partner', url: 'https://koinly.io/', partnerParam: 'via',
    what: 'Crypto tax reports for exchanges and many other chains.',
    goal: 'Do your taxes for coins on other chains or exchanges',
    when: 'You hold coins on other chains or exchanges and need a tax report.',
  },
]);

const HTTPS = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/;

/** The link and the label a card shows. A partner with no code yet is shown as a plain recommendation. */
export function cardOf(service, codes = PARTNER_CODES) {
  if (!HTTPS.test(service.url)) throw new Error(`${service.id}: links must be plain https`);
  let tie = service.tie;
  let url = service.url;
  if (tie === 'partner') {
    const code = codes[service.id];
    if (code == null) tie = 'recommended';
    else {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) throw new Error(`${service.id}: odd partner code`);
      const u = new URL(url);
      u.searchParams.set(service.partnerParam ?? 'ref', code);
      url = u.href;
    }
  }
  if (!TIES[tie]) throw new Error(`${service.id}: no tie label`);
  return { ...service, tie, url, label: TIES[tie].label, tone: TIES[tie].tone };
}

export const cards = (codes = PARTNER_CODES) => SERVICES.map((s) => cardOf(s, codes));
