// "Also for this wallet": links between the wallet pages, with the address filled in, so a person
// can go from a safety scan to the portfolio, history or allowances without pasting it again.
export const WALLET_PAGES = [
  ['wallet-scanner', 'Safety scan', 'address'],
  ['portfolio', 'Portfolio', 'address'],
  ['wallet-history', 'History', 'address'],
  ['allowances', 'Allowances', 'address'],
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
  drawWalletTabs(typeof document !== 'undefined' ? document.querySelector('nav.wallet-tabs[data-current]') : null, address, network);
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

// ---- One wallet app: tabs across the wallet pages (Carl, 2026-12-06: the pages felt alike and
// separate). Each tab is one question about the same wallet; the address travels with the tab.
export const WALLET_TABS = [
  ['portfolio', '💼', 'Holdings', 'address'],
  ['liquidity-positions', '🏊', 'Pool shares', 'address'],
  ['koincity-stakes', '🏙️', 'KoinCity', 'address'],
  ['wallet-history', '📜', 'History', 'address'],
  ['wallet-scanner', '🛡️', 'Safety', 'address'],
  ['allowances', '✋', 'Approvals', 'address'],
];

/** The tab links for `address` (may be empty: then the tabs open the pages without one). */
export function walletTabs(address, current, network = 'mainnet') {
  const ok = ADDRESS.test(String(address ?? ''));
  return WALLET_TABS.map(([id, icon, label, param]) => {
    const query = new URLSearchParams();
    if (ok) query.set(param, address);
    if (network === 'local') query.set('network', 'local');
    const q = query.toString();
    return { id, icon, label, href: `../${id}/${q ? `?${q}` : ''}`, current: id === current };
  });
}

/** Draws the tabs into nav.wallet-tabs (plain DOM). */
export function drawWalletTabs(nav, address, network) {
  if (!nav) return;
  const tabs = walletTabs(address, nav.dataset.current, network);
  const list = document.createElement('ul');
  for (const t of tabs) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = t.href;
    if (t.current) a.setAttribute('aria-current', 'page');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = t.icon;
    a.append(icon, ` ${t.label}`);
    li.append(a);
    list.append(li);
  }
  nav.replaceChildren(list);
}

function startWalletTabs() {
  const nav = document.querySelector('nav.wallet-tabs[data-current]');
  if (!nav) return;
  const input = document.querySelector('[data-wallet-fill="koinos"]');
  const fromUrl = new URLSearchParams(location.search);
  const local = () => (document.getElementById('network')?.value === 'local' ? 'local' : 'mainnet');
  const pick = () => [input?.value.trim(), fromUrl.get('address'), fromUrl.get('owner')].find((a) => ADDRESS.test(a ?? '')) ?? '';
  drawWalletTabs(nav, pick(), local());
  input?.addEventListener('change', () => drawWalletTabs(nav, pick(), local()));
  input?.addEventListener('input', () => drawWalletTabs(nav, pick(), local()));
  document.addEventListener('koinos-tools:wallet', () => drawWalletTabs(nav, pick(), local()));
}

if (typeof document !== 'undefined') startWalletTabs();
