// Shared by the hub page (in the browser) and the tests (in Node).
// Pure functions only: no network, no DOM.

export const STATUSES = ['planned', 'building', 'live'];
export const KINDS = ['tool', 'standard', 'research'];
// Groups on the hub page, in the order they are shown. Each tool names one by its id;
// short is the word used in the README roadmap's Group column.
export const CATEGORIES = [
  { id: 'wallet', short: 'Wallet', name: 'Wallet safety and everyday use' },
  { id: 'developer', short: 'Developer', name: 'For developers' },
  { id: 'network', short: 'Network', name: 'Network, tokens and governance' },
  { id: 'trading', short: 'Trading', name: 'Trading and prices' },
  { id: 'create', short: 'Create', name: 'Create and launch' },
];
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Returns a list of problems. An empty list means the registry is valid.
export function validateRegistry(registry) {
  const problems = [];
  if (!registry || !Array.isArray(registry.tools)) {
    return ['registry must have a "tools" array'];
  }
  const seenIds = new Set();
  const seenNumbers = new Set();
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
    for (const field of ['name', 'summary']) {
      if (typeof tool[field] !== 'string' || tool[field].trim() === '') {
        problems.push(`${where}.${field} must be non-empty text`);
      }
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
    if (tool.status === 'live' && !tool.page) {
      problems.push(`${where} is live, so it needs a page`);
    }
  });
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

const STATUS_LABELS = { planned: 'Planned', building: 'Being built', live: 'Live' };

// Returns the HTML for one card. All text is escaped.
export function renderCard(tool) {
  const title = escapeHtml(tool.name);
  const heading = tool.page
    ? `<a href="./${escapeHtml(tool.page)}/">${title}</a>`
    : title;
  return [
    `<article class="card status-${escapeHtml(tool.status)}">`,
    `<p class="meta"><span class="kind">${escapeHtml(tool.kind)}</span>`,
    ` <span class="status">${escapeHtml(STATUS_LABELS[tool.status] ?? tool.status)}</span></p>`,
    `<h3>${heading}</h3>`,
    `<p>${escapeHtml(tool.summary)}</p>`,
    '</article>',
  ].join('');
}

export function renderCards(registry) {
  return registry.tools.map(renderCard).join('\n');
}

// The hub page: one section per category that has tools, in CATEGORIES order.
// Inside a group, tools keep their build order. All text is escaped.
export function renderGroups(registry) {
  return CATEGORIES.map((category) => {
    const tools = registry.tools.filter((t) => t.category === category.id);
    if (tools.length === 0) return '';
    const live = tools.filter((t) => t.status === 'live').length;
    return [
      `<section class="group" id="group-${escapeHtml(category.id)}">`,
      `<h2>${escapeHtml(category.name)} <span class="count">${live} live of ${tools.length}</span></h2>`,
      `<div class="cards">${tools.map(renderCard).join('\n')}</div>`,
      '</section>',
    ].join('');
  }).filter(Boolean).join('\n');
}

// "Ready to use now": every live tool, as a big card with an Open button, shown first on the hub
// so finished tools are easy to find. Build order. All text is escaped.
export function renderFeatured(registry) {
  const live = registry.tools.filter((t) => t.status === 'live' && t.page);
  if (live.length === 0) return '';
  const cards = live.map((tool) => {
    const group = CATEGORIES.find((c) => c.id === tool.category);
    return [
      `<article class="card featured-card" data-id="${escapeHtml(tool.id)}">`,
      `<p class="meta"><span class="kind">${escapeHtml(group ? group.name : tool.kind)}</span></p>`,
      `<h3><a href="./${escapeHtml(tool.page)}/">${escapeHtml(tool.name)}</a></h3>`,
      `<p>${escapeHtml(tool.summary)}</p>`,
      `<p class="open"><a class="button" href="./${escapeHtml(tool.page)}/">Open ${escapeHtml(tool.name)} →</a></p>`,
      '</article>',
    ].join('');
  });
  return [
    '<section class="featured" id="ready">',
    `<h2>Ready to use now <span class="count">${live.length} tools</span></h2>`,
    `<div class="cards">${cards.join('\n')}</div>`,
    '</section>',
  ].join('');
}

// ---- Roadmap page (site/roadmap/) ----

// Counts by status, and the next item to build: the first one being built, or else the
// first planned one, in build order. next is null once everything is live.
export function roadmapSummary(registry) {
  const tools = registry.tools;
  const count = (status) => tools.filter((t) => t.status === status).length;
  const next = tools.find((t) => t.status === 'building') ?? tools.find((t) => t.status === 'planned') ?? null;
  return { total: tools.length, live: count('live'), building: count('building'), planned: count('planned'), next };
}

const KIND_LABELS = { tool: 'Tool', standard: 'Standard', research: 'Research' };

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
    `<p class="counts"><span class="pill pill-live">Live ${s.live}</span> <span class="pill pill-building">Being built ${s.building}</span> <span class="pill pill-planned">Planned ${s.planned}</span></p>`,
    nextLine,
    '</section>',
    filters,
    `<ol class="timeline">${registry.tools.map((t, i) => renderRoadmapStep(t, i + 1)).join('\n')}</ol>`,
  ].join('\n');
}

// Which steps stay visible when one group is picked ('all' shows every step).
export function visibleIds(registry, filter) {
  return registry.tools.filter((t) => filter === 'all' || t.category === filter).map((t) => t.id);
}
