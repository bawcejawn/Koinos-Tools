import { filterHub, renderHub, validateRegistry } from './registry.js';

const target = document.getElementById('tools');

// Show only the cards that match the search, hide groups with no match, update the count.
function applySearch(registry, query) {
  const { ids, groups, text } = filterHub(registry, query);
  for (const card of target.querySelectorAll('.tool-card')) card.hidden = !ids.has(card.dataset.id);
  for (const group of target.querySelectorAll('.group')) group.hidden = groups[group.dataset.group] === 0;
  for (const link of target.querySelectorAll('[data-jump]')) {
    link.hidden = groups[link.dataset.jump] === 0;
    link.querySelector('.n').textContent = String(groups[link.dataset.jump]);
  }
  document.getElementById('hub-count').textContent = text;
  // A search that finds a tool still being built opens the folded "Coming soon" list.
  const soon = target.querySelector('#group-soon details');
  if (soon) soon.open = String(query).trim() !== '' && groups.soon > 0;
}

try {
  const response = await fetch('./tools.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const registry = await response.json();
  const problems = validateRegistry(registry);
  if (problems.length > 0) throw new Error(problems.join('; '));
  // renderHub escapes every piece of text from tools.json.
  target.innerHTML = renderHub(registry);
  const search = document.getElementById('hub-search');
  search.addEventListener('input', () => applySearch(registry, search.value));
  // A search can also come in the link: ...?q=mana
  const q = new URLSearchParams(location.search).get('q');
  if (q) { search.value = q; applySearch(registry, q); }
} catch (error) {
  target.textContent = `Could not load the tool list (${error.message}).`;
}
