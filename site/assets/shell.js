// The website around every tool (Carl, 2026-12-06: "more like a website with the tool rather than the
// tool itself... fast load, enjoyable, easy to navigate"). Loaded by site/assets/wallet.js, so every page
// gets it with no change to its own HTML:
//  - a top bar: the site name, a menu per group of tools, a search box, "Get the app" and the wallet button;
//  - a hero band with "Home › Group › Tool" above the tool's name;
//  - the tool first, at full width: What it is, Why it matters and How to use it move into a "How it works" strip
//    under it, so the tool itself is on the first screen; code for developers folds to one line at the end;
//  - "More tools like this" cards and a footer with every group.
// The page's HTML keeps its order (What / Why / How first: tests/tool-pages.test.js); only the layout
// changes. Plain DOM, text only, no network: the tool list comes from site-map.js (made from tools.json).

import { TOOLS } from './site-map.js';
import { appButton, startApp } from './install.js';
import { sectionsOf } from './topics.js';
import { familyOf, oneEntryPerFamily, rootOf, tabsOf } from './families.js';
import { startRefLinks } from './ref-links.js';
import { rankTools } from './search.js';

// The menus, the footer and "More like this" show one entry per family of tabs (site/assets/families.js).
const LISTED = oneEntryPerFamily(TOOLS);

export const GROUPS = [
  { id: 'wallet', label: 'Wallet', icon: '👛', more: 'More for your wallet', blurb: 'See what a wallet holds, keep it safe, and pay or get paid.' },
  { id: 'trading', label: 'Trade', icon: '📈', more: 'More for trading', blurb: 'Check a token before you buy, see prices, and find the deepest pools.' },
  { id: 'play', label: 'Play', icon: '🎮', more: 'More games', blurb: 'Small daily games that teach Koinos.' },
  { id: 'create', label: 'Make your own', icon: '🛠️', more: 'More things you can make', blurb: 'Launch and lock a token, make deals, shared wallets, polls and raffles.' },
  { id: 'network', label: 'Network', icon: '🌐', more: 'More about the network', blurb: 'Airdrops, official links, and how healthy Koinos is right now.' },
  { id: 'developer', label: 'Developers', icon: '💻', more: 'More developer tools', blurb: 'Build, test and check Koinos apps and contracts.' },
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

/** Tools for plain words typed in the search box, best match first (site/assets/search.js). */
export const searchTools = (query, tools = TOOLS) => rankTools(query, tools, (t) => familyOf(t.id)?.name ?? '');

/**
 * What the search box does with a query (Carl, 2026-12-11: "type a wallet or contract address into the search bar"):
 * an address opens its check with every tool that fits; a transaction id opens the explainer; @name opens names.
 */
export function searchKind(query) {
  const q = String(query ?? '').trim();
  if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(q)) return { kind: 'address', value: q };
  if (/^0x1220[0-9a-fA-F]{64}$/.test(q)) return { kind: 'tx', value: q.toLowerCase() };
  if (/^@[a-z0-9][a-z0-9.-]{1,31}$/i.test(q)) return { kind: 'name', value: q.slice(1).toLowerCase() };
  return { kind: 'words', value: q };
}

/** "My profile" for the connected wallet (its public address, remembered by wallet.js), or null. */
export function myProfileShortcut(address) {
  if (!/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(address ?? ''))) return null;
  return { icon: '🪪', name: 'My profile', tagline: 'Your balance, pools, @names and contracts, with buttons to act', href: href(`wallet-profile/?address=${encodeURIComponent(address)}`) };
}

function rememberedKoinos() {
  try {
    const raw = globalThis.localStorage?.getItem('koinos-tools.wallet.koinos') ?? '';
    let list;
    try { list = JSON.parse(raw); } catch { list = raw; }
    return (Array.isArray(list) ? list : [list]).find((a) => typeof a === 'string' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) ?? '';
  } catch { return ''; }
}

