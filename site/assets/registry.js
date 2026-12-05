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
