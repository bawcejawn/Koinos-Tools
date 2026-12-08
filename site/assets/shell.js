// The website around every tool (Carl, 2026-12-06: "more like a website with the tool rather than the
// tool itself... fast load, enjoyable, easy to navigate"). Loaded by site/assets/wallet.js, so every page
// gets it with no change to its own HTML:
//  - a top bar: the site name, a menu per group of tools, a search box and the wallet button;
//  - a hero band with "Home › Group › Tool" above the tool's name;
//  - the tool first: What it is, Why it matters and How to use it move into an "About this tool" side
//    panel (a fold at the top on phones), so the tool itself is on the first screen;
//  - "More tools like this" cards and a footer with every group.
// The page's HTML keeps its order (What / Why / How first: tests/tool-pages.test.js); only the layout
// changes. Plain DOM, text only, no network: the tool list comes from site-map.js (made from tools.json).

import { TOOLS } from './site-map.js';
import { sectionsOf } from './topics.js';
import { familyOf, oneEntryPerFamily, rootOf, tabsOf } from './families.js';

// The menus, the footer and "More like this" show one entry per family of tabs (site/assets/families.js).
const LISTED = oneEntryPerFamily(TOOLS);

export const GROUPS = [
  { id: 'wallet', label: 'Wallet', icon: '👛', more: 'More for your wallet' },
  { id: 'trading', label: 'Trade', icon: '📈', more: 'More for trading' },
  { id: 'play', label: 'Play', icon: '🎮', more: 'More games' },
  { id: 'create', label: 'Make your own', icon: '🛠️', more: 'More things you can make' },
  { id: 'network', label: 'Network', icon: '🌐', more: 'More about the network' },
  { id: 'developer', label: 'Developers', icon: '💻', more: 'More developer tools' },
];

const ROOT = new URL('../', import.meta.url); // the site's root folder (site/)
const href = (path) => new URL(path, ROOT).href;
const pageHref = (t) => href(`${t.page}/`);

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

/** The tool this page is, from its folder name (null on the hub and other pages). */
export function currentTool(pathname = location.pathname, tools = TOOLS) {
  const parts = pathname.split('/').filter(Boolean);
  const last = parts[parts.length - 1] === 'index.html' ? parts[parts.length - 2] : parts[parts.length - 1];
  return tools.find((t) => t.page === last) ?? null;
}

/**
 * The logical next step from a tool, by the job a person is doing (UX fix 19): checked a token, so grade
 * it; scanned a wallet, so clean up its permissions. Tools not listed here fall back to their group.
 */
export const NEXT_STEPS = Object.freeze({
  'token-list': ['token-report-card', 'token-grades', 'swap-links'],
  'token-report-card': ['token-holders', 'token-grades', 'swap-links'],
  'token-grades': ['token-report-card', 'new-on-koinos', 'token-list'],
  'new-on-koinos': ['token-report-card', 'contract-finder', 'token-grades'],
  'token-holders': ['token-report-card', 'airdrop'],
  'wallet-scanner': ['allowances', 'address-book', 'wallet-history'],
  allowances: ['wallet-scanner', 'tx-explainer', 'wallet-history'],
  portfolio: ['wallet-history', 'liquidity-positions', 'wallet-scanner'],
  'wallet-history': ['tx-explainer', 'address-book', 'portfolio'],
  'address-book': ['names', 'pay-links', 'wallet-scanner'],
  'mana-calculator': ['burn-rewards', 'wallet-history'],
  'token-launch': ['token-lock', 'airdrop', 'swap-links'],
  'token-lock': ['airdrop', 'token-report-card', 'multisig'],
  airdrop: ['airdrop-claims', 'token-holders', 'gift-links'],
  'pay-links': ['tip-jar', 'split-bill', 'gift-links'],
  'gift-links': ['pay-links', 'tip-jar'],
  'split-bill': ['pay-links', 'tip-jar'],
  'tip-jar': ['pay-links', 'gift-links'],
  'koin-usd-price': ['swap-links', 'pool-depth', 'twap-price'],
  'swap-quote': ['swap-links', 'koin-usd-price', 'pool-depth'],
  'pool-depth': ['liquidity-positions', 'koin-usd-price', 'swap-links'],
  'health-board': ['governance-tracker', 'upgrade-transparency', 'burn-rewards'],
  'community-polls': ['dao-voting', 'raffle'],
  'dao-voting': ['community-polls', 'multisig'],
  raffle: ['community-polls', 'airdrop'],
});

/** Up to n other live tools: the logical next steps first, then the rest of the group, in tools.json order. */
export function moreLikeThis(tool, n = 6, tools = LISTED) {
  if (!tool) return [];
  const root = rootOf(tool.id);
  const next = (NEXT_STEPS[tool.id] ?? []).map((id) => tools.find((t) => t.id === rootOf(id))).filter(Boolean);
  const group = tools.filter((t) => t.category === tool.category);
  const out = [];
  for (const t of [...next, ...group]) if (t.id !== tool.id && t.id !== root && !out.includes(t)) out.push(t);
  return out.slice(0, n);
}