/** The first search result for an address, transaction or @name, or null for plain words. */
export function searchShortcut(query) {
  const s = searchKind(query);
  const short = (v) => `${v.slice(0, 6)}…${v.slice(-4)}`;
  // Carl, 2026-12-11: an address opens its profile card (balance, pools, @names, contracts, producer, safety check).
  if (s.kind === 'address') return { icon: '🪪', name: `Profile of ${short(s.value)}`, tagline: 'Balance, pools, @names, contracts it runs, and a safety check', href: href(`wallet-profile/?address=${encodeURIComponent(s.value)}`) };
  if (s.kind === 'tx') return { icon: '🧾', name: `Explain transaction ${short(s.value)}`, tagline: 'What it did, in plain words', href: href(`tx-explainer/?id=${encodeURIComponent(s.value)}`) };
  if (s.kind === 'name') return { icon: '🏷️', name: `Look up @${s.value}`, tagline: 'Who owns this @name', href: href(`names/?q=${encodeURIComponent(s.value)}`) };
  return null;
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
  const input = make('input', { type: 'search', placeholder: 'Tool name or address…', 'aria-label': 'Find a tool, or paste an address', autocomplete: 'off', spellcheck: 'false' });
  const list = make('div', { class: 'site-search-results', hidden: true });
  const status = make('span', { class: 'sr-only', role: 'status' }); // read out by a screen reader as you type
  const draw = () => {
    const shortcut = searchShortcut(input.value);
    const found = shortcut ? [] : searchTools(input.value).slice(0, 8);
    list.replaceChildren(...found.map((t) => toolLink(t, 'site-menu-item')));
    if (shortcut) {
      list.append(make('a', { href: shortcut.href, class: 'site-menu-item site-search-shortcut' },
        make('span', { class: 'site-icon', 'aria-hidden': 'true', text: shortcut.icon }),
        make('span', { class: 'site-link-text' }, make('strong', { text: shortcut.name }), make('span', { text: shortcut.tagline }))));
    }
    if (input.value.trim() && !found.length && !shortcut) {
      list.append(make('p', { class: 'hint', text: 'No tool matches. Try fewer or other words.' }),
        make('a', { class: 'site-menu-item', href: href('contents/') }, '📑 See every tool'));
    }
    status.textContent = !input.value.trim() ? '' : shortcut ? shortcut.name : found.length ? `${found.length} ${found.length === 1 ? 'tool' : 'tools'} found. Press the down arrow to pick one.` : 'No tool matches.';
    // An empty box with a wallet connected offers "My profile".
    const mine = input.value.trim() ? null : myProfileShortcut(rememberedKoinos());
    if (mine) {
      list.append(make('a', { href: mine.href, class: 'site-menu-item site-search-shortcut' },
        make('span', { class: 'site-icon', 'aria-hidden': 'true', text: mine.icon }),
        make('span', { class: 'site-link-text' }, make('strong', { text: mine.name }), make('span', { text: mine.tagline }))));
    }
    list.hidden = !input.value.trim() && !mine;
  };
  input.addEventListener('input', draw);
  input.addEventListener('focus', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; draw(); }
    if (e.key === 'Enter') {
      const first = list.querySelector('a');
      if (first) location.href = first.href;
    }
  });
  // Keyboard: the arrows walk through the results, Escape goes back to the box, "/" on any page jumps to it.
  box.addEventListener('keydown', (e) => {
    const links = [...list.querySelectorAll('a')];
    if (list.hidden || !links.length) return;
    const at = links.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); links[Math.min(at + 1, links.length - 1)].focus(); }
    if (e.key === 'ArrowUp' && at >= 0) { e.preventDefault(); (links[at - 1] ?? input).focus(); }
    if (e.key === 'Escape' && at >= 0) { e.stopPropagation(); input.focus(); }
  });
  box.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) list.hidden = true; });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !input.offsetParent) return;
    if (document.activeElement?.closest?.('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    input.focus();
  });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) list.hidden = true; });
  box.append(input, status, list);
  return box;
}

