// Token holders and supply. Your browser reads the token's history and balances straight from a
// Koinos node (read only). Everything from the chain is shown as text (textContent), never as HTML.
// Nothing is signed or sent; no wallet is used.

import { normalizeNodeUrl } from '../lib/tools/health-board/src/health.js';
import {
  MAINNET_CHAIN_ID, concentrationWords, entriesRead, formatAmount, formatShare, isAddress, isComplete, newProgress, oldestReadTime, readChainId, readMore, readToken, summarize, toFile,
} from '../lib/tools/token-holders/src/holders.js';
import { checkToken, tierOf, validateList } from '../lib/tools/token-list/src/token-list.js';
import { validateSameNames } from '../lib/tools/token-list/src/same-names.js';
import { addressBytes, mapLimit, readContractState } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const STEP = 20_000; // older history entries read per press
const SHOWN = 100; // rows in the table
const CONTRACT_CHECKS = 20; // largest holders checked for "is this a contract?"
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

let list = null;
let current = null; // { url, token, chainId, info, progress }
let controller = null;
const contracts = new Map(); // address -> true/false, per node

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

const say = (text, cls = '') => {
  $('status').className = `result ${cls}`.trim();
  $('status').textContent = text;
};
const n = (x) => Number(x).toLocaleString('en-US');

function nodeUrl() {
  const choice = $('node').value;
  return normalizeNodeUrl(choice === 'own' ? $('own-node').value : choice);
}

function busy(on) {
  $('read').disabled = on;
  $('more').disabled = on;
  $('stop').hidden = !on;
}

// What the verified token list says about this token (mainnet only).
function showCheck(token, symbol, chainId) {
  const box = $('check');
  box.replaceChildren();
  if (!list || !isMainnetChainId(chainId)) return;
  const r = checkToken(list, { address: token, symbol: symbol ?? undefined });
  const p = (cls, text) => box.append(el('p', {}, el('strong', { class: cls, text })));
  if (r.status === 'verified') p('ok', `✓ Verified token: ${r.token.symbol} (${r.token.name}).`);
  else if (r.status === 'known-lookalike' || r.status === 'lookalike') p('bad', `✗ Look-alike: this is NOT the real ${r.real?.symbol ?? 'token'}. Check the address before you trade.`);
  else box.append(el('p', { class: 'notes', text: 'This token is not on the verified token list. That does not make it fake: check its address with its own project.' }));
  for (const w of r.warnings) box.append(el('p', { class: 'notes', text: w }));
}

const contractTag = () => el('span', { class: 'pill tag', text: 'Contract' });

function stat(label, value) {
  return el('div', { class: 'card' }, el('p', { class: 'meta', text: label }), el('h3', { text: value }));
}

async function render() {
  const { info, progress, url, token } = current;
  const s = summarize(progress, info);
  const sym = info.symbol || 'tokens';
  $('results').hidden = false;
  $('words').textContent = concentrationWords(s);
  $('stats').replaceChildren(
    stat('Total supply', `${formatAmount(s.totalSupply, s.decimals)} ${sym}`),
    stat(s.complete ? 'Holders' : 'Holders found so far', n(s.holderCount)),
    ...(s.enough ? [
      stat('Largest holder', formatShare(s.concentration.top1)),
      stat('Largest 10', formatShare(s.concentration.top10)),
      stat('Largest 100', formatShare(s.concentration.top100)),
      stat('Accounts holding half', s.concentration.toHalf === null ? '–' : n(s.concentration.toHalf)),
    ] : [stat('Shares of the supply', 'Not enough read yet')]),
  );
  if (s.complete) {
    $('coverage').textContent = `The whole history was read (${n(s.historyTotal)} entries): this is every holder. The holders found own ${formatShare(s.heldShare)} of the supply.`;
    $('more').hidden = true;
  } else {
    const since = current.since ? ` These are the accounts active since ${new Date(current.since).toISOString().slice(0, 10)}.` : '';
    $('coverage').textContent = `Read ${n(s.historyRead)} of ${n(s.historyTotal)} history entries, newest first.${since} The holders found so far own ${formatShare(s.heldShare)} of the supply. Press “Read further back” for more.`;
    $('more').hidden = false;
  }
  const rows = s.holders.slice(0, SHOWN);
  const body = rows.map((h, i) => {
    const link = el('a', { href: EXPLORER(h.address), rel: 'noopener noreferrer', target: '_blank' }, el('code', { text: h.address }));
    return el('tr', { 'data-address': h.address },
      el('td', { text: String(i + 1) }),
      el('td', {}, link, contracts.get(`${url} ${h.address}`) ? contractTag() : null),
      el('td', { text: formatAmount(h.balance, s.decimals) }),
      el('td', { text: s.enough ? formatShare(h.share) : '…' }));
  });
  $('holders').replaceChildren(...(body.length ? body : [el('tr', {}, el('td', { colspan: '4', text: 'No holders found yet.' }))]));
  // Which of the largest holders are contracts (pools, bridges...): one read each, a few at a time.
  const unknown = rows.slice(0, CONTRACT_CHECKS).map((h) => h.address).filter((a) => !contracts.has(`${url} ${a}`));
  await mapLimit(unknown, 4, async (a) => {
    try {
      const state = await readContractState(url, a);
      contracts.set(`${url} ${a}`, Boolean(state.exists));
    } catch {
      // not known: no tag
    }
  });
  for (const tr of $('holders').querySelectorAll('tr[data-address]')) {
    if (contracts.get(`${url} ${tr.dataset.address}`) && !tr.querySelector('.tag')) tr.children[1].append(contractTag());
  }
}

