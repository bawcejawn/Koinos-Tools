// Event decoder: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js). Events are decoded only with the
// site's checked ABIs (tx-explainer's explainEvent), never with an ABI read from the chain.

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { loadAbiRegistry, makeContext } from '../lib/tools/tx-explainer/src/explain.js';
import { loadSiteFiles } from '../lib/tools/wallet-scanner/src/scanner.js';
import { decodeEvents, eventsCsv, eventsFile, filterEvents, parseQuery, readBlockEvents, readContractEvents, readTxEvents, shortName } from '../lib/tools/event-decoder/src/event-decoder.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const ui = { query: $('query'), filter: $('filter'), check: $('check'), network: $('network'), status: $('status'), result: $('result'), rows: $('rows'), older: $('older'), save: $('save') };
const state = { rows: [], next: null, query: null, reader: null, ctx: null, chainId: null };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
for (const key of ['address', 'tx', 'block', 'q']) if (params.get(key)) ui.query.value = params.get(key).slice(0, 80);
if (params.get('name')) ui.filter.value = params.get('name').slice(0, 60);

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}
function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

let lists = null;
async function loadLists() {
  if (!lists) {
    const base = new URL('../', location.href).href;
    const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiRegistry(base)]);
    lists = { files: site.files, registry: abi.registry, abis: abi.abis, notes: [...site.notes, ...abi.notes] };
  }
  return lists;
}

function draw() {
  const shown = filterEvents(state.rows, ui.filter.value);
  ui.rows.replaceChildren(...shown.map((r) => {
    const tr = el('tr');
    const name = el('td');
    name.append(el('strong', shortName(r.name)), el('br'), el('span', r.source, 'addr hint'));
    const what = el('td', r.text);
    if (!r.decoded) what.append(el('br'), el('span', `Raw data: ${r.data.slice(0, 120)}${r.data.length > 120 ? '…' : ''}`, 'hint addr'));
    const tx = el('td');
    if (r.tx) {
      const a = el('a', `${r.tx.slice(0, 10)}…${r.tx.slice(-6)}`, 'addr');
      a.href = `../tx-explainer/?id=${encodeURIComponent(r.tx)}`;
      tx.append(a);
    } else tx.textContent = 'Block reward';
    tr.append(name, what, tx);
    return tr;
  }));
  if (!shown.length) {
    const tr = el('tr');
    const td = el('td', state.rows.length ? 'No events with that name here. Clear “Only events named” to see all.' : 'No events found.', 'hint');
    td.colSpan = 3;
    tr.append(td);
    ui.rows.append(tr);
  }
  ui.older.hidden = !(state.query?.kind === 'contract' && state.next !== null);
  ui.result.hidden = false;
  return shown.length;
}

async function more() {
  const q = state.query;
  let got;
  if (q.kind === 'contract') got = await readContractEvents(state.reader, q.address, { before: state.next });
  else if (q.kind === 'tx') got = await readTxEvents(state.reader, q.id);
  else got = await readBlockEvents(state.reader, q.height);
  state.next = got.next ?? null;
  say('Reading the events in plain words…');
  state.rows.push(...await decodeEvents(state.ctx, got.items));
  return got;
}

async function check() {
  ui.result.hidden = true;
  let query;
  try {
    query = await parseQuery(ui.query.value);
  } catch (e) {
    return say(e.message, 'bad');
  }
  ui.check.disabled = true;
  say('Reading the chain…');
  try {
    const reader = createReader({ network: ui.network.value });
    const chainId = await reader.chainId();
    if (ui.network.value === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    const l = await loadLists();
    Object.assign(state, { rows: [], next: null, query, reader, chainId,
      ctx: makeContext({ chainId, files: l.files, notes: l.notes, registry: l.registry, abis: l.abis, chain: { url: reader.nodes[0] } }) });
    const got = await more();
    const shown = draw();
    if (got.reverted) say('This transaction failed (reverted), so it changed nothing and sent no events.', 'warn');
    else say(`${state.rows.length} events read${shown !== state.rows.length ? `, ${shown} with that name` : ''}. Nothing was signed or sent.`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not read the events: '), 'bad');
  } finally {
    ui.check.disabled = false;
  }
}

async function older() {
  ui.older.disabled = true;
  say('Reading older events…');
  try {
    await more();
    const shown = draw();
    say(`${state.rows.length} events read${shown !== state.rows.length ? `, ${shown} with that name` : ''}.${state.next === null ? ' That is all of them.' : ''}`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not read older events: '), 'bad');
  } finally {
    ui.older.disabled = false;
  }
}

function save(kind = 'json') {
  const rows = filterEvents(state.rows, ui.filter.value);
  const text = kind === 'csv'
    ? eventsCsv(rows)
    : `${JSON.stringify(eventsFile(rows, { query: ui.query.value.trim(), chainId: state.chainId }), (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: kind === 'csv' ? 'text/csv' : 'application/json' }));
  a.download = `events-${ui.query.value.trim().slice(0, 40).replace(/[^A-Za-z0-9]/g, '') || 'koinos'}.${kind}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

ui.check.addEventListener('click', check);
ui.older.addEventListener('click', older);
ui.save.addEventListener('click', () => save('json'));
$('save-csv').addEventListener('click', () => save('csv'));
ui.filter.addEventListener('input', () => { if (state.query) draw(); });
for (const input of [ui.query, ui.filter]) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
for (const b of document.querySelectorAll('[data-demo]')) {
  b.addEventListener('click', () => {
    ui.query.value = b.dataset.demo;
    ui.filter.value = b.dataset.only ?? '';
    check();
  });
}
if (ui.query.value) check();
