import { KOINOS_ADDRESS, filterHub, renderHub, toolTotals, totalsText, validateRegistry } from './registry.js';
import { copyButton } from './copy.js';
import { GROUPS, groupHref } from './shell.js';
import { sectionsOf } from './topics.js';
import { oneEntryPerFamily } from './families.js';

// "Browse by group" (Carl, 2026-12-09: less clutter, every tool two clicks away): one card per group with its
// sections; a section opens the group's own page at that section. Text only.
export function groupCards(registry) {
  const live = oneEntryPerFamily(registry.tools.filter((t) => t.status === 'live' && t.page && !(t.kind === 'upgrade')));
  return GROUPS.map((g) => ({ ...g, sections: sectionsOf(g.id, live), count: live.filter((t) => t.category === g.id).length }))
    .filter((g) => g.count > 0);
}

function drawGroupCards(registry) {
  const box = document.getElementById('group-cards');
  if (!box) return;
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) { if (k === 'text') n.textContent = v; else n.setAttribute(k, v); }
    n.append(...kids);
    return n;
  };
  box.replaceChildren(...groupCards(registry).map((g) => el('article', { class: 'group-card', 'data-group': g.id },
    el('a', { class: 'group-card-head', href: groupHref(g.id) },
      el('span', { class: 'tool-icon', 'aria-hidden': 'true', text: g.icon }),
      el('span', {}, el('strong', { text: g.label }), el('span', { class: 'sub', text: g.blurb ?? '' })),
      el('span', { class: 'go', text: `${g.count} →` })),
    el('p', { class: 'group-card-sections' }, ...g.sections.map((s) => el('a', { href: `${groupHref(g.id)}#sec-${g.id}-${s.id}`, text: s.label }))))));
}

const target = document.getElementById('tools');

// Show only the cards that match the search, hide groups with no match, update the count.
function applySearch(registry, query) {
  const { ids, groups, text } = filterHub(registry, query);
  // Every tool's card waits folded until a search (or a click) opens it, so the home page stays short.
  const fold = document.getElementById('all-tools-fold');
  if (fold && String(query).trim() !== '') fold.open = true;
  for (const card of target.querySelectorAll('.tool-card')) card.hidden = !ids.has(card.dataset.id);
  for (const block of target.querySelectorAll('.hub-topic-block')) block.hidden = !block.querySelector('.tool-card:not([hidden])');
  for (const group of target.querySelectorAll('.group')) group.hidden = groups[group.dataset.group] === 0;
  for (const link of target.querySelectorAll('[data-jump]')) {
    link.hidden = groups[link.dataset.jump] === 0;
    link.querySelector('.n').textContent = String(groups[link.dataset.jump]);
  }
  document.getElementById('hub-count').textContent = text;
  // A search that finds a tool still being built opens the folded "Coming soon" list.
  const soon = target.querySelector('#group-soon details');
  if (soon && String(query).trim() !== '') soon.open = groups.soon > 0;
}

// "Support this project": the Koinos tip address from tools.json, as text, with a Copy button.
function showTipAddress(address) {
  if (typeof address !== 'string' || !KOINOS_ADDRESS.test(address)) return;
  const box = document.getElementById('donate');
  const code = document.createElement('code');
  code.className = 'addr';
  code.textContent = address;
  const label = document.createElement('p');
  label.textContent = 'Koinos address for tips (KOIN or any Koinos token):';
  const row = document.createElement('p');
  row.className = 'tip-row';
  row.append(code, ' ', copyButton(address, 'Copy address', 'copy'));
  // One tap to tip in Kondor: the tip jar page with this address (it checks the address and shows a preview).
  const tip = document.createElement('a');
  tip.className = 'button';
  tip.href = `./tip-jar/?to=${encodeURIComponent(address)}&title=${encodeURIComponent('Support Koinos Tools')}&amounts=5,25,100`;
  tip.textContent = '🫙 Send a tip';
  const tipRow = document.createElement('p');
  tipRow.className = 'actions';
  tipRow.append(tip);
  box.replaceChildren(label, row, tipRow);
}

try {
  const response = await fetch('./tools.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const registry = await response.json();
  const problems = validateRegistry(registry);
  if (problems.length > 0) throw new Error(problems.join('; '));
  // renderHub escapes every piece of text from tools.json.
  target.innerHTML = renderHub(registry);
  // The cards of every tool go into a fold under the search bar (Carl, 2026-12-09: the home page felt crowded).
  const fold = document.createElement('details');
  fold.id = 'all-tools-fold';
  fold.className = 'all-tools-fold';
  const summary = document.createElement('summary');
  summary.textContent = 'Show every tool as cards';
  fold.append(summary, ...target.querySelectorAll(':scope > .group'));
  target.append(fold);
  for (const a of target.querySelectorAll('[data-jump]')) a.addEventListener('click', () => { fold.open = true; });
  drawGroupCards(registry);
  showTipAddress(registry.donate?.koinos);
  const totals = document.getElementById('hub-totals');
  totals.textContent = totalsText(toolTotals(registry));
  totals.hidden = false;
  const search = document.getElementById('hub-search');
  search.addEventListener('input', () => applySearch(registry, search.value));
  // A search can also come in the link: ...?q=mana
  const q = new URLSearchParams(location.search).get('q');
  if (q) { search.value = q; applySearch(registry, q); }
} catch (error) {
  target.textContent = `Could not load the tool list (${error.message}).`;
}
