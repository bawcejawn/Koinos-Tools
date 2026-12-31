// Yearly tax report page. READ ONLY: no key, nothing is signed or sent. It reads the wallet's public history with the
// wallet history tool's reads and words, keeps one year, and makes two CSV files in the browser. Everything from the
// chain is shown as text (textContent); CSV cells that look like formulas are made harmless (csvCell).

import { addTimes, loadAbiNames, loadHistory, makeContext } from '../lib/tools/wallet-history/src/history.js';
import { MAINNET_CHAIN_ID, loadSiteFiles, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { addressBytes } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { LIMITS, TYPE_WORDS, collectYear, koinlyCsv, plainCsv, summary, taxRows, unreadRows } from '../lib/tools/tax-report/src/tax-report.js';
import { resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { plainError } from '../assets/errors.js';
import { report } from '../assets/viewer.js';

const NODES = { mainnet: 'https://api.koinos.io', local: 'http://127.0.0.1:8280' };
const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), year: $('year'), make: $('make'), network: $('network'), status: $('status'), result: $('result'), summary: $('summary'), rows: $('rows'), skipJunk: $('skip-junk') };
const state = { rows: [], got: null, reports: new Map(), owner: '', year: 0, busy: false };

const params = new URLSearchParams(location.search);
const thisYear = new Date().getUTCFullYear();
for (let y = thisYear; y >= LIMITS.firstYear; y -= 1) ui.year.append(new Option(String(y), String(y)));
// Early in a year, most people want last year's report.
ui.year.value = String(params.get('year') && /^\d{4}$/.test(params.get('year')) ? params.get('year') : new Date().getUTCMonth() < 6 ? thisYear - 1 : thisYear);
if (!ui.year.value) ui.year.value = String(thisYear);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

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
const sideText = (s) => (!s ? '' : s.amount === '' ? `${s.symbol}, amount not readable` : `${s.amount} ${s.symbol}`);
const amount = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 8 });

function drawRows(rows) {
  ui.rows.replaceChildren(...rows.slice(0, 500).map((r) => {
    const tr = el('tr');
    tr.append(el('td', new Date(r.time).toISOString().slice(0, 16).replace('T', ' ')), el('td', TYPE_WORDS[r.type]), el('td', sideText(r.sent), 'num'), el('td', sideText(r.received), 'num'), el('td', r.koinValue, 'num'), el('td', r.description));
    return tr;
  }));
  if (rows.length > 500) {
    const tr = el('tr');
    const td = el('td', `Showing the first 500 of ${rows.length} rows. The files have them all.`, 'hint');
    td.colSpan = 6;
    tr.append(td);
    ui.rows.append(tr);
  }
}

