import { sectionsOf } from './topics.js';
import { oneEntryPerFamily, rootOf } from './families.js';
// Shared by the hub page (in the browser) and the tests (in Node).
// Pure functions only: no network, no DOM.

// removed: taken off the site (Carl's call); kept on the roadmap so later numbers never move.
export const STATUSES = ['planned', 'building', 'live', 'removed'];
const SOON = (t) => t.status === 'planned' || t.status === 'building';
// Every tool the hub shows: live ones in their groups, the rest under Coming soon. Removed ones are left out.
// A live upgrade lives on the page of the tool it upgrades, so the hub shows no card of its own for it.
export const isLiveUpgrade = (t) => t.kind === 'upgrade' && t.status === 'live';
// An item with its own site (Pocket Signer) is in use there, so the hub never lists it as coming soon (2026-12-12).
export const ownSite = (t) => typeof t.site === 'string';
const onSite = (registry) => registry.tools.filter((t) => t.status !== 'removed' && !isLiveUpgrade(t) && !ownSite(t));
// upgrade: a numbered change to a tool we already have (names that tool in `upgrades`), so the hub
// never gets a second tool for the same job. guide: a plain-words how-to page.
export const KINDS = ['tool', 'standard', 'research', 'guide', 'upgrade'];
// Groups on the hub page, in the order they are shown. Each tool names one by its id;
// short is the word used in the README roadmap's Group column.
export const CATEGORIES = [
  { id: 'wallet', short: 'Wallet', name: 'Wallet safety and everyday use' },
  { id: 'create', short: 'Make your own', name: 'Make your own: tokens and contracts, no coding' },
  { id: 'developer', short: 'Developer', name: 'For developers' },
  { id: 'network', short: 'Network', name: 'Network, tokens and governance' },
  { id: 'trading', short: 'Trading', name: 'Trading and prices' },
  { id: 'play', short: 'Play', name: 'Games and daily fun, free to play' },
];
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// Returns a list of problems. An empty list means the registry is valid.
export function validateRegistry(registry) {
  const problems = [];
  if (!registry || !Array.isArray(registry.tools)) {
    return ['registry must have a "tools" array'];
  }
  const tip = registry.donate?.koinos;
  if (tip !== undefined && tip !== null && (typeof tip !== 'string' || !KOINOS_ADDRESS.test(tip))) {
    problems.push('donate.koinos must be null or a Koinos address (it starts with 1)');
  }
  const seenIds = new Set();
  const seenNumbers = new Set();
  // buildOrder (Carl, 2026-12-09): what to build next, in his order, without moving any number.
  if (registry.buildOrder !== undefined) {
    if (!Array.isArray(registry.buildOrder)) {
      problems.push('buildOrder must be a list of tool ids');
    } else {
      const seen = new Set();
      for (const id of registry.buildOrder) {
        const t = registry.tools.find((x) => x?.id === id);
        if (!t) problems.push(`buildOrder names "${id}", which is not on the list`);
        else if (t.status === 'removed') problems.push(`buildOrder names "${id}", which was removed`);
        if (seen.has(id)) problems.push(`buildOrder names "${id}" twice`);
        seen.add(id);
      }
    }
  }
  registry.tools.forEach((tool, index) => {
    const where = `tools[${index}]`;
    if (!tool || typeof tool !== 'object') {
      problems.push(`${where} must be an object`);
      return;
    }
    if (typeof tool.id !== 'string' || !ID_PATTERN.test(tool.id)) {
      problems.push(`${where}.id must be lowercase words joined by dashes`);
    } else if (seenIds.has(tool.id)) {
      problems.push(`${where}.id "${tool.id}" is used twice`);
    } else {
      seenIds.add(tool.id);
    }
    if (!Number.isInteger(tool.number) || tool.number < 1) {
      problems.push(`${where}.number must be a positive whole number`);
    } else if (seenNumbers.has(tool.number)) {
      problems.push(`${where}.number ${tool.number} is used twice`);
    } else {
      seenNumbers.add(tool.number);
    }
    for (const field of ['name', 'summary', 'tagline']) {
      if (typeof tool[field] !== 'string' || tool[field].trim() === '') {
        problems.push(`${where}.${field} must be non-empty text`);
      }
    }
    if (typeof tool.icon !== 'string' || !/^\p{Extended_Pictographic}\uFE0F?$/u.test(tool.icon)) {
      problems.push(`${where}.icon must be one emoji`);
    }
    if (typeof tool.tagline === 'string' && tool.tagline.length > 70) {
      problems.push(`${where}.tagline must be at most 70 characters (it is one short line)`);
    }
    if (!KINDS.includes(tool.kind)) {
      problems.push(`${where}.kind must be one of ${KINDS.join(', ')}`);
    }
    if (!CATEGORIES.some((c) => c.id === tool.category)) {
      problems.push(`${where}.category must be one of ${CATEGORIES.map((c) => c.id).join(', ')}`);
    }
    if (!STATUSES.includes(tool.status)) {
      problems.push(`${where}.status must be one of ${STATUSES.join(', ')}`);
    }
    if (tool.page !== null && (typeof tool.page !== 'string' || !ID_PATTERN.test(tool.page))) {
      problems.push(`${where}.page must be null or a folder name under site/`);
    }
    if (tool.status === 'removed' && tool.page !== null) {
      problems.push(`${where} is removed, so its page must be null`);
    }
    if (tool.status === 'live' && !tool.page) {
      problems.push(`${where} is live, so it needs a page`);
    }
    if (tool.site !== undefined && (typeof tool.site !== 'string' || !/^https:\/\/[a-z0-9.-]+\/$/.test(tool.site) || tool.status === 'removed' || tool.page !== null)) {
      problems.push(`${where}.site must be the https:// address of its own site (ending in /), on an item with no page here`);
    }
    if (tool.parked !== undefined && (typeof tool.parked !== 'string' || tool.parked.trim() === '' || tool.status === 'live')) {
      problems.push(`${where}.parked must be a short reason, and only on an item that is not live`);
    }
    if ((tool.kind === 'upgrade') !== (tool.upgrades !== undefined)) {
      problems.push(`${where}: an upgrade names the tool it upgrades in "upgrades", and only an upgrade has that field`);
    }
  });
  // An upgrade names a tool that is not itself an upgrade, and once live it uses that tool's page.
  for (const tool of registry.tools.filter((t) => t?.kind === 'upgrade' && t.upgrades !== undefined)) {
    const target = registry.tools.find((t) => t?.id === tool.upgrades);
    // A removed upgrade may name a removed tool (event alerts, taken off the site with its upgrades on 2026-12-16).
    if (!target || target.kind === 'upgrade' || (target.status === 'removed' && tool.status !== 'removed')) {
      problems.push(`${tool.id} upgrades "${tool.upgrades}", which must be a tool on the list (not an upgrade, not removed)`);
    } else if (tool.status === 'live' && tool.page !== target.page) {
      problems.push(`${tool.id} is a live upgrade, so its page must be the page of ${target.id} (${target.page})`);
    }
  }
  return problems;
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const STATUS_LABELS = { planned: 'Planned', building: 'Being built', live: 'Live', removed: 'Removed' };

// ---- Hub page (site/index.html) ----
// Each tool is shown once, in its group. A search box and jump links sit on top, so the page
// stays easy to use with 100+ tools. Status is a small badge on the card, not its own section.

const KIND_BADGES = { standard: 'Standard', research: 'Research', guide: 'Guide', upgrade: 'Upgrade' };
const SOON_LABELS = { planned: 'Coming soon', building: 'Being built' };

// The words a search looks in: name, summary, group and kind. Lowercase.
export function searchText(tool) {
  const group = CATEGORIES.find((c) => c.id === tool.category);
  return [tool.name, tool.tagline, tool.summary, group?.name, group?.short, tool.kind].filter(Boolean).join(' ').toLowerCase();
}

// True when every word typed appears somewhere in the tool's search text. Empty search = all.
export function matchesQuery(tool, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const text = searchText(tool);
  return words.every((word) => text.includes(word));
}

// Order inside a group: ready tools first, then A to Z by name.
export function hubOrder(tools) {
  return [...tools].sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live')
    || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

function usedGroups(registry) {
  return CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id));
}

