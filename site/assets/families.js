// Tools that do one job together show as ONE page with tabs (Carl, 2026-12-08, fix 20: "overlapping tools should
// complement each other on less pages"). Each tab keeps its own address, so old links and bookmarks still work and
// open their tab; the menus, the hub, the footer and "More like this" show one entry per family (its first tab,
// under the family's name), and every page of a family shows the same tab strip. Search still finds every tab.
// tests/families.test.js checks every id here is a live tool, in one family only.

export const FAMILIES = Object.freeze([
  {
    id: 'check-a-token', icon: '🔎', name: 'Check a token',
    tagline: 'Is this token real and safe? One grade with reasons, the verified list, and every token graded',
    tabs: [['token-report-card', 'Report card'], ['token-list', 'Verified list'], ['token-grades', 'Every token, graded']],
  },
  {
    id: 'contracts', icon: '🔎', name: 'Contract finder',
    tagline: 'Find any Koinos contract by name, symbol or what it does, and see the well-known ones',
    tabs: [['contract-finder', 'Find a contract'], ['known-contracts', 'Known contracts']],
  },
  {
    id: 'polls-and-votes', icon: '🗳️', name: 'Polls and votes',
    tagline: 'Free one-wallet, one-vote polls, or binding votes for token holders',
    tabs: [['community-polls', 'Free polls'], ['dao-voting', 'Token holder votes (DAO)']],
  },
  {
    id: 'money', icon: '💸', name: 'Pay and get paid',
    tagline: 'Payment links and QR codes, gifts, a tip button, and splitting a bill',
    tabs: [['pay-links', 'Pay me links'], ['gift-links', 'Gift links'], ['tip-jar', 'Tip jar'], ['split-bill', 'Split the bill']],
  },
  {
    id: 'mana', icon: '⚡', name: 'Mana calculator',
    tagline: 'How much a wallet can do right now, what things cost, and one line for your game or app',
    tabs: [['mana-calculator', 'My Mana'], ['mana-budget', 'For games and apps']],
  },
  {
    // these pages already share the wallet tab bar (nav.wallet-tabs, site/assets/related.js), which keeps the address
    id: 'portfolio', icon: '💼', name: 'Portfolio', ownTabs: true,
    tagline: 'What a wallet holds and what it is worth, its pool shares, and leftover KoinCity stakes',
    tabs: [['portfolio', 'Holdings'], ['liquidity-positions', 'Pool shares'], ['koincity-stakes', 'KoinCity stakes']],
  },
]);

/** The family a tool id belongs to, or null. */
export function familyOf(id) {
  return FAMILIES.find((f) => f.tabs.some(([tab]) => tab === id)) ?? null;
}

/** The tool id whose card stands for this tool's family (its first tab), or the id itself. */
export function rootOf(id) {
  return familyOf(id)?.tabs[0][0] ?? id;
}

/**
 * A tool list as the menus show it: one entry per family (the first tab, named and described as the family, in
 * that tab's place), the other tabs left out. Tools in no family are unchanged. Objects are copied, never changed.
 */
export function oneEntryPerFamily(tools) {
  const out = [];
  for (const t of tools) {
    const f = familyOf(t.id);
    if (!f) out.push(t);
    else if (f.tabs[0][0] === t.id) out.push({ ...t, name: f.name, icon: f.icon, tagline: f.tagline, family: f.id, tabs: f.tabs.length });
  }
  return out;
}

/** The tabs of a tool's family as [{ id, label, page, current }] (pages from `tools`), or [] for a tool in no family. */
export function tabsOf(id, tools) {
  const f = familyOf(id);
  if (!f) return [];
  return f.tabs.map(([tab, label]) => ({ id: tab, label, page: tools.find((t) => t.id === tab)?.page, current: tab === id }))
    .filter((t) => t.page);
}
