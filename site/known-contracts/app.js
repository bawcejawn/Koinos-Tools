// Known contracts list page. READ ONLY: the list comes from this site; "Check against the chain" reads
// each contract's code fingerprint (get_contract_metadata). Nothing is signed or sent. Every field is
// shown with textContent, never as HTML.

import { compareEntry, searchKnown, validateKnown } from '../lib/tools/known-contracts/src/known.js';
import { readContractState } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';

const NODES = { mainnet: 'https://api.koinos.io', local: 'http://127.0.0.1:8280' };
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const $ = (id) => document.getElementById(id);
const ui = { query: $('query'), network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), check: $('check'), status: $('status'), list: $('list') };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}
const say = (text, kind = '') => ui.status.replaceChildren(el('span', { class: kind, text }));

let list = null;
const results = new Map(); // address -> compareEntry result

function show() {
  if (!list) return;
  const found = searchKnown(list, ui.query.value);
  ui.list.replaceChildren(...found.map((c) => {
    const r = results.get(c.address);
    return el('div', { class: 'card' },
      el('h3', { text: c.name }),
      el('p', { class: 'hint', text: `${c.project} · ${c.kind}${c.updatesOften ? ' · updated often by its owner' : ''}` }),
      el('p', {}, el('a', { class: 'addr', href: EXPLORER(c.address), target: '_blank', rel: 'noopener noreferrer', text: c.address })),
      el('p', { class: 'hint', text: `Fingerprint ${c.codeSha256 ? `${c.codeSha256.slice(0, 16)}…` : 'not checked yet'} (checked ${c.checked})` }),
      c.note ? el('p', { text: c.note }) : null,
      c.site ? el('p', {}, el('a', { href: c.site, target: '_blank', rel: 'noopener noreferrer', text: 'Open its site' })) : null,
      r ? el('p', {}, el('span', { class: `pill ${{ same: 'pill-ok', changed: c.updatesOften ? 'pill-warning' : 'pill-danger', gone: 'pill-danger' }[r.status] ?? ''}`, text: { same: 'Same code', changed: 'Code changed', gone: 'Not on this chain', unchecked: 'No fingerprint', error: 'Could not read' }[r.status] }), ' ', el('span', { text: r.text })) : null);
  }));
  if (!found.length) ui.list.append(el('p', { class: 'hint', text: 'No known contract matches. That does not make it bad, only unknown here.' }));
}

function nodeUrl() {
  const choice = ui.network.value;
  if (choice !== 'custom') return NODES[choice];
  const url = new URL(ui.customUrl.value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http://.');
  return url.href;
}

let busy = false;
async function check() {
  if (busy || !list) return;
  let url;
  try {
    url = nodeUrl();
  } catch {
    say('The node address must be a full web address, like https://api.example.com', 'bad');
    return;
  }
  busy = true;
  ui.check.disabled = true;
  results.clear();
  try {
    let i = 0;
    for (const c of list.contracts) {
      i += 1;
      say(`Reading ${i} of ${list.contracts.length}…`);
      try {
        results.set(c.address, compareEntry(c, await readContractState(url, c.address)));
      } catch (e) {
        results.set(c.address, { status: 'error', text: plainError(e) });
      }
    }
    const changed = [...results.values()].filter((r) => r.status !== 'same').length;
    say(`Done: ${changed ? `${changed} differ from the list (see below).` : 'every contract runs the listed code.'} Nothing was signed or sent.`, changed ? '' : 'ok');
    show();
  } finally {
    busy = false;
    ui.check.disabled = false;
  }
}

ui.query.addEventListener('input', show);
ui.check.addEventListener('click', check);
ui.network.addEventListener('change', () => { ui.customRow.hidden = ui.network.value !== 'custom'; });

const params = new URLSearchParams(location.search);
if (/^[1-9A-HJ-NP-Za-km-z ]{1,40}$/.test(params.get('q') ?? '')) ui.query.value = params.get('q');
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
try {
  const res = await fetch('mainnet.json', { cache: 'no-cache' });
  const got = await res.json();
  if (validateKnown(got).length) throw new Error('The list file is damaged.');
  list = got;
  show();
} catch (e) {
  say(plainError(e, 'Could not read the list: '), 'bad');
}