// Returns the HTML for one tool card: icon, name and one short line. The whole card is the link.
// All text is escaped.
export function renderCard(tool) {
  const title = escapeHtml(tool.name);
  const live = tool.status === 'live' && tool.page;
  const href = tool.page ? `./${escapeHtml(tool.page)}/` : '';
  const badges = [
    KIND_BADGES[tool.kind] ? `<span class="pill">${KIND_BADGES[tool.kind]}</span>` : '',
    tool.tabs > 1 ? `<span class="pill">${Number(tool.tabs)} tabs</span>` : '',
    SOON_LABELS[tool.status] ? `<span class="pill pill-${escapeHtml(tool.status)}">${SOON_LABELS[tool.status]}</span>` : '',
  ].filter(Boolean).join(' ');
  return [
    `<article class="card tool-card status-${escapeHtml(tool.status)}" data-id="${escapeHtml(tool.id)}">`,
    `<span class="tool-icon" aria-hidden="true">${escapeHtml(tool.icon ?? '')}</span>`,
    '<div class="card-body">',
    `<h3>${live ? `<a href="${href}">${title}</a>` : title}</h3>`,
    `<p>${escapeHtml(tool.tagline ?? tool.summary)}</p>`,
    badges ? `<p class="meta">${badges}</p>` : '',
    '</div>',
    live ? '<span class="go" aria-hidden="true">→</span>' : '',
    '</article>',
  ].join('');
}