function download(text, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// The totals, table and files from what was read. Ticking the junk box only redraws: nothing is read again.
function show() {
  const { got, year, reports } = state;
  const all = taxRows(got.items, { reports });
  const rows = ui.skipJunk.checked ? taxRows(got.items, { reports, skipJunk: true }) : all;
  state.rows = rows;
  const s = summary(rows);
  const notes = [];
  if (got.capped) notes.push(`This wallet has more than ${LIMITS.maxEntries.toLocaleString('en-US')} history entries: the report stops there, so it may miss the start of ${year}.`);
  if (got.undated) notes.push(`${got.undated} entr${got.undated === 1 ? 'y' : 'ies'} could not be dated by the node and ${got.undated === 1 ? 'is' : 'are'} left out. Make the report again in a minute to try for ${got.undated === 1 ? 'it' : 'them'}.`);
  const unread = unreadRows(rows);
  if (unread) notes.push(`${unread} row${unread === 1 ? ' has' : 's have'} a token whose amount could not be read: that amount is not in the Koinly file, so add it by hand.`);
  if (state.weak) notes.push('Our token list or scam reports did not load, so junk and copied tokens may be in here. Make the report again in a minute.');
  const junk = all.length - rows.length;
  if (junk) notes.push(`${junk} row${junk === 1 ? '' : 's'} of junk tokens left out.`);
  const careful = Boolean(got.capped || got.undated || unread || state.weak);
  $('ready').className = `answer ${careful ? 'unsure' : 'good'}`;
  const soFar = year === new Date().getUTCFullYear() ? ' so far' : '';
  $('ready-big').textContent = s.rows ? `Your ${year} file is ready${soFar ? ' (the year so far)' : ''}: ${s.rows.toLocaleString('en-US')} ${s.rows === 1 ? 'entry' : 'entries'}${careful ? ', but read this first' : ''}`
    : careful ? `Nothing found for ${year}${soFar}, but read this first`
      : junk ? `Only junk tokens arrived in ${year}${soFar}, so there is no file to save` : `Nothing moved in this wallet in ${year}${soFar}, so there is no file to save`;
  $('ready-who').textContent = `Wallet ${state.owner}`;
  $('ready-notes').textContent = notes.join(' ');
  $('ready-notes').hidden = !notes.length;
  for (const id of ['ready-save', 'ready-check', 'ready-how']) $(id).hidden = !s.rows;
  report(ui.summary, {
    items: [
      { value: String(s.rows), label: `rows in ${year}` },
      { value: String(s.counts.trade + s.counts.gain + s.counts.loss), label: 'swaps and trades' },
      { value: String(s.counts.deposit + s.counts.airdrop), label: 'received' },
      { value: String(s.counts.withdrawal), label: 'sent' },
      { value: String(s.counts.reward), label: 'block rewards' },
      ...(s.counts['pool-in'] + s.counts['pool-out'] ? [{ value: String(s.counts['pool-in'] + s.counts['pool-out']), label: 'pool deposits and withdrawals' }] : []),
    ],
    says: s.tokens.length
      ? `These tokens moved in ${year}: ${s.tokens.slice(0, 4).map((t) => `${t.symbol} (in ${amount(t.in)}, out ${amount(t.out)})`).join(', ')}${s.tokens.length > 4 ? ` and ${s.tokens.length - 4} more tokens` : ''}.`
      : '',
    next: [],
  });
  drawRows(rows);
  $('save-koinly').disabled = !rows.length;
  $('save-plain').disabled = !rows.length;
  ui.result.hidden = false;
  say(`Done: ${rows.length} row${rows.length === 1 ? '' : 's'} for ${year}. Nothing was signed or sent.`, 'ok');
}

// One report at a time, from the @name look-up to the last page, so a report never lands under another address.
async function make() {
  if (state.busy) return;
  state.busy = true;
  ui.make.disabled = true;
  try {
    await makeReport();
  } finally {
    state.busy = false;
    ui.make.disabled = false;
  }
}

async function makeReport() {
  ui.result.hidden = true; // an older report never stands beside another wallet's message
  let owner = ui.address.value.trim();
  const choice = ui.network.value === 'local' ? 'local' : 'mainnet';
  try {
    if (owner.startsWith('@') && choice === 'mainnet') {
      say('Looking up the @name…');
      const typed = owner;
      owner = (await resolveInput(typed, { url: NODES.mainnet, chainId: MAINNET_CHAIN_ID })).address;
      if (ui.address.value.trim() !== typed) throw new Error('The wallet box changed while the @name was looked up. Press the button again.');
      ui.address.value = owner;
    }
  } catch (e) {
    return say(plainError(e), 'bad');
  }
  try {
    await addressBytes(owner);
  } catch {
    return say('Paste a Koinos wallet address (it starts with 1) or an @name, or press Connect wallet. Check for a typo.', 'bad');
  }
  const year = Number(ui.year.value);
  try {
    say('Reading the lists…');
    const base = new URL('../', location.href).href;
    const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiNames(base)]);
    const url = NODES[choice];
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    const ctx = makeContext({ chainId, files: site.files, notes: [...site.notes, ...abi.notes], registry: abi.registry, abis: abi.abis, chain: { url } });
    const got = await collectYear((before) => loadHistory(url, owner, ctx, { before, limit: 100 }), year, {
      redate: (items) => addTimes(url, items),
      onProgress: ({ read, found }) => say(`Reading the history… ${read} entries read, ${found} in ${year}.`),
    });
    const weak = choice === 'mainnet' && (!ctx.knowledge.tokenList || ctx.knowledge.notes.some((n) => /scam/i.test(n)));
    Object.assign(state, { got, reports: ctx.knowledge.reports, weak, owner, year });
    show();
  } catch (e) {
    say(plainError(e, 'Could not make the report: '), 'bad');
  }
}

ui.skipJunk.addEventListener('change', () => { if (state.got && !ui.result.hidden) show(); });
ui.make.addEventListener('click', make);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') make(); });
$('save-koinly').addEventListener('click', () => download(koinlyCsv(state.rows), `koinos-${state.year}-koinly-${state.owner}.csv`));
$('save-plain').addEventListener('click', () => download(plainCsv(state.rows), `koinos-${state.year}-report-${state.owner}.csv`));
if (params.get('address')) make();
