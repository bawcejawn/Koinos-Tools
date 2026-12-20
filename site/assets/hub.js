import { KOINOS_ADDRESS, comingSoon, searchText, toolTotals, totalsText, validateRegistry } from './registry.js';
import { copyButton } from './copy.js';
import { toolBrowser } from './shell.js';

// "Every tool" on Home (Carl, 2026-12-20: "the only tools i even know exist are the what do you want to do"): the same
// tool browser as the All tools menu, always open, with a search box and the tools still being built. Text only.
const target = document.getElementById('tool-browser');

function drawBrowser(soon = [], words = new Map()) {
  const browser = toolBrowser({ search: true, soon, words, idPrefix: 'home' });
  target.replaceChildren(browser);
  // A search can also come in the link: ...?q=mana
  const q = new URLSearchParams(location.search).get('q');
  if (q) browser.searchFor(q);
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
  drawBrowser(comingSoon(registry), new Map(registry.tools.map((t) => [t.id, searchText(t)])));
  showTipAddress(registry.donate?.koinos);
  const totals = document.getElementById('hub-totals');
  totals.textContent = totalsText(toolTotals(registry));
  totals.hidden = false;
} catch {
  // The browser's list is built into the site (site-map.js), so it still shows when tools.json does not load.
  drawBrowser();
}
