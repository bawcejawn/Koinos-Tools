// Big holder moves: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Reads go through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { addTokenPicker } from '../assets/token-picker.js';
import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { KIND_WORDS, addTimes, bigMoves, kindOf, newState, poolsOf, poolsUnread, readMoves, readToken, scanTokens, shareOf, soldAndBought, tally } from '../lib/tools/big-holder-moves/src/big-holder-moves.js';
import { loadSiteFiles } from '../lib/tools/token-report-card/src/report.js';
import { buildKnowledge } from '../lib/tools/wallet-scanner/src/scanner.js';
import { tierOf } from '../lib/tools/token-list/src/token-list.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';
import { labelCells } from '../assets/stack-table.js';

const $ = (id) => document.getElementById(id);
const ui = { pick: $('pick'), address: $('address'), min: $('min'), check: $('check'), network: $('network'), status: $('status'), result: $('result'), summary: $('summary'), rows: $('rows'), more: $('more'), all: $('check-all'), allBox: $('all'), allSays: $('all-says'), allRows: $('all-rows') };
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
  return site;
}

function who(address) {
  if (!address) return el('span', '(new coins)', 'hint');
  const a = el('a', state.names.get(address) ?? `${address.slice(0, 6)}…${address.slice(-4)}`, state.names.has(address) ? '' : 'addr'); // a name never breaks inside a word
  a.href = EXPLORER(address);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = address;
  return a;
}

const percent = (x) => `${(x * 100).toFixed(1)}%`;