// Pages that live on their own sites (Carl, 2026-12-09: "where is the Pocket wallet?"). Shown in the All tools menu,
// the hub and the footer, so they are never more than one click away.
export const OWN_SITES = Object.freeze([
  { id: 'book', icon: '📖', name: 'Picture book', tagline: "Sam's Big Koinos Day: learn Koinos in pictures, step by step", href: 'https://sams-koinos-book.pages.dev/' },
  { id: 'pocket-signer', icon: '📱', name: 'Pocket Signer', tagline: 'A wallet for your phone: open your own key, send, then disconnect', href: 'https://pocket-signer.pages.dev/' },
]);

// The two guides for newcomers, first in the All tools menu and the footer (Carl, 2026-12-09: "the book and the 4 minute guide should be
// right at the top together and easiest to access"; Pocket Signer is "just like any other wallet", so it comes after them).
export const GUIDES = Object.freeze([
  { id: 'book', icon: '📖', name: 'Picture book', tagline: OWN_SITES.find((x) => x.id === 'book').tagline, href: OWN_SITES.find((x) => x.id === 'book').href, own: true },
  { id: 'site-tour', icon: '🧭', name: 'Guided tour', tagline: 'A 4-minute tour of what you can do here', page: 'site-tour/' },
]);
const guideHref = (g) => (g.own ? g.href : href(g.page));
const guideAttrs = (g) => (g.own ? { target: '_blank', rel: 'noopener' } : {});

/** Where a group's own page is: the table of contents, showing only that group (site/contents/?group=<id>). */
export const groupHref = (id) => href(`contents/?group=${encodeURIComponent(id)}`);

/**
 * The All tools menu as plain data: one column per group, its sections, and one entry per tool or family of tabs
 * (a family lists its other tabs under it, so every page is two clicks from anywhere: All tools, then the page).
 */
export function menuOf(tools = TOOLS) {
  const listed = oneEntryPerFamily(tools);
  return GROUPS.map((g) => {
    const inGroup = listed.filter((t) => t.category === g.id);
    if (!inGroup.length) return null;
    return {
      ...g,
      count: tools.filter((t) => t.category === g.id).length, // pages, as the group's own page counts them
      sections: sectionsOf(g.id, inGroup).map((sec) => ({
        ...sec,
        tools: sec.tools.map((t) => ({ ...t, tabs: tabsOf(t.id, tools).filter((x) => !x.current) })),
      })),
    };
  }).filter(Boolean);
}

// "Most used" (Carl, 2026-12-20: "when i click all tools, i cant find anything"): the tools most people come for,
// first in the All tools menu and on Home, so a newcomer sees real tools before the long lists. Mana Station is
// here on purpose (Carl: "get the mana sponsor in a better place"). tests/shell.test.js checks each one is live.
export const POPULAR = Object.freeze(['portfolio', 'wallet-scanner', 'token-report-card', 'mana-sponsor', 'pay-links', 'koin-usd-price',
  'swap-links', 'allowances', 'wallet-history', 'token-launch', 'airdrop', 'health-board']);

/**
 * The tabs of the tool browser (the All tools menu and Home): "Most used" first, then one tab per group with its
 * sections. Each entry is a tool or a family of tabs, as menuOf lists them.
 */
export function browserTabs(tools = TOOLS) {
  const listed = oneEntryPerFamily(tools);
  const seen = new Set();
  const popular = POPULAR.map((id) => listed.find((t) => t.id === rootOf(id)))
    .filter((t) => t && !seen.has(t.id) && seen.add(t.id))
    .map((t) => ({ ...t, tabs: tabsOf(t.id, tools).filter((x) => !x.current) }));
  return [
    { id: 'popular', label: 'Most used', icon: '⭐', blurb: 'The tools most people come for. Start with one of these.', count: popular.length,
      sections: [{ id: 'popular', label: 'Most used', tools: popular }] },
    ...menuOf(tools),
  ];
}

