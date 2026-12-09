import { KOINOS_ADDRESS, filterHub, renderHub, toolTotals, totalsText, validateRegistry } from './registry.js';
import { copyButton } from './copy.js';

const target = document.getElementById('tools');

// Show only the cards that match the search, hide groups with no match, update the count.
function applySearch(registry, query) {
  const { ids, groups, text } = filterHub(registry, query);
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