function draw() {
  const { info } = state;
  const min = Number(ui.min.value);
  const big = bigMoves(state.read.moves, info.supply, min);
  const t = tally(big, state.pools);
  const { sold, bought } = soldAndBought(big, state.pools, info.supply);
  const rush = sold > bought;
  const coins = `all ${info.symbol ?? 'the coins'}`;
  report(ui.summary, {
    items: [
      { value: nice(String(big.length)), label: `Big moves in the last ${nice(String(state.read.read))} history entries` },
      { value: nice(String(t.sell)), label: 'Into a pool (sells)', tone: t.sell ? 'bad' : state.unread ? 'warn' : 'good' },
      { value: nice(String(t.buy)), label: 'Out of a pool (buys)', tone: t.buy ? 'good' : undefined },
    ],
    says: big.length
      ? `${t.sell || t.buy ? `Big holders sold ${percent(sold)} of ${coins} into pools and bought ${percent(bought)}.` : `Big holders moved ${coins.slice(4)} ${big.length === 1 ? 'once' : `${big.length} times`}, ${state.unread ? 'and none into a pool this page could check' : 'but sold none into a pool'}.`} ${rush ? 'When big holders sell more than they buy, the price can go down.' : state.unread ? '' : 'No big rush to sell.'} ${state.unread} A big move here is at least ${min * 100}% of all ${info.symbol ?? 'the coins'}.`
      : `No move of ${min * 100}% or more of all the coins in ${state.read.done ? 'its whole history. Try a smaller size.' : 'what was read. Try a smaller size, or read further back.'}`,
    mood: rush || state.unread ? 'warn' : 'info',
    next: [],
  });
  ui.rows.replaceChildren(...big.slice(0, 200).map((m) => {
    const kind = kindOf(m, state.pools);
    const tr = el('tr', '', `move-${kind}`);
    tr.append(el('td', m.time ? new Date(m.time).toISOString().slice(0, 16).replace('T', ' ') : '—'));
    tr.append(el('td', KIND_WORDS[kind]));
    tr.append(el('td', `${nice(formatUnits(m.value, info.decimals))} ${info.symbol ?? ''} (${(shareOf(m.value, info.supply) * 100).toFixed(2)}%)`, 'num'));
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
  ui.result.hidden = ui.allBox.hidden = true;
  if (!token) return say('Pick a token from the list, or paste its address.', 'bad');
  ui.check.disabled = ui.pick.disabled = ui.all.disabled = true; // one read at a time: the pick starts one too
  say('Reading the token…');
  try {
    const reader = createReader({ network: ui.network.value });
    const chainId = await reader.chainId();
    const info = await readToken(reader, token);
    const lists = await loadLists();
    const knowledge = buildKnowledge({ chainId, ...lists.files });
    Object.assign(state, {
      reader, token, info, read: newState(token),
      pools: poolsOf(token, isMainnetChainId(chainId) ? lists.files.koindxPairs : null),
      unread: poolsUnread(isMainnetChainId(chainId), lists.files.koindxPairs),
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
    ui.check.disabled = ui.pick.disabled = ui.all.disabled = false;
  }
}

async function more() {
  ui.more.disabled = ui.check.disabled = ui.pick.disabled = ui.all.disabled = true; // one read at a time
  say('Reading further back…');
  try {
    await readMore();
    const big = draw();
    say(`Read ${nice(String(state.read.read))} history entries: ${big.length} big moves.${state.read.done ? ' That is the whole history.' : ''}`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not read further back: '), 'bad');
  } finally {
    ui.more.disabled = ui.check.disabled = ui.pick.disabled = ui.all.disabled = false;
  }
}

// Every token on our checked list, one after another: whose big holders are selling?
async function checkAll() {
  const minShare = Number(ui.min.value); // the size may be changed while this runs
  ui.result.hidden = ui.allBox.hidden = true;
  ui.check.disabled = ui.pick.disabled = ui.all.disabled = true;
  say('Reading the token list…');
  try {
    const reader = createReader({ network: ui.network.value });
    const { files } = await loadLists();
    if (!isMainnetChainId(await reader.chainId())) throw new Error('The list of known tokens is for Koinos mainnet. Pick mainnet under Advanced.');
    const tokens = (files.tokenList?.tokens ?? []).filter((t) => tierOf(t) === 'verified');
    if (!tokens.length) throw new Error('The token list did not load. Try again in a minute.');
    const found = await scanTokens(reader, tokens, {
      koindxPairs: files.koindxPairs, minShare, onProgress: (n, all) => say(`Reading ${n} of ${all} tokens…`),
    });
    if (found.failed.length === tokens.length) throw new Error('No token could be read right now. Try again in a minute.');
    drawAll(found, tokens.length, poolsUnread(true, files.koindxPairs), minShare);
    say(found.failed.length ? `${found.failed.length} could not be read: ${found.failed.join(', ')}. Try again in a minute.` : 'Done.', found.failed.length ? 'bad' : 'ok');
  } catch (e) {
    say(plainError(e, 'Could not check the tokens: '), 'bad');
  } finally {
    ui.check.disabled = ui.pick.disabled = ui.all.disabled = false;
  }
}

function drawAll({ rows, quiet, failed }, all, unread, minShare) {
  const selling = rows.filter((r) => r.sold > r.bought);
  ui.allSays.className = `answer ${selling.length || unread || failed.length ? 'unsure' : ''}`.trim();
  ui.allSays.replaceChildren(
    el('strong', selling.length ? `Big holders sold more than they bought of ${selling.length === 1 ? 'one token' : `${selling.length} tokens`}: ${selling.map((r) => r.symbol).join(', ')}.` : 'No token where big holders sold more than they bought.', 'answer-big'),
    el('p', `Looked at the newest moves of ${all - failed.length} tokens: ${rows.length} had a move of ${minShare * 100}% or more of all its coins, ${quiet} had none. Look at the date: for a quiet token, its newest moves can be old.${unread ? ` ${unread}` : ''}`),
  );
  ui.allRows.replaceChildren(...rows.map((r) => {
    const tr = el('tr', '', r.sold > r.bought ? 'move-sell' : r.bought > r.sold ? 'move-buy' : '');
    const open = el('button', 'See the moves', 'secondary');
    open.type = 'button';
    open.addEventListener('click', () => { ui.address.value = r.token; ui.pick.value = r.token; check(); });
    const act = el('td');
    act.append(open);
    tr.append(el('td', r.symbol), el('td', percent(r.sold), 'num'), el('td', percent(r.bought), 'num'), el('td', r.last ? new Date(r.last).toISOString().slice(0, 10) : '—'), act);
    return tr;
  }));
  labelCells(ui.allRows);
  ui.allRows.closest('table').hidden = !rows.length;
  ui.allBox.hidden = false;
}

async function fillPicker() {
  const { files } = await loadLists();
  const verified = (files.tokenList?.tokens ?? []).filter((t) => tierOf(t) === 'verified');
  ui.pick.replaceChildren(new Option('Choose…', ''), ...verified.map((t) => new Option(`${t.symbol} (${t.name})`, t.address)));
}

ui.pick.addEventListener('change', () => { if (!ui.pick.value) return; ui.address.value = ui.pick.value; check(); });
ui.check.addEventListener('click', check);
ui.all.addEventListener('click', checkAll);
ui.more.addEventListener('click', more);
ui.min.addEventListener('change', () => { if (state.read && !ui.result.hidden) draw(); });
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ui.check.disabled) check(); });
fillPicker().catch(() => ui.pick.replaceChildren(new Option('The token list could not be loaded: paste an address', '')));
if (params.get('token')) check();

addTokenPicker(document.getElementById('address'));