/**
 * Tools for a search typed in the tool browser, best match first: plain words (search.js), the name, the tagline, the
 * family, the group and the section all count, plus any `extra` words per tool id (Home adds each tool's summary from tools.json).
 */
export function browserSearch(query, tools = TOOLS, extra = new Map()) {
  const where = new Map();
  for (const g of menuOf(tools)) {
    for (const sec of g.sections) {
      for (const t of sec.tools) for (const id of [t.id, ...t.tabs.map((x) => x.id)]) where.set(id, `${g.label} ${sec.label}`);
    }
  }
  return rankTools(query, tools, (t) => {
    const f = familyOf(t.id);
    return [f?.name, f?.tagline, where.get(t.id), extra.get(t.id)].filter(Boolean).join(' ');
  });
}

const SOON_LABELS = Object.freeze({ planned: 'Coming soon', building: 'Being built' });

function browserCard(t, soonLabel) {
  const body = [
    make('span', { class: 'tb-icon', 'aria-hidden': 'true', text: t.icon }),
    make('span', { class: 'tb-text' }, make('strong', { text: t.name }), make('span', { class: 'tb-tagline', text: t.tagline }),
      soonLabel ? make('span', { class: 'pill', text: soonLabel }) : null),
  ];
  const card = make('article', { class: `tb-card${soonLabel ? ' soon' : ''}`, 'data-id': t.id },
    soonLabel ? make('div', { class: 'tb-main' }, ...body) : make('a', { class: 'tb-main', href: t.href ?? pageHref(t) }, ...body));
  if (t.tabs?.length) {
    card.append(make('p', { class: 'tb-subtabs' }, make('span', { class: 'sr-only', text: 'Also: ' }),
      ...t.tabs.map((x) => make('a', { href: href(`${x.page}/`), text: x.label }))));
  }
  return card;
}

/**
 * The tool browser (Carl, 2026-12-20: "this UI and tools page needs a real overhaul"): group tabs down the side (a
 * row on phones), and the open group's tools as cards with their icon, name and one plain line. The All tools menu
 * shows it in the top bar; Home shows it with a search box and the tools still being built.
 *   start: the tab open first (a group id, or 'popular'); search: add a search box; soon: [{ id, name, icon,
 *   tagline, status }] for a "Coming soon" tab; hover: a mouse resting on a tab opens it (the menu); words: extra
 *   search words per tool id.
 */
