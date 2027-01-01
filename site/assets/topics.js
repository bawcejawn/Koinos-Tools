// The twelve categories (Carl, 2026-12-26: "make enough categories in one area that covers access to every tool. Keep the
// number of tools showing"). Every live tool sits in exactly one, in a section of it. Home, the All tools menu, the footer,
// the table of contents and each category's own page (site/contents/?group=<id>) read this file; the colour of a category
// is in site/assets/look.css under the same id. Tabs of one tool (families.js) sit in the same category,
// so the page keeps its colour from tab to tab (the wallet pages are two: what you hold, and is it safe). A tool not listed here still shows, under "More" of the category its
// tools.json group falls back to: add it to the section it fits when you build it. tests/topics.test.js checks the ids.
//   spotlight: the tool shown large on the category's page. project: the project shown there (site/assets/spots.js).

export const TOPICS = {
  see: [
    { id: 'see', label: 'See your wallet', ids: ['portfolio', 'wallet-history', 'liquidity-positions', 'koincity-stakes', 'wallet-profile'] },
    { id: 'records', label: 'Keep records', ids: ['tax-report', 'proof-of-when'] },
  ],
  pay: [
    { id: 'pay', label: 'Pay and get paid', ids: ['pay-links', 'gift-links', 'split-bill', 'tip-jar', 'invoice-tracker'] },
    { id: 'name', label: 'Your name and card', ids: ['names', 'koinos-card'] },
  ],
  mana: [
    // Carl, 2026-12-20: Mana Station in a better place. Mana is what every send needs, so it has its own category.
    { id: 'mana', label: 'Mana: get it and check it', ids: ['mana-sponsor', 'mana-calculator', 'why-wont-it-send', 'mana-budget'] },
  ],
  safe: [
    { id: 'safe', label: 'Check my wallet', ids: ['wallet-scanner', 'allowances', 'address-book', 'tx-explainer', 'wallet-proof'] },
    { id: 'scams', label: 'Spot a scam', ids: ['official-links', 'contract-safety', 'report-scam', 'got-hacked'] },
  ],
  check: [
    { id: 'check', label: 'Check a token', ids: ['token-report-card', 'token-list', 'token-grades', 'top-tokens', 'token-holders', 'big-holder-moves'] },
  ],
  price: [
    { id: 'prices', label: 'Prices', ids: ['koin-usd-price', 'twap-price', 'swap-quote'] },
    { id: 'pools', label: 'Pools and swaps', ids: ['pool-depth', 'swap-links'] },
    { id: 'advanced', label: 'Advanced (practice only)', ids: ['cross-chain-swap'] },
  ],
  token: [
    { id: 'launch', label: 'Launch and lock a token', ids: ['token-launch', 'token-lock', 'token-profile'] },
    { id: 'airdrops', label: 'Airdrops', ids: ['airdrop', 'airdrop-claims'] },
  ],
  group: [
    { id: 'community', label: 'For your community', ids: ['community-polls', 'dao-voting', 'raffle', 'dao-wallet'] },
    { id: 'deals', label: 'Deals and shared wallets', ids: ['multisig', 'escrow'] },
  ],
  news: [
    { id: 'new', label: 'New and busy', ids: ['this-week', 'new-on-koinos', 'sponsor-spots'] },
    { id: 'health', label: 'How Koinos is doing', ids: ['health-board', 'governance-tracker', 'upgrade-transparency', 'burn-rewards', 'vortex-exploit'] },
  ],
  games: [
    { id: 'games', label: 'New every day', ids: ['word-of-the-block', 'trivia-daily', 'koin-clicker', 'streak-garden'] },
    { id: 'dares', label: 'Dare a friend', ids: ['dot-domino', 'gem-minute', 'think-alike', 'copy-my-shot', 'add-a-beat'] },
    { id: 'more-games', label: 'Any time', ids: ['spot-the-fake', 'scavenger-hunt', 'weekly-challenge', 'boss-raid', 'egg-hunt'] },
  ],
  learn: [
    { id: 'learn', label: 'Learn Koinos', ids: ['site-tour', 'glossary', 'which-wallet', 'get-koin', 'installable-app', 'partner-links', 'classroom-pack'] },
  ],
  build: [
    { id: 'build', label: 'Kits and code', ids: ['starter-app', 'code-cookbook', 'connect-button-kit', 'sign-preview', 'koilib-fixes', 'local-chain', 'fast-tx-research', 'search-previews'] },
    { id: 'for-games', label: 'For game makers', ids: ['game-kit', 'fair-game-helpers'] },
    { id: 'contracts', label: 'Contract tools', ids: ['predeploy-check', 'contract-finder', 'contract-playground', 'contract-diff', 'source-verification', 'abi-registry', 'known-contracts', 'event-decoder', 'chain-memory', 'bug-bounty'] },
  ],
};