/** Tools whose name or tagline holds every word of the query (for the search box). */
export function searchTools(query, tools = TOOLS) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return tools.filter((t) => words.every((w) => `${t.name} ${t.tagline}`.toLowerCase().includes(w)));
}

function toolLink(t, cls) {
  return make('a', { href: pageHref(t), class: cls },
    make('span', { class: 'site-icon', 'aria-hidden': 'true', text: t.icon }),
    make('span', { class: 'site-link-text' }, make('strong', { text: t.name }), make('span', { text: t.tagline })));
}

function closeMenus(except) {
  for (const d of document.querySelectorAll('.site-bar details[open]')) if (d !== except) d.removeAttribute('open');
}

function searchBox() {
  const box = make('div', { class: 'site-search', role: 'search' });
  const input = make('input', { type: 'search', placeholder: 'Find a tool…', 'aria-label': 'Find a tool', autocomplete: 'off', spellcheck: 'false' });
  const list = make('div', { class: 'site-search-results', hidden: true });
  const draw = () => {
    const found = searchTools(input.value).slice(0, 8);
    list.replaceChildren(...found.map((t) => toolLink(t, 'site-menu-item')));
    if (input.value.trim() && !found.length) list.append(make('p', { class: 'hint', text: 'No tool matches. Try fewer words.' }));
    list.hidden = !input.value.trim();
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; draw(); }
    if (e.key === 'Enter') {
      const first = list.querySelector('a');
      if (first) location.href = first.href;
    }
  });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) list.hidden = true; });
  box.append(input, list);
  return box;
}