export function toolBrowser({ start = 'popular', search = false, soon = [], hover = false, idPrefix = 'tb', words = new Map() } = {}) {
  const tabs = browserTabs();
  if (soon.length) {
    tabs.push({ id: 'soon', label: 'Coming soon', icon: '⏳', blurb: 'Being built now, or planned next.', count: soon.length,
      sections: [{ id: 'soon', label: 'Coming soon', tools: soon }] });
  }
  const root = make('div', { class: 'tool-browser' });
  const rail = make('div', { class: 'tb-tabs', role: 'tablist', 'aria-label': 'Groups of tools' });
  const panels = make('div', { class: 'tb-panels' });
  const buttons = [];
  for (const g of tabs) {
    const id = `${idPrefix}-${g.id}`;
    const button = make('button', { type: 'button', role: 'tab', class: 'tb-tab', id: `${id}-tab`, 'aria-controls': `${id}-panel`, 'data-tab': g.id },
      make('span', { class: 'tb-tab-icon', 'aria-hidden': 'true', text: g.icon }), make('span', { class: 'tb-tab-label', text: g.label }),
      make('span', { class: 'n', text: String(g.count) }));
    const panel = make('div', { role: 'tabpanel', class: 'tb-panel', id: `${id}-panel`, 'aria-labelledby': `${id}-tab`, 'data-tab': g.id },
      make('div', { class: 'tb-panel-head' },
        make('p', { class: 'tb-blurb' }, make('strong', { text: g.label }), ' ', make('span', { text: g.blurb ?? '' })),
        GROUPS.some((x) => x.id === g.id) ? make('a', { class: 'tb-group-link', href: groupHref(g.id), text: `Open the ${g.label} page →` }) : null),
      ...g.sections.flatMap((sec) => [
        g.sections.length > 1 ? make('h3', { class: 'tb-head', text: sec.label }) : null,
        make('div', { class: 'tb-grid' }, ...sec.tools.map((t) => browserCard(t, g.id === 'soon' ? (SOON_LABELS[t.status] ?? 'Coming soon') : null)))]));
    buttons.push(button);
    rail.append(button);
    panels.append(panel);
  }
  const show = (tabId) => {
    for (const b of buttons) {
      const on = b.dataset.tab === tabId;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const p of panels.children) p.hidden = p.dataset.tab !== tabId;
    root.dataset.open = tabId;
  };
  for (const b of buttons) {
    b.addEventListener('click', () => show(b.dataset.tab));
    if (hover) b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(b.dataset.tab); });
    b.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = buttons[(buttons.indexOf(b) + step + buttons.length) % buttons.length];
      show(next.dataset.tab);
      next.focus();
    });
  }
  show(tabs.some((g) => g.id === start) ? start : 'popular');
  const results = make('div', { class: 'tb-results', hidden: true });
  if (search) {
    const input = make('input', { type: 'search', id: 'hub-search', class: 'tb-find', placeholder: `Search all ${TOOLS.length} tools, or paste an address…`,
      'aria-label': 'Search every tool, or paste an address', autocomplete: 'off', spellcheck: 'false' });
    const count = make('p', { class: 'tb-count', id: 'hub-count', role: 'status' });
    const run = () => {
      const q = input.value.trim();
      root.classList.toggle('searching', q !== '');
      results.hidden = q === '';
      if (!q) { count.textContent = ''; results.replaceChildren(); return; }
      const shortcut = searchShortcut(q);
      const found = shortcut ? [] : browserSearch(q, TOOLS, words);
      const typed = q.toLowerCase().split(/\s+/).filter(Boolean);
      const soonFound = shortcut ? [] : soon.filter((t) => typed.every((w) => `${t.name} ${t.tagline} ${words.get(t.id) ?? ''}`.toLowerCase().includes(w)));
      if (shortcut) count.textContent = '';
      else if (found.length + soonFound.length === 0) count.textContent = 'No tool matches. Try fewer or other words, or clear the search.';
      else count.textContent = `${found.length} ${found.length === 1 ? 'tool matches' : 'tools match'}${soonFound.length ? `, plus ${soonFound.length} coming soon` : ''}.`;
      results.replaceChildren(make('div', { class: 'tb-grid' },
        ...(shortcut ? [browserCard(shortcut)] : []),
        ...found.map((t) => browserCard(t)),
        ...soonFound.map((t) => browserCard(t, SOON_LABELS[t.status] ?? 'Coming soon'))));
    };
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { input.value = ''; run(); }
      if (e.key === 'Enter') { const first = results.querySelector('a'); if (first) location.href = first.href; }
    });
    root.append(make('div', { class: 'tb-search', role: 'search' }, input, count));
    root.searchFor = (q) => { input.value = q; run(); };
  }
  root.append(results, make('div', { class: 'tb-wrap' }, rail, panels));
  return root;
}

