import { KOINOS_ADDRESS, comingSoon, searchText, validateRegistry } from './registry.js';
import { copyButton } from './copy.js';
import { searchPanel } from './shell.js';

// "Find a tool" on Home (Carl, 2026-12-26): the category tiles are in the HTML (scripts/site-look.js counts them). A search
// swaps them for the tools that fit, tools still being built included. Text only.
const input = document.getElementById('hub-search');
const results = document.getElementById('hub-results');
const extra = { soon: [], words: new Map() }; // filled once tools.json is read

function search() {
  const on = input.value.trim() !== '';
  const found = on ? searchPanel(input.value, extra) : { say: '', cards: [] };
  document.getElementById('categories').hidden = on;
  results.hidden = !on;
  results.replaceChildren(...found.cards);
  document.getElementById('hub-count').textContent = found.say;
}
input.addEventListener('input', search);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { input.value = ''; search(); }
  if (e.key === 'Enter') { const first = results.querySelector('a'); if (first) location.href = first.href; }
});
// A search can also come in the link: ...?q=mana
const asked = new URLSearchParams(location.search).get('q');
if (asked) input.value = asked;
if (input.value) search();

// "Support this project": the Koinos tip address from tools.json, as text, with a Copy button.
function showTipAddress(address) {
  if (typeof address !== 'string' || !KOINOS_ADDRESS.test(address)) return;
  const box = document.getElementById('donate');
  const code = document.createElement('code');
  code.className = 'addr';
  code.textContent = address;
  const label = document.createElement('p');
  label.textContent = 'Koinos address for tips (KOIN or any Koinos token)';
  const row = document.createElement('p');
  row.className = 'tip-row';
  row.append(code, ' ', copyButton(address, 'Copy address', 'copy'));
  // One tap to tip in Kondor: the tip jar page with this address (it checks the address and shows a preview).
  const tip = document.createElement('a');
  tip.className = 'button';
  tip.href = `./tip-jar/?to=${encodeURIComponent(address)}&title=${encodeURIComponent('Support Koinos Tools')}&amounts=5,25,100`;
  tip.textContent = 'Send a tip';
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
  extra.soon = comingSoon(registry);
  extra.words = new Map(registry.tools.map((t) => [t.id, searchText(t)]));
  if (input.value) search();
  showTipAddress(registry.donate?.koinos);
} catch {
  // The search still finds every live tool (site-map.js is built into the site) when tools.json does not load.
}