export function renderCards(registry) {
  return registry.tools.map(renderCard).join('\n');
}

function liveIn(registry, categoryId) {
  // tools that work together show as one card for their page of tabs (site/assets/families.js)
  return hubOrder(oneEntryPerFamily(registry.tools.filter((t) => t.status === 'live' && !isLiveUpgrade(t))).filter((t) => t.category === categoryId));
}

// One section per group that has live tools, in CATEGORIES order, then one folded "Coming soon"
// section for everything not live yet. Every tool appears exactly once.
// A group's cards, under section headings (site/assets/topics.js) when it has more than one section.
function renderSections(categoryId, tools) {
  const sections = sectionsOf(categoryId, tools);
  if (sections.length < 2) return `<div class="cards">${tools.map(renderCard).join('\n')}</div>`;
  return sections.map((s) => [
    `<div class="hub-topic-block" data-topic="${escapeHtml(s.id)}">`,
    `<h3 class="hub-topic">${escapeHtml(s.label)}</h3>`,
    `<div class="cards">${s.tools.map(renderCard).join('\n')}</div>`,
    '</div>',
  ].join('')).join('\n');
}

export function renderGroups(registry) {
  const groups = CATEGORIES.filter((c) => liveIn(registry, c.id).length > 0).map((category) => {
    const tools = liveIn(registry, category.id);
    return [
      `<section class="group" id="group-${escapeHtml(category.id)}" data-group="${escapeHtml(category.id)}">`,
      `<h2>${escapeHtml(category.name)} <span class="count">${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}</span></h2>`,
      renderSections(category.id, tools),
      '</section>',
    ].join('');
  });
  const soon = hubOrder(registry.tools.filter((t) => SOON(t) && !ownSite(t)));
  if (soon.length > 0) {
    groups.push([
      '<section class="group soon" id="group-soon" data-group="soon">',
      `<h2>Coming soon <span class="count">${soon.length} ${soon.length === 1 ? 'tool' : 'tools'}</span></h2>`,
      `<details><summary>Show what is being built next</summary>`,
      `<div class="cards">${soon.map(renderCard).join('\n')}</div>`,
      '</details></section>',
    ].join(''));
  }
  return groups.join('\n');
}

// Search box, one jump link per group, and a live count of what is shown.
export function renderToolbar(registry) {
  const links = usedGroups(registry).filter((c) => liveIn(registry, c.id).length > 0).map((c) => {
    const n = liveIn(registry, c.id).length;
    return `<a class="chip" href="#group-${escapeHtml(c.id)}" data-jump="${escapeHtml(c.id)}">${escapeHtml(c.short)} <span class="n">${n}</span></a>`;
  });
  return [
    '<div class="hub-bar">',
    '<label class="sr-only" for="hub-search">Search the tools</label>',
    `<input type="search" id="hub-search" placeholder="Search, e.g. wallet, token, price, mana" autocomplete="off">`,
    `<nav class="jump" aria-label="Jump to a group">${links.join('')}</nav>`,
    '</div>',
    `<p class="hub-count" id="hub-count" aria-live="polite">${hubCountText(onSite(registry).length, onSite(registry).length)}</p>`,
  ].join('');
}

