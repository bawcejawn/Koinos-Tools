// "Also for this wallet": links between the wallet pages, with the address filled in, so a person
// can go from a safety scan to the portfolio, history or allowances without pasting it again.
export const WALLET_PAGES = [
  ['wallet-scanner', 'Safety scan', 'address'],
  ['portfolio', 'Portfolio', 'address'],
  ['wallet-history', 'History', 'address'],
  ['allowances', 'Allowances', 'owner'],
  ['koincity-stakes', 'KoinCity stakes', 'address'],
  ['liquidity-positions', 'Pool shares', 'address'],
];

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** The other wallet pages for `address`: [{ id, label, href }]. Relative to the current page. */
export function relatedPages(address, current, network = 'mainnet') {
  if (!ADDRESS.test(String(address ?? ''))) return [];
  return WALLET_PAGES.filter(([id]) => id !== current).map(([id, label, param]) => {
    const query = new URLSearchParams({ [param]: address });
    if (network === 'local') query.set('network', 'local');
    return { id, label, href: `../${id}/?${query}` };
  });
}

/** Fills `box` (a <p>) with the links, as plain DOM (no HTML strings). Empty when there are none. */
export function showRelated(box, address, current, network) {
  if (!box) return;
  const links = relatedPages(address, current, network);
  box.replaceChildren();
  if (!links.length) return;
  box.append('Also for this wallet: ');
  links.forEach((l, i) => {
    if (i) box.append(' · ');
    const a = document.createElement('a');
    a.href = l.href;
    a.textContent = l.label;
    box.append(a);
  });
}
