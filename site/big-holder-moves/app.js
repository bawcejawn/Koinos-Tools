// Big holder moves: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { addTokenPicker } from '../assets/token-picker.js';
import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { KIND_WORDS, addTimes, bigMoves, kindOf, newState, poolsOf, poolsUnread, readMoves, readToken, shareOf, tally } from '../lib/tools/big-holder-moves/src/big-holder-moves.js';
import { loadSiteFiles } from '../lib/tools/token-report-card/src/report.js';
import { buildKnowledge } from '../lib/tools/wallet-scanner/src/scanner.js';
import { tierOf } from '../lib/tools/token-list/src/token-list.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';
import { labelCells } from '../assets/stack-table.js';

const $ = (id) => document.getElementById(id);
const ui = { pick: $('pick'), address: $('address'), min: $('min'), check: $('check'), network: $('network'), status: $('status'), result: $('result'), summary: $('summary'), rows: $('rows'), more: $('more') };
const EXPLORER = (a) => `https://koinosscan.com/address/${encodeURIComponent(a)}`;
const state = { reader: null, token: null, info: null, read: null, pools: new Set(), names: new Map() };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('token')) ui.address.value = params.get('token').slice(0, 40);
if (['0.001', '0.005', '0.01', '0.05'].includes(params.get('min'))) ui.min.value = params.get('min');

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

let site = null;
async function loadLists() {
  if (!site) site = await loadSiteFiles(new URL('../', location.href).href).catch(() => ({ files: {}, notes: [] }));
  // The KoinDX pools are a list of their own: without it a sell there would look like a move between wallets.
  site.pairs ??= await fetch('../known-contracts/koindx-pairs.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return site;
}

function who(address) {
  if (!address) return el('span', '(new coins)', 'hint');
  const a = el('a', state.names.get(address) ?? `${address.slice(0, 6)}…${address.slice(-4)}`, 'addr');
  a.href = EXPLORER(address);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = address;
  return a;
}

function draw() {
  const { info } = state;
  const min = Number(ui.min.value);
  const big = bigMoves(state.read.moves, info.supply, min);
  const t = tally(big, state.pools);
  const share = (kind) => big.filter((m) => kindOf(m, state.pools) === kind).reduce((sum, m) => sum + shareOf(m.value, info.supply), 0);
  const part = (kind) => `${(share(kind) * 100).toFixed(1)}%`;
  const rush = share('sell') > share('buy');
  const coins = `all ${info.symbol ?? 'the coins'}`;
  report(ui.summary, {
    items: [
      { value: nice(String(big.length)), label: `Big moves in the last ${nice(String(state.read.read))} history entries` },
      { value: nice(String(t.sell)), label: 'Into a pool (sells)', tone: t.sell ? 'bad' : state.unread ? 'warn' : 'good' },
      { value: nice(String(t.buy)), label: 'Out of a pool (buys)', tone: t.buy ? 'good' : undefined },
    ],
    says: big.length
      ? `${t.sell || t.buy ? `Big holders sold ${part('sell')} of ${coins} into pools and bought ${part('buy')}.` : `Big holders moved ${coins.slice(4)} ${big.length === 1 ? 'once' : `${big.length} times`}, ${state.unread ? 'and none into a pool this page could check' : 'but sold none into a pool'}.`} ${rush ? 'Big holders sell more than they buy: watch the price.' : state.unread ? '' : 'No big rush to sell.'} ${state.unread} A big move here is at least ${min * 100}% of all ${info.symbol ?? 'the coins'}.`
      : `No move of ${min * 100}% or more of all the coins in what was read. Try a smaller size, or read further back.`,
    mood: rush || state.unread ? 'warn' : 'info',
    next: [],
  });
  ui.rows.replaceChildren(...big.slice(0, 200).map((m) => {
    const kind = kindOf(m, state.pools);
    const tr = el('tr', '', `move-${kind}`);
    tr.append(el('td', m.time ? new Date(m.time).toISOString().slice(0, 16).replace('T', ' ') : '—'));
    tr.append(el('td', KIND_WORDS[kind]));
    tr.append(el('td', `${formatUnits(m.value, info.decimals)} ${info.symbol ?? ''} (${(shareOf(m.value, info.supply) * 100).toFixed(2)}%)`, 'num'));
    const fromTo = el('td');
    fromTo.append(who(m.from), ' → ', who(m.to));
    if (m.tx) {
      const tx = el('a', ' details', 'hint');
      tx.href = `../tx-explainer/?id=${encodeURIComponent(m.tx)}`;
      fromTo.append(tx);
    }
    tr.append(fromTo);
    return tr;
  }));
  labelCells(ui.rows);
  ui.more.hidden = state.read.done;
  ui.result.hidden = false;
  return big;
}

async function readMore() {
  await readMoves(state.reader, state.read);
  say('Finding when each move happened…');
  await addTimes(state.reader, bigMoves(state.read.moves, state.info.supply, Number(ui.min.value)));
}

async function check() {
  const token = ui.address.value.trim();
  ui.result.hidden = true;
  if (!token) return say('Pick a token from the list, or paste its address.', 'bad');
  ui.check.disabled = ui.pick.disabled = true; // one read at a time: the pick starts one too
  say('Reading the token…');
  try {
    const reader = createReader({ network: ui.network.value });
    const chainId = await reader.chainId();
    const info = await readToken(reader, token);
    const lists = await loadLists();
    const knowledge = buildKnowledge({ chainId, ...lists.files });
    Object.assign(state, {
      reader, token, info, read: newState(token),
      pools: poolsOf(token, isMainnetChainId(chainId) ? lists.pairs : null),
      unread: poolsUnread(isMainnetChainId(chainId), lists.pairs),
      names: knowledge.names,
    });
    say('Reading the token\'s recent moves…');
    await readMore();
    const big = draw();
    say(`Read ${nice(String(state.read.read))} history entries: ${big.length} big moves.${state.read.done ? ' That is the whole history.' : ''}`, 'ok');
    const url = new URL(location.href);
    url.searchParams.set('token', token);
    history.replaceState(null, '', url);
  } catch (e) {
    say(plainError(e, 'Could not read this token: '), 'bad');
  } finally {
    ui.check.disabled = ui.pick.disabled = false;
  }
}

async function more() {
  ui.more.disabled = true;
  say('Reading further back…');
  try {
    await readMore();
    const big = draw();
    say(`Read ${nice(String(state.read.read))} history entries: ${big.length} big moves.${state.read.done ? ' That is the whole history.' : ''}`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not read further back: '), 'bad');
  } finally {
    ui.more.disabled = false;
  }
}

async function fillPicker() {
  const { files } = await loadLists();
  const verified = (files.tokenList?.tokens ?? []).filter((t) => tierOf(t) === 'verified');
  ui.pick.replaceChildren(new Option('Choose…', ''), ...verified.map((t) => new Option(`${t.symbol} (${t.name})`, t.address)));
}

ui.pick.addEventListener('change', () => { if (!ui.pick.value) return; ui.address.value = ui.pick.value; check(); });
ui.check.addEventListener('click', check);
ui.more.addEventListener('click', more);
ui.min.addEventListener('change', () => { if (state.read) draw(); });
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
fillPicker().catch(() => ui.pick.replaceChildren(new Option('The token list could not be loaded: paste an address', '')));
if (params.get('token')) check();

addTokenPicker(document.getElementById('address'));