// The hub's headline count (UX fix 29): tools you can use now, what is being built next, and what is saved for later.
// Carl, 2026-12-10: "make sure tools live and # coming are most accurate". Carl, 2026-12-11: he picked 16 items to
// build next and saved the rest for later, so "coming next" counts only items that are not parked, and parked items
// are counted on their own. Live upgrades are changes to a tool we have, never counted as a tool.
export function toolTotals(registry) {
  const tools = onSite(registry);
  const live = tools.filter((t) => t.status === 'live').length;
  const notLive = tools.filter((t) => t.status !== 'live');
  const coming = notLive.filter((t) => !t.parked).length;
  const later = notLive.filter((t) => t.parked).length;
  return { live, coming, later };
}
export function totalsText({ live, coming, later = 0 }) {
  const parts = [coming > 0 ? `${coming} coming next` : '', later > 0 ? `${later} saved for later` : ''].filter(Boolean);
  return parts.length ? `🧰 ${live} tools live, ${parts.join(', ')}` : `🧰 ${live} tools live`;
}

export function hubCountText(shown, total) {
  if (shown === total) return `Showing all ${total} tools.`;
  if (shown === 0) return 'No tools match. Try another word, or clear the search.';
  return `Showing ${shown} of ${total} tools.`;
}

// The whole tool list on the hub.
export function renderHub(registry) {
  return renderToolbar(registry) + renderGroups(registry);
}

// What a search shows: the tool ids that match, and per group how many match.
export function filterHub(registry, query) {
  const found = onSite(registry).filter((t) => matchesQuery(t, query));
  // a search that finds a tab, or the family's own name, shows the family's card
  const families = oneEntryPerFamily(registry.tools.filter((t) => t.status === 'live' && !isLiveUpgrade(t)))
    .filter((t) => t.family && matchesQuery(t, query));
  const ids = new Set([...found.flatMap((t) => (t.status === 'live' ? [t.id, rootOf(t.id)] : [t.id])), ...families.map((t) => t.id)]);
  const groups = Object.fromEntries(usedGroups(registry).map((c) => [c.id,
    liveIn(registry, c.id).filter((t) => ids.has(t.id)).length]));
  groups.soon = registry.tools.filter((t) => SOON(t) && ids.has(t.id)).length;
  // The count is of tools, like the "94 tools live" at the top of Home (it counted cards before, one per family of
  // tabs, so Home said 94 and 85 at once). A family's card shows for a search that finds any of its tabs.
  return { ids, groups, text: hubCountText(found.length, onSite(registry).length) };
}

// ---- Roadmap rendering (kept for the README checks and tests; the page was removed 2026-12-12) ----

// The items of buildOrder that are not live yet, in that order (empty without a buildOrder).
export function upNext(registry) {
  return (registry.buildOrder ?? [])
    .map((id) => registry.tools.find((t) => t.id === id))
    .filter((t) => t && SOON(t));
}

// Counts by status, and the next item to build: the first of buildOrder not live yet; without
// one, the first item being built, or else the first planned one. next is null once everything is live.
export function roadmapSummary(registry) {
  const tools = registry.tools;
  const count = (status) => tools.filter((t) => t.status === status).length;
  const next = upNext(registry)[0] ?? tools.find((t) => t.status === 'building') ?? tools.find((t) => t.status === 'planned') ?? null;
  return { total: tools.length - count('removed'), live: count('live'), building: count('building'), planned: count('planned'), removed: count('removed'), next };
}

const KIND_LABELS = { tool: 'Tool', standard: 'Standard', research: 'Research', guide: 'Guide', upgrade: 'Upgrade' };

function groupOf(tool) {
  return CATEGORIES.find((c) => c.id === tool.category);
}