export const GROUPS = Object.freeze([
  { id: 'see', label: 'My wallet', blurb: 'What you hold and what you did', spotlight: 'portfolio', project: 'site-tour' },
  { id: 'pay', label: 'Pay and get paid', blurb: 'Links, gifts, bills and names', spotlight: 'pay-links', project: 'book' },
  { id: 'mana', label: 'Mana', blurb: 'Get it, check it, fix a stuck send', spotlight: 'mana-sponsor', project: 'knode-games' },
  { id: 'safe', label: 'Stay safe', blurb: 'Scan, revoke, spot a scam', spotlight: 'wallet-scanner', project: 'site-tour' },
  { id: 'check', label: 'Check a token', blurb: 'Grades, holders, big moves', spotlight: 'token-report-card', project: 'a-few-pools' },
  { id: 'price', label: 'Prices and swaps', blurb: 'KOIN price and best swaps', spotlight: 'koin-usd-price', project: 'a-few-pools' },
  { id: 'token', label: 'Make a token', blurb: 'Launch, lock, airdrop', spotlight: 'token-launch', project: 'a-few-pools' },
  { id: 'group', label: 'Run a group', blurb: 'Polls, raffles, shared wallets', spotlight: 'community-polls', project: 'knode-games' },
  { id: 'news', label: 'What is happening', blurb: 'This week, new tokens, health', spotlight: 'this-week', project: 'a-few-pools' },
  { id: 'games', label: 'Play', blurb: 'Quick games, some new each day', spotlight: 'word-of-the-block', project: 'knode-games' },
  { id: 'learn', label: 'Learn Koinos', blurb: 'Start here if it is all new', spotlight: 'site-tour', project: 'book' },
  { id: 'build', label: 'Build an app', blurb: 'Kits, recipes, contract tools', spotlight: 'starter-app', project: 'mana-sponsor' },
]);

// The six groups of tools.json (the README's Group column), and where a tool not listed above goes. Links made before
// 2026-12-26 (?group=wallet) still open: they show the categories that group became.
export const FALLBACK = Object.freeze({ wallet: 'see', trading: 'check', create: 'token', network: 'news', play: 'games', developer: 'build' });
export const OLD_GROUPS = Object.freeze({
  wallet: ['see', 'pay', 'mana', 'safe', 'learn'], trading: ['check', 'price'], create: ['token', 'group'], network: ['news'], play: ['games'], developer: ['build'],
});

const HOME_OF = new Map(Object.entries(TOPICS).flatMap(([cat, sections]) => sections.flatMap((s) => s.ids.map((id) => [id, cat]))));

/** The category (one of GROUPS) of a tool. */
export const categoryOf = (tool) => HOME_OF.get(tool.id) ?? FALLBACK[tool.category] ?? 'learn';

/**
 * The tools of one category, in sections: [{ id, label, tools }]. Sections keep the order above; tools not in
 * any section go to a last "More" section. Empty sections are left out. Each tool appears exactly once.
 */
export function sectionsOf(category, tools) {
  const inGroup = tools.filter((t) => categoryOf(t) === category);
  const byId = new Map(inGroup.map((t) => [t.id, t]));
  const used = new Set();
  const out = [];
  for (const s of TOPICS[category] ?? []) {
    const list = s.ids.map((id) => byId.get(id)).filter((t) => t && !used.has(t.id));
    for (const t of list) used.add(t.id);
    if (list.length) out.push({ id: s.id, label: s.label, tools: list });
  }
  const rest = inGroup.filter((t) => !used.has(t.id));
  if (rest.length) out.push({ id: 'more', label: out.length ? 'More' : 'Tools', tools: rest });
  return out;
}