function topBar(tool) {
  const menus = make('ul', { class: 'site-menus' });
  for (const g of GROUPS) {
    const tools = LISTED.filter((t) => t.category === g.id);
    if (!tools.length) continue;
    const d = make('details', { class: `site-menu${tool?.category === g.id ? ' current' : ''}` },
      make('summary', {}, make('span', { 'aria-hidden': 'true', text: `${g.icon} ` }), g.label),
      make('div', { class: 'site-menu-panel' },
        ...sectionsOf(g.id, tools).flatMap((sec) => [
          make('p', { class: 'site-menu-head', text: sec.label }),
          ...sec.tools.map((t) => toolLink(t, 'site-menu-item'))]),
        make('a', { class: 'site-menu-all', href: href(`contents/#part-${g.id}`), text: `📑 All of ${g.label}, and what's coming →` })));
    // On a phone the open menu lists every tool at once (UX fix 25), so opening one group keeps the others open.
    d.addEventListener('toggle', () => { if (d.open && !d.closest('.site-bar.open')) closeMenus(d); });
    menus.append(make('li', {}, d));
  }
  menus.append(make('li', {}, make('a', { class: 'site-menu-link', href: href('contents/') },
    make('span', { 'aria-hidden': 'true', text: '📑 ' }), 'Contents')));
  const toggle = make('button', { type: 'button', class: 'site-menu-toggle', 'aria-expanded': 'false', 'aria-label': 'Menu' }, '☰ Menu');
  const bar = make('nav', { class: 'site-bar', 'aria-label': 'Site' },
    make('div', { class: 'site-bar-inner' },
      make('a', { class: 'site-brand', href: href('./') }, make('span', { 'aria-hidden': 'true', text: '🧰' }), ' Koinos Tools'),
      toggle,
      make('div', { class: 'site-bar-main' }, menus, searchBox()),
      make('div', { class: 'site-wallet', id: 'site-wallet' })));
  toggle.addEventListener('click', () => {
    const open = bar.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    for (const d of bar.querySelectorAll('details.site-menu')) d.open = open;
  });
  // only a person's click closes menus: a page pressing its own Run button after Connect must not
  document.addEventListener('click', (e) => { if (e.isTrusted && !bar.contains(e.target)) closeMenus(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
  return bar;
}

function breadcrumb(tool) {
  const family = familyOf(tool.id);
  const category = family ? (TOOLS.find((t) => t.id === rootOf(tool.id))?.category ?? tool.category) : tool.category;
  const g = GROUPS.find((x) => x.id === category);
  return make('nav', { class: 'crumbs', 'aria-label': 'You are here' },
    make('a', { href: href('./') }, 'Home'), ' › ',
    make('a', { href: href(`./#group-${category}`) }, g?.label ?? 'Tools'), ' › ',
    ...(family && family.name !== tool.name ? [make('span', { text: family.name }), ' › '] : []),
    make('span', { 'aria-current': 'page', text: tool.name }));
}

/** The tab strip of a family page (site/assets/families.js): every tab is its own page, this one marked current. */
export function familyTabs(tool, tools = TOOLS) {
  const tabs = tabsOf(tool.id, tools);
  if (tabs.length < 2 || familyOf(tool.id).ownTabs) return null;
  return make('nav', { class: 'family-tabs', 'aria-label': `${familyOf(tool.id).name}: tabs` },
    ...tabs.map((t) => (t.current
      ? make('span', { class: 'family-tab current', 'aria-current': 'page', text: t.label })
      : make('a', { class: 'family-tab', href: href(`${t.page}/`), text: t.label }))));
}

// What it is, Why it matters and How to use it go into one side panel; the rest is the tool.
function toolFirst(main) {
  const intro = main.querySelector(':scope > div.intro');
  if (!intro) return;
  const side = [intro];
  const how = [...main.querySelectorAll(':scope > h2')].find((h) => /^How to use it/.test(h.textContent.trim()));
  if (how) {
    side.push(how);
    let n = how.nextElementSibling;
    while (n && (n.matches('ol.steps, p.notice.safe, div.afp-cta'))) { side.push(n); n = n.nextElementSibling; }
  }
  for (const n of main.querySelectorAll(':scope > div.afp-cta')) if (!side.includes(n)) side.push(n);
  const about = make('details', { class: 'about-box', open: true },
    make('summary', {}, make('span', { 'aria-hidden': 'true', text: 'ℹ️ ' }), 'About this tool'));
  about.append(...side);
  const aside = make('aside', { class: 'tool-side', 'aria-label': 'About this tool' }, about);
  const work = make('div', { class: 'tool-main' });
  work.append(...[...main.childNodes]);
  main.append(work, aside);
  main.classList.add('with-side');
  // Phones: the tool comes first, the guide waits folded at the top (one tap opens it).
  if (matchMedia('(max-width: 900px)').matches) about.removeAttribute('open');
  work.before(aside);
}

function moreTools(tool) {
  const more = moreLikeThis(tool);
  if (!more.length) return null;
  const g = GROUPS.find((x) => x.id === tool.category);
  return make('section', { class: 'more-tools', 'aria-label': 'More tools like this' },
    make('h2', { text: g?.more ?? 'More tools' }),
    make('div', { class: 'more-grid' }, ...more.map((t) => toolLink(t, 'more-card'))),
    make('p', {}, make('a', { href: href('./'), text: 'See all tools →' })));
}

function siteFooter() {
  const cols = GROUPS.map((g) => {
    const tools = LISTED.filter((t) => t.category === g.id);
    if (!tools.length) return null;
    return make('div', { class: 'site-foot-col' },
      make('h3', {}, make('span', { 'aria-hidden': 'true', text: `${g.icon} ` }), g.label),
      make('ul', {}, ...tools.slice(0, 7).map((t) => make('li', {}, make('a', { href: pageHref(t), text: t.name })))),
      tools.length > 7 ? make('a', { class: 'hint', href: href(`contents/#part-${g.id}`), text: `All ${tools.length} →` }) : null);
  });
  cols.push(make('div', { class: 'site-foot-col' },
    make('h3', { text: '🧰 Koinos Tools' }),
    make('ul', {},
      make('li', {}, make('a', { href: href('./'), text: 'Home' })),
      make('li', {}, make('a', { href: href('contents/'), text: 'Table of contents' })),
      make('li', {}, make('a', { href: href('roadmap/'), text: 'Roadmap' })),
      make('li', {}, make('a', { href: 'https://sams-koinos-book.github.io/', text: 'Picture book', target: '_blank', rel: 'noopener' })),
      make('li', {}, make('a', { href: 'https://github.com/bawcejawn/Koinos-Tools', text: 'Source code', target: '_blank', rel: 'noopener' }))),
    make('p', { class: 'hint', text: 'Free, open source, never asks for your keys.' })));
  return make('div', { class: 'site-foot' }, ...cols.filter(Boolean));
}

// Phones: a table wider than the screen scrolls inside itself; say so above it (UX fix 24).
export const SWIPE_HINT = 'Swipe sideways to see more →';
function markWideTables(main) {
  const phone = matchMedia('(max-width: 700px)').matches;
  for (const table of main.querySelectorAll('table')) {
    const hint = table.previousElementSibling?.classList.contains('swipe-hint') ? table.previousElementSibling : null;
    const wide = phone && table.scrollWidth > table.clientWidth + 4;
    if (wide && !hint) table.before(make('p', { class: 'swipe-hint', 'aria-hidden': 'true', text: SWIPE_HINT }));
    if (!wide && hint) hint.remove();
  }
}
function watchWideTables(main) {
  let queued = false;
  const check = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; markWideTables(main); }); };
  new MutationObserver(check).observe(main, { childList: true, subtree: true });
  addEventListener('resize', check);
  check();
}

export function startShell() {
  if (document.body.classList.contains('shell') || document.body.classList.contains('book') || document.body.classList.contains('book-page')) return;
  const tool = currentTool();
  document.body.classList.add('shell');
  document.body.prepend(topBar(tool));
  const header = document.querySelector('body > header');
  const main = document.querySelector('body > main');
  if (tool && header) {
    header.classList.add('page-hero');
    header.prepend(breadcrumb(tool));
    const tabs = familyTabs(tool);
    if (tabs) header.append(tabs);
  }
  if (tool && main?.classList.contains('guide')) toolFirst(main);
  const footer = document.querySelector('body > footer');
  if (tool && main) main.after(...[moreTools(tool)].filter(Boolean));
  if (footer) footer.prepend(siteFooter());
  if (main) watchWideTables(main);
  document.body.classList.add('shell-ready');
}

if (typeof document !== 'undefined') startShell();