function topBar(tool) {
  const start = make('div', { class: 'mega-start' },
    make('span', { class: 'site-menu-head', text: 'Start here' }),
    ...GUIDES.map((g) => make('a', { class: 'site-menu-link guide', href: guideHref(g), title: g.tagline, ...guideAttrs(g) },
      make('span', { 'aria-hidden': 'true', text: `${g.icon} ` }), g.name)),
    make('a', { class: 'site-menu-link', href: href('contents/') }, make('span', { 'aria-hidden': 'true', text: '📑 ' }), 'Table of contents'),
    ...OWN_SITES.filter((x) => x.id !== 'book').map((x) => make('a', { class: 'site-menu-link', href: x.href, target: '_blank', rel: 'noopener', title: x.tagline },
      make('span', { 'aria-hidden': 'true', text: `${x.icon} ` }), x.name)));
  // The menu opens on this page's own group (Home: "Most used"); a mouse resting on a group opens it.
  const own = tool ? (TOOLS.find((t) => t.id === rootOf(tool.id))?.category ?? tool.category) : 'popular';
  const browser = toolBrowser({ start: own, hover: true, idPrefix: 'menu' });
  // One menu instead of one per group (Carl, 2026-12-09: "the menu bar at the top is looking crowded").
  const menu = make('details', { class: 'site-menu mega' },
    make('summary', { text: 'All tools' }),
    make('div', { class: 'site-menu-panel mega-panel' }, start, browser));
  const toggle = make('button', { type: 'button', class: 'site-menu-toggle', 'aria-expanded': 'false', 'aria-label': 'Menu' }, '☰ Menu');
  const bar = make('nav', { class: 'site-bar', 'aria-label': 'Site' },
    make('div', { class: 'site-bar-inner' },
      make('a', { class: 'site-brand', href: href('./') }, make('span', { 'aria-hidden': 'true', text: '🧰' }), ' Koinos Tools'),
      toggle,
      make('div', { class: 'site-bar-main' }, make('div', { class: 'site-menus' }, menu), searchBox()),
      appButton(href('installable-app/')),
      make('div', { class: 'site-wallet', id: 'site-wallet' })));
  toggle.addEventListener('click', () => {
    const open = bar.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    for (const d of bar.querySelectorAll('details.site-menu')) d.open = open;
  });
  // only a person's click closes menus: a page pressing its own Run button after Connect must not
  document.addEventListener('click', (e) => { if (e.isTrusted && !bar.contains(e.target)) closeMenus(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // The focus goes back to what opened the menu, not to the top of the page.
    const open = document.activeElement?.closest?.('.site-bar details[open]') ?? null;
    closeMenus();
    open?.querySelector('summary')?.focus();
  });
  return bar;
}

function breadcrumb(tool) {
  const family = familyOf(tool.id);
  const category = family ? (TOOLS.find((t) => t.id === rootOf(tool.id))?.category ?? tool.category) : tool.category;
  const g = GROUPS.find((x) => x.id === category);
  return make('nav', { class: 'crumbs', 'aria-label': 'You are here' },
    make('a', { href: href('./') }, 'Home'), ' › ',
    make('a', { href: groupHref(category) }, g?.label ?? 'Tools'), ' › ',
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

// The tool gets the whole width and comes first. What it is, Why it matters and How to use it follow it as one
// "How it works" strip (Carl, 2026-12-21: pages "feel like a block explorer"), a tap away from the header. The page's
// HTML keeps its order (tests/tool-pages.test.js). A developer guide with nothing to press shows the strip first.
function toolFirst(main, tool, header) {
  const intro = main.querySelector(':scope > div.intro');
  if (!intro) return;
  const side = [intro];
  const how = [...main.querySelectorAll(':scope > h2')].find((h) => /^How to use it/.test(h.textContent.trim()));
  // The heading moves only with its steps. On a page whose steps are the tool itself (tabs), it stays above them.
  if (how) {
    const steps = [];
    let n = how.nextElementSibling;
    while (n && (n.matches('ol.steps, p.notice.safe, p.mana-line, div.afp-cta'))) { steps.push(n); n = n.nextElementSibling; }
    if (steps.some((x) => x.matches('ol.steps'))) side.push(how);
    side.push(...steps);
  }
  for (const n of main.querySelectorAll(':scope > div.afp-cta')) if (!side.includes(n)) side.push(n);
  const about = make('details', { class: 'about-box' },
    make('summary', { text: 'How it works' }));
  about.append(...side, ...[header?.querySelector('.facts')].filter(Boolean));
  // The other things there are to read (technical details, code) join it as one list of closed lines.
  const reading = [...main.querySelectorAll(':scope > details')].filter((d) => /^(Technical details|More details|For developers)/.test(d.querySelector('summary')?.textContent.trim() ?? ''));
  const aside = make('aside', { class: 'tool-side', id: 'how-it-works', 'aria-label': 'About this tool' }, about);
  const code = tool.category === 'developer' ? null : codeFold(main);
  for (const d of reading) d.remove(); // so they do not end up in the tool below
  const work = make('div', { class: 'tool-main' });
  work.append(...[...main.childNodes]);
  networkLast(work);
  // What an action costs in Mana, and that no key is ever asked for, stay right under the tool, never in a fold.
  const upfront = side.filter((n) => n.matches('p.mana-line, p.notice.safe'));
  const guide = tool.category === 'developer' && !work.querySelector('input, select, textarea, iframe, .kit-demo, button:not(.copy)');
  // Open when the words are the page: nothing to press on it, or a command to copy in the steps.
  about.open = guide || Boolean(about.querySelector('.code'));
  if (guide) work.append(...reading);
  else aside.append(...reading, ...[code].filter(Boolean));
  main.append(...(guide ? [aside, work] : [work, ...upfront, aside]));
  main.classList.add('with-side');
  if (!guide) header?.querySelector('.tagline')?.append(' ', howLink(aside));
}

// "How it works ↓" at the end of the tagline. A button, not a #link: the address may carry data after # (a gift link's key).
function howLink(aside) {
  const b = make('button', { type: 'button', class: 'how-link', text: 'How it works ↓' });
  b.addEventListener('click', () => {
    aside.querySelector('details').open = true;
    aside.scrollIntoView({ block: 'start', behavior: 'smooth' });
    aside.querySelector('summary').focus({ preventScroll: true });
  });
  return b;
}

// Most visitors do not write code: on every page outside Developers the "Code example" is one folded line at the end.
function codeFold(main) {
  const h = [...main.querySelectorAll(':scope > h2')].find((x) => /^Code example/.test(x.textContent.trim()));
  if (!h) return null;
  const parts = [];
  for (let n = h.nextElementSibling; n && !n.matches('h2, section, details, script'); n = n.nextElementSibling) parts.push(n);
  const fold = make('details', { class: 'code-fold' }, make('summary', { text: 'Code example' }));
  fold.append(...parts);
  h.remove();
  return fold;
}

// "Advanced: network" goes below the button people came for. Step cards of pages that sign keep theirs in place.
function networkLast(work) {
  for (const adv of work.querySelectorAll('details.advanced')) {
    if (adv.closest('.step-card') || !adv.querySelector('select[id*="network"]')) continue;
    const later = [];
    for (let n = adv.nextElementSibling; n; n = n.nextElementSibling) later.push(n);
    const last = later.filter((n) => n.matches('button, .row, .actions') || (n.matches('.form') && n.querySelector('button'))).pop();
    last?.after(adv);
  }
}

// An example answer beside the box (<... class="sample" data-until="results">) leaves once the page shows a real one.
function sampleUntilResult(main) {
  for (const sample of main.querySelectorAll('.sample[data-until]')) {
    const real = sample.dataset.until.split(' ').map((id) => document.getElementById(id)).filter(Boolean); // one id, or several
    if (!real.length) continue;
    const check = () => { sample.hidden = real.some((box) => !box.hidden); };
    for (const box of real) new MutationObserver(check).observe(box, { attributes: true, attributeFilter: ['hidden'] });
    check();
  }
}

function moreTools(tool) {
  const more = moreLikeThis(tool, 3);
  if (!more.length) return null;
  const g = GROUPS.find((x) => x.id === tool.category);
  return make('section', { class: 'more-tools', 'aria-label': 'More tools like this' },
    make('h2', { text: g?.more ?? 'More tools' }),
    make('div', { class: 'more-grid' }, ...more.map((t) => toolLink(t, 'more-card'))),
    make('p', {}, make('a', { href: groupHref(tool.category), text: `See everything in ${g?.label ?? 'this group'} →` })));
}

function siteFooter() {
  // In the same order as the All tools menu (its sections first), so the footer's first 7 are each group's main tools.
  const cols = GROUPS.map((g) => {
    const tools = sectionsOf(g.id, LISTED).flatMap((sec) => sec.tools);
    if (!tools.length) return null;
    return make('div', { class: 'site-foot-col' },
      make('h3', {}, make('span', { 'aria-hidden': 'true', text: `${g.icon} ` }), g.label),
      make('ul', {}, ...tools.slice(0, 7).map((t) => make('li', {}, make('a', { href: pageHref(t), text: t.name })))),
      tools.length > 7 ? make('a', { class: 'hint', href: groupHref(g.id), text: `All ${tools.length} →` }) : null);
  });
  cols.push(make('div', { class: 'site-foot-col' },
    make('h3', { text: '🧰 Koinos Tools' }),
    make('ul', {},
      make('li', {}, make('a', { href: href('./'), text: 'Home' })),
      ...GUIDES.map((g) => make('li', {}, make('a', { href: guideHref(g), text: g.name, ...guideAttrs(g) }))),
      make('li', {}, make('a', { href: href('contents/'), text: 'Table of contents' })),
      ...OWN_SITES.filter((x) => x.id !== 'book').map((x) => make('li', {}, make('a', { href: x.href, text: x.name, target: '_blank', rel: 'noopener' }))),
      make('li', {}, make('a', { href: 'https://github.com/bawcejawn/Koinos-Tools', text: 'Source code', target: '_blank', rel: 'noopener' }))),
    make('p', { class: 'hint', text: 'Free, open source, never asks for your keys.' })));
  return make('div', { class: 'site-foot' }, ...cols.filter(Boolean));
}

// Keyboard and screen readers: the first Tab on a page jumps past the menu, to the tool itself.
function skipLink(main) {
  const target = main.querySelector(':scope > .tool-main') ?? main;
  target.id ||= 'main-content';
  target.tabIndex = -1;
  const link = make('a', { class: 'skip-link', href: `#${target.id}` }, 'Skip to the tool');
  // Moves the focus only: the address may carry data after # (a gift link holds its key there), so it never changes.
  link.addEventListener('click', (e) => {
    e.preventDefault();
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  });
  return link;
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
  if (!document.body.classList.contains('book') && !document.body.classList.contains('book-page')) startApp();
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
  if (tool) document.body.dataset.group = tool.category;
  if (tool && main?.classList.contains('guide')) { toolFirst(main, tool, header); sampleUntilResult(main); }
  if (main) document.body.prepend(skipLink(main));
  const footer = document.querySelector('body > footer');
  if (tool && main) main.after(...[moreTools(tool)].filter(Boolean));
  if (footer) footer.prepend(siteFooter());
  if (main) watchWideTables(main);
  // Journeys (item 135): only pages opened as a journey step load the bar (never the book's own site).
  if (tool && new URLSearchParams(location.search).has('journey')) import('./journey-bar.js').then((m) => m.startJourneyBar(tool)).catch(() => {});
  // "Try an example" (upgrade pass): only pages with a box it can fill load it (never the book's own site).
  if (tool && document.querySelector('[data-example], [data-wallet-fill="koinos"][data-wallet-run]')) import('./try-example.js').then((m) => m.startTryExample()).catch(() => {});
  // Drag and drop onto every file box (upgrade pass).
  if (tool?.category === 'play') import('./play-bar.js').then((m) => m.startPlayBar(tool)).catch(() => {});
  if (tool && document.querySelector('input[type="file"]')) import('./drop-files.js').then((m) => m.startDropFiles()).catch(() => {});
  startRefLinks();
  document.body.classList.add('shell-ready');
}

if (typeof document !== 'undefined') startShell();