async function read({ further = false } = {}) {
  let url;
  try {
    url = nodeUrl();
  } catch (e) {
    say(e.message, 'bad');
    return;
  }
  const token = $('token').value.trim();
  if (!token) {
    say('Pick a token from the list, or paste its address.', 'bad');
    return;
  }
  try {
    await addressBytes(token);
  } catch (e) {
    say(`That token address does not look right: ${e.message}.`, 'bad');
    return;
  }
  busy(true);
  controller = new AbortController();
  try {
    if (!further || !current || current.token !== token || current.url !== url) {
      say('Reading the token…');
      $('results').hidden = true;
      const chainId = await readChainId(url);
      const info = await readToken(url, token);
      current = { url, token, chainId, info, progress: newProgress(token, chainId), since: null };
      showCheck(token, info.symbol, chainId);
      const params = new URLSearchParams({ token });
      if ($('node').value !== 'https://api.koinos.io') params.set('node', url);
      history.replaceState(null, '', `?${params}`);
    }
    const { progress } = current;
    say('Reading the history…');
    await readMore(url, progress, {
      maxEntries: STEP,
      signal: controller.signal,
      onProgress: (p) => say(`Reading… ${n(entriesRead(p))} of ${n(p.top ?? 0)} history entries read, ${n(Object.keys(p.balances).length)} holders found.`),
    });
    if (!isComplete(progress)) current.since = await oldestReadTime(url, progress).catch(() => null);
    say(controller.signal.aborted ? 'Stopped. What was read so far is shown.' : 'Done.', 'ok');
    if (progress.failed.length) say(`Done, but ${progress.failed.length} balances could not be read (the node was busy). Press “Read further back” to try them again.`);
    await render();
  } catch (e) {
    say(plainError(e, 'Could not read this token: '), 'bad');
  } finally {
    controller = null;
    busy(false);
  }
}

function save() {
  if (!current) return;
  const { info, progress, url, chainId } = current;
  const file = toFile(summarize(progress, info), { chainId, node: url, activeSince: current.since ? new Date(current.since).toISOString() : null });
  const blob = new Blob([`${JSON.stringify(file, null, 2)}\n`], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `holders-${info.symbol ? info.symbol.replace(/[^A-Za-z0-9]/g, '') || 'token' : 'token'}-${progress.token}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function loadList() {
  try {
    const res = await fetch('../token-list/mainnet.json', { cache: 'no-cache' });
    const data = await res.json();
    if (validateList(data).length) throw new Error('bad list');
    list = data;
    // Every same-name token on chain (item 63), when the file is there and valid.
    const same = await fetch('../token-list/same-names.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (same && same.chainId === list.chainId && !validateSameNames(same).length) list.sameNames = same;
    const verified = list.tokens.filter((t) => tierOf(t) === 'verified');
    $('pick').replaceChildren(el('option', { value: '', text: 'Choose…' }), ...verified.map((t) => el('option', { value: t.address, text: `${t.symbol} (${t.name})` })));
  } catch {
    $('pick').replaceChildren(el('option', { value: '', text: 'The token list could not be loaded: paste an address below' }));
  }
}

function start() {
  $('pick').addEventListener('change', () => {
    if ($('pick').value) $('token').value = $('pick').value;
  });
  $('node').addEventListener('change', () => {
    $('own-node').hidden = $('node').value !== 'own';
  });
  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    read();
  });
  $('more').addEventListener('click', () => read({ further: true }));
  $('stop').addEventListener('click', () => controller?.abort());
  $('save').addEventListener('click', save);
  const params = new URLSearchParams(location.search);
  const token = params.get('token');
  const node = params.get('node');
  let ownNode = false;
  if (node) {
    const known = [...$('node').options].find((o) => o.value === node);
    if (known) $('node').value = node;
    else {
      $('node').value = 'own';
      $('own-node').hidden = false;
      $('own-node').value = node;
      ownNode = true;
    }
  }
  loadList().then(() => {
    if (token && isAddress(token)) {
      $('token').value = token;
      // A link that names another node only fills the form: you press the button yourself.
      if (ownNode) say('Check the node address, then press Read holders.');
      else read();
    }
  });
}

start();
