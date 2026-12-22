// Sections inside each group, so a group of 15+ tools reads like chapters of a book (Carl, 2026-12-06:
// "make sure there's a table of contents somewhere and the site gets sorted better"). Used by the
// table of contents (site/contents/), the top-bar menus (site/assets/shell.js) and the hub.
// A live tool not listed here still shows, under "More" at the end of its group: add it to the
// section it fits when you build it. tests/topics.test.js checks every id here is a real tool in that group.

export const TOPICS = {
  wallet: [
    { id: 'see', label: 'See your wallet', ids: ['portfolio', 'wallet-history', 'liquidity-positions', 'koincity-stakes', 'proof-of-when', 'tax-report', 'wallet-profile'] },
    // Carl, 2026-12-20: Mana Station in a better place. Mana is what every send needs, so it has its own section.
    { id: 'mana', label: 'Mana: get it and check it', ids: ['mana-sponsor', 'mana-calculator', 'why-wont-it-send'] },
    { id: 'safe', label: 'Stay safe', ids: ['wallet-scanner', 'allowances', 'token-list', 'address-book', 'tx-explainer', 'wallet-proof', 'contract-safety', 'report-scam', 'got-hacked'] },
    { id: 'pay', label: 'Pay and get paid', ids: ['pay-links', 'gift-links', 'split-bill', 'tip-jar', 'names', 'koinos-card', 'invoice-tracker'] },
    { id: 'learn', label: 'Learn Koinos', ids: ['glossary', 'which-wallet', 'get-koin', 'site-tour', 'installable-app', 'partner-links', 'classroom-pack'] },
  ],
  trading: [
    { id: 'check', label: 'Check a token', ids: ['token-report-card', 'token-grades', 'top-tokens'] },
    { id: 'prices', label: 'Prices', ids: ['koin-usd-price', 'twap-price', 'swap-quote'] },
    { id: 'pools', label: 'Pools and swaps', ids: ['pool-depth', 'swap-links'] },
    { id: 'advanced', label: 'Advanced (practice only)', ids: ['cross-chain-swap'] },
  ],
  create: [
    { id: 'launch', label: 'Launch and lock a token', ids: ['token-launch', 'token-lock'] },
    { id: 'deals', label: 'Deals and shared wallets', ids: ['escrow', 'multisig'] },
    { id: 'community', label: 'For your community', ids: ['community-polls', 'dao-voting', 'raffle', 'dao-wallet'] },
  ],
  network: [
    { id: 'official', label: 'Find the real sites', ids: ['official-links', 'token-profile', 'big-holder-moves', 'bug-bounty'] },
    { id: 'airdrops', label: 'Airdrops', ids: ['airdrop', 'airdrop-claims'] },
    { id: 'health', label: "What's happening on Koinos", ids: ['this-week', 'vortex-exploit', 'new-on-koinos', 'health-board', 'upgrade-transparency', 'governance-tracker', 'sponsor-spots'] },
    { id: 'numbers', label: 'Tokens and rewards', ids: ['token-holders', 'burn-rewards'] },
  ],
  developer: [
    { id: 'build', label: 'Build and test', ids: ['local-chain', 'koilib-fixes', 'sign-preview', 'fast-tx-research', 'predeploy-check', 'game-kit', 'mana-budget', 'fair-game-helpers', 'connect-button-kit', 'starter-app', 'code-cookbook', 'event-decoder'] },
    { id: 'contracts', label: 'Read and check contracts', ids: ['contract-finder', 'chain-memory', 'abi-registry', 'contract-diff', 'source-verification', 'known-contracts', 'contract-playground'] },
    { id: 'watch', label: 'Watch the chain', ids: ['search-previews'] },
  ],
  play: [
    { id: 'games', label: 'Quick games', ids: ['spot-the-fake', 'trivia-daily', 'koin-clicker', 'streak-garden', 'egg-hunt', 'boss-raid', 'word-of-the-block', 'scavenger-hunt', 'weekly-challenge'] },
  ],
};

/**
 * The tools of one group, in sections: [{ id, label, tools }]. Sections keep the order above; tools not in
 * any section go to a last "More" section. Empty sections are left out. Each tool appears exactly once.
 */
export function sectionsOf(category, tools) {
  const inGroup = tools.filter((t) => t.category === category);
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