// One step of the timeline. step is the position in build order, from 1.
export function renderRoadmapStep(tool, step) {
  const group = groupOf(tool);
  const title = escapeHtml(tool.name);
  const heading = tool.status === 'live' && tool.page
    ? `<a href="../${escapeHtml(tool.page)}/">${title}</a>`
    : title;
  return [
    `<li class="step status-${escapeHtml(tool.status)}" data-id="${escapeHtml(tool.id)}">`,
    `<span class="dot" aria-hidden="true">${step}</span>`,
    '<div class="step-body">',
    `<p class="meta"><span class="pill pill-${escapeHtml(tool.status)}">${escapeHtml(STATUS_LABELS[tool.status] ?? tool.status)}</span>`,
    ` <span class="tag">${escapeHtml(group?.short ?? tool.category)}</span>`,
    ` <span class="tag">${escapeHtml(KIND_LABELS[tool.kind] ?? tool.kind)}</span></p>`,
    `<h3><span class="sr-only">Step ${step}: </span>${heading}</h3>`,
    `<p>${escapeHtml(tool.summary)}</p>`,
    '</div>',
    '</li>',
  ].join('');
}

// The whole roadmap: progress, next up, group filter buttons, and the timeline in build order.
// All text is escaped.
export function renderRoadmap(registry) {
  const s = roadmapSummary(registry);
  const nextLine = s.next
    ? `<p class="next"><strong>Next up:</strong> ${escapeHtml(s.next.name)}</p>`
    : '<p class="next"><strong>Everything on the list is live.</strong></p>';
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id));
  const filters = [
    '<div class="filters" role="group" aria-label="Show one group">',
    '<button type="button" class="chip" data-filter="all" aria-pressed="true">All</button>',
    ...used.map((c) => {
      const n = registry.tools.filter((t) => t.category === c.id).length;
      return `<button type="button" class="chip" data-filter="${escapeHtml(c.id)}" aria-pressed="false" title="${escapeHtml(c.name)}">${escapeHtml(c.short)} <span class="n">${n}</span></button>`;
    }),
    '</div>',
  ].join('');
  return [
    '<section class="progress-box">',
    `<p class="big">${s.live} of ${s.total} live</p>`,
    `<progress max="${s.total}" value="${s.live}" aria-label="${s.live} of ${s.total} items are live">${s.live} of ${s.total}</progress>`,
    `<p class="counts"><span class="pill pill-live">Live ${s.live}</span>${s.building ? ` <span class="pill pill-building">Being built ${s.building}</span>` : ''} <span class="pill pill-planned">Planned ${s.planned}</span>${s.removed ? ` <span class="pill pill-removed">Removed ${s.removed}</span>` : ''}</p>`,
    nextLine,
    '</section>',
    renderUpNext(registry),
    filters,
    `<ol class="timeline">${registry.tools.map((t, i) => renderRoadmapStep(t, i + 1)).join('\n')}</ol>`,
  ].join('\n');
}

// What gets built next, in Carl's order, folded so the page stays short. Numbers are the roadmap numbers.
export function renderUpNext(registry) {
  const list = upNext(registry);
  if (!list.length) return '';
  return [
    '<details class="up-next">',
    `<summary>Build order: the next ${list.length}</summary>`,
    '<ol>',
    ...list.map((t) => {
      // An upgrade says which tool it becomes part of, so nobody reads it as one more separate tool.
      const base = t.kind === 'upgrade' ? registry.tools.find((x) => x.id === t.upgrades) : null;
      const part = base ? ` <span class="part-of">part of ${escapeHtml(base.name)}</span>` : '';
      const pill = t.status === 'building' ? ' <span class="pill pill-building">Being built</span>'
        : t.parked ? ' <span class="pill pill-parked">Parked</span>' : '';
      return `<li data-next="${escapeHtml(t.id)}">${escapeHtml(t.icon)} ${escapeHtml(t.name)} <span class="tag">#${escapeHtml(t.number)}</span>${part}${pill}</li>`;
    }),
    '</ol>',
    '</details>',
  ].join('');
}

// Which steps stay visible when one group is picked ('all' shows every step).
export function visibleIds(registry, filter) {
  return registry.tools.filter((t) => filter === 'all' || t.category === filter).map((t) => t.id);
}
