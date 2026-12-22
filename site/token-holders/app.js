// Token holders and supply. Your browser reads the token's history and balances straight from a
// Koinos node (read only). Everything from the chain is shown as text (textContent), never as HTML.
// Nothing is signed or sent; no wallet is used.

import { addTokenPicker } from '../assets/token-picker.js';
import { normalizeNodeUrl } from '../lib/tools/health-board/src/health.js';
import {
  MAINNET_CHAIN_ID, concentrationWords, entriesRead, formatAmount, formatShare, historyLength, isAddress, isComplete, newProgress, oldestReadTime, rankOf, readChainId, readMore, readToken, summarize, toFile,
} from '../lib/tools/token-holders/src/holders.js';
import { checkToken, tierOf, validateList } from '../lib/tools/token-list/src/token-list.js';
import { validateSameNames } from '../lib/tools/token-list/src/same-names.js';
import { addressBytes, mapLimit, readContractState } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { labelCells } from '../assets/stack-table.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { plainText } from '../lib/tools/kit/src/text.js';
import { checkAgainstNow, lastEntryAtBlock, newSnapshot, replay, snapshotCsv, snapshotDone, snapshotFile } from '../lib/tools/token-holders/src/snapshot.js';

const $ = (id) => document.getElementById(id);
const STEP = 20_000; // older history entries read per press
const SHOWN = 100; // rows in the table
const CONTRACT_CHECKS = 20; // largest holders checked for "is this a contract?"
// How spread out the coins are, and always the one account that holds a lot, whatever is added after it.
const headWords = (s) => `${concentrationWords(s)}${s.enough && s.concentration.top1 > 0.2 && s.concentration.top1 <= 0.5 ? ` But one account alone holds ${formatShare(s.concentration.top1)}.` : ''}`;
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
  $('read').disabled = $('try').disabled = on;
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
  for (const w of r.warnings) box.append(el('p', { class: 'notes', text: plainText(w) }));
}

const contractTag = () => el('span', { class: 'pill tag', text: 'Contract' });

function stat(label, value) {
  return el('div', { class: 'card' }, el('p', { class: 'meta', text: label }), el('h3', { text: value }));
}

/** Upgrade pass: one bar of who holds the supply (largest 1, next 9, next 90, everyone else). Pure numbers in. */
export function shareParts(c) {
  const clamp = (x) => Math.min(1, Math.max(0, Number(x) || 0));
  const top1 = clamp(c.top1); const top10 = Math.max(top1, clamp(c.top10)); const top100 = Math.max(top10, clamp(c.top100));
  return [
    { label: 'Largest holder', share: top1, cls: 'sb-1' },
    { label: 'Next 9', share: top10 - top1, cls: 'sb-10' },
    { label: 'Next 90', share: top100 - top10, cls: 'sb-100' },
    { label: 'Everyone else', share: 1 - top100, cls: 'sb-rest' },
  ];
}

function shareBar(s) {
  const box = $('share-bar');
  if (!s.enough) { box.hidden = true; return; }
  const parts = shareParts(s.concentration);
  const bar = el('div', { class: 'sb-track', role: 'img', 'aria-label': parts.map((p) => `${p.label} ${formatShare(p.share)}`).join(', ') });
  for (const p of parts) {
    const seg = el('span', { class: `sb-seg ${p.cls}`, title: `${p.label}: ${formatShare(p.share)}` });
    seg.style.width = `${(p.share * 100).toFixed(2)}%`;
    bar.append(seg);
  }
  const key = el('p', { class: 'sb-key' }, ...parts.flatMap((p) => [el('span', { class: `sb-dot ${p.cls}`, 'aria-hidden': 'true' }), ` ${p.label} ${formatShare(p.share)}  `]));
  box.replaceChildren(el('p', { class: 'hint', text: 'Who holds the supply:' }), bar, key);
  box.hidden = false;
}

let showAll = false;
$('all-holders').addEventListener('click', () => {
  showAll = true;
  for (const tr of $('holders').rows) tr.hidden = false;
  $('all-holders').hidden = true;
});

async function render() {
  const { info, progress, url, token } = current;
  const s = summarize(progress, info);
  const sym = info.symbol || 'tokens';
  $('results').hidden = false;
  const c = s.concentration;
  $('big-line').textContent = !s.holderCount ? 'No holders found yet.'
    : !s.enough ? `${n(s.holderCount)} holders found so far.`
      : s.holderCount <= 10 ? `${s.holderCount === 1 ? 'One account holds' : `All ${s.holderCount} holders together hold`} ${formatShare(s.heldShare)} of it.`
        : `The 10 largest accounts hold ${formatShare(c.top10)} of it.`;
  $('big').className = `answer ${!s.enough ? 'unsure' : c.top10 > 0.5 || c.top1 > 0.2 ? 'unsure' : 'good'}`;
  $('words').textContent = headWords(s);
  $('stats').replaceChildren(
    // Some system tokens (old KOIN) do not tell a read their supply: show what the holders found so far hold instead.
    stat(info.totalSupply === null ? 'Held by holders found' : 'Total supply', `${formatAmount(s.totalSupply, s.decimals)} ${sym}`),
    stat(s.complete ? 'Holders' : 'Holders found so far', n(s.holderCount)),
    ...(s.enough ? [] : [stat('Shares of the supply', 'Not enough read yet')]),
  );
  $('more-stats').hidden = !s.enough;
  $('more-numbers').replaceChildren(
    ...(s.enough ? [
      stat('Largest holder', formatShare(s.concentration.top1)),
      stat('Largest 10', formatShare(s.concentration.top10)),
      stat('Largest 100', formatShare(s.concentration.top100)),
      stat('Accounts holding half', s.concentration.toHalf === null ? '–' : n(s.concentration.toHalf)),
    ] : []),
  );
  shareBar(s);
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
  labelCells($('holders'));
  // The ten largest answer the question; the rest is one press away.
  const later = [...$('holders').rows].slice(10);
  for (const tr of later) tr.hidden = !showAll;
  $('all-holders').hidden = showAll || !later.length;
  $('all-holders').textContent = `Show the next ${later.length} holders`;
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
  // A pool or a bridge at the top is not one person who can sell it all: say how many of the 10 are contracts.
  const programs = rows.slice(0, 10).filter((h) => contracts.get(`${url} ${h.address}`)).length;
  if (current?.token === token && s.enough && programs) $('words').textContent = `${headWords(s)} ${programs} of the 10 largest ${programs === 1 ? 'is a contract' : 'are contracts'}, such as a swap pool, not a person.`;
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
      showAll = false;
      $('results').hidden = true;
      const chainId = await readChainId(url);
      const info = await readToken(url, token);
      current = { url, token, chainId, info, progress: newProgress(token, chainId), since: null };
      showCheck(token, info.saidSymbol ?? info.symbol, chainId);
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

// ---------- holder snapshot at a past block (item 88) ----------

const SNAP_MAX = 20_000; // history entries a browser may replay; bigger tokens use the command line
let snapshot = null; // the finished file
let snapController = null;

function snapCommand() {
  const token = $('token').value.trim() || '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
  const block = /^\d+$/.test($('snap-block').value.trim()) ? $('snap-block').value.trim() : '41649700';
  $('snap-run').textContent = `npm run token-holders -- ${isAddress(token) ? token : '<token address>'} --at-block ${block}`;
}

const snapSay = (text, cls = '') => {
  $('snap-status').className = `result ${cls}`.trim();
  $('snap-status').textContent = text;
};

function download(name, text, type) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function makeSnapshot() {
  snapCommand();
  $('snap-result').hidden = true;
  snapshot = null;
  let url;
  try {
    url = nodeUrl();
  } catch (e) {
    snapSay(e.message, 'bad');
    return;
  }
  const token = $('token').value.trim();
  const text = $('snap-block').value.trim().replace(/[,_ ]/g, '');
  if (!isAddress(token)) return snapSay('Pick a token above first, or paste its address.', 'bad');
  if (!/^\d{1,12}$/.test(text) || Number(text) < 1) return snapSay('Type a block number, like 41649700.', 'bad');
  const block = Number(text);
  $('snap').disabled = true;
  $('snap-stop').hidden = false;
  snapController = new AbortController();
  try {
    snapSay('Reading the token…');
    const chainId = await readChainId(url);
    const info = await readToken(url, token);
    const length = await historyLength(url, token);
    if (length > SNAP_MAX) {
      snapSay(`${info.symbol ?? 'This token'} has ${n(length)} history entries: too many for a browser. Copy the command below and run it on your computer.`, 'warn');
      return;
    }
    snapSay(`Finding block ${n(block)} in ${n(length)} history entries…`);
    const p = newSnapshot(token, block, await lastEntryAtBlock(url, token, block, length), chainId);
    await replay(url, p, { signal: snapController.signal, onProgress: () => snapSay(`Adding up… ${n(p.next)} of ${n(p.lastSeq + 1)} entries.`) });
    if (!snapshotDone(p)) {
      snapSay('Stopped. Nothing was saved: press Make snapshot to start again.', 'warn');
      return;
    }
    const checked = p.lastSeq === length - 1 && length > 0 ? await checkAgainstNow(url, p) : null;
    snapshot = snapshotFile(p, info, { chainId, node: url, checked });
    const d = info.decimals ?? 0;
    $('snap-rows').replaceChildren(...snapshot.holders.slice(0, SHOWN).map((h, i) => el('tr', {},
      el('td', { text: String(i + 1) }),
      el('td', {}, el('a', { href: EXPLORER(h.address), target: '_blank', rel: 'noopener noreferrer', class: 'addr', text: h.address })),
      el('td', { text: `${formatAmount(h.balance, d)} ${info.symbol ?? ''}`.trim() }))));
    $('snap-result').hidden = false;
    if (checked?.mismatches.length) snapSay(`Warning: ${checked.mismatches.length} of the largest balances do not match the token now, so this token moves coins without telling. Don't use this snapshot.`, 'bad');
    else snapSay(`At the end of block ${n(block)}: ${n(snapshot.holderCount)} holders, ${formatAmount(snapshot.heldTotal, d)} ${info.symbol ?? ''} in all.${checked ? ' Checked against the token now: it matches.' : ''}`, 'ok');
  } catch (e) {
    snapSay(plainError(e, 'Could not make the snapshot: '), 'bad');
  } finally {
    snapController = null;
    $('snap').disabled = false;
    $('snap-stop').hidden = true;
  }
}

function saveSnapshot(kind) {
  if (!snapshot) return;
  const name = `holders-${(snapshot.symbol ?? 'token').replace(/[^A-Za-z0-9]/g, '') || 'token'}-at-${snapshot.atBlock}`;
  if (kind === 'csv') download(`${name}.csv`, snapshotCsv(snapshot), 'text/csv');
  else download(`${name}.json`, `${JSON.stringify(snapshot, null, 2)}\n`, 'application/json');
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
  // UP: a real token that is quick enough to read, for someone just looking.
$('try').addEventListener('click', () => {
  $('token').value = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
  read();
});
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
  $('snap-form').addEventListener('submit', (e) => {
    e.preventDefault();
    makeSnapshot();
  });
  $('snap-stop').addEventListener('click', () => snapController?.abort());
  $('snap-json').addEventListener('click', () => saveSnapshot('json'));
  $('snap-csv').addEventListener('click', () => saveSnapshot('csv'));
  for (const id of ['token', 'snap-block']) $(id).addEventListener('input', snapCommand);
  $('pick').addEventListener('change', snapCommand);
  const atBlock = new URLSearchParams(location.search).get('block');
  if (atBlock && /^\d{1,12}$/.test(atBlock)) { $('snap-block').value = atBlock; $('past').open = true; }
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
      $('node-fold').open = true; // a link that names another node must show it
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

// Upgrade pass: where one wallet stands among the holders read so far.
function findMe() {
  const box = $('mine-status');
  const address = $('mine').value.trim();
  if (!current) { box.textContent = 'Read the holders first.'; return; }
  if (!isAddress(address)) { box.textContent = 'Paste a Koinos address (it starts with 1).'; return; }
  const r = rankOf(current.progress, current.info, address);
  const sym = current.info.symbol ?? '';
  const sofar = isComplete(current.progress) ? '' : ' (among the holders read so far)';
  box.textContent = r
    ? `Number ${r.rank.toLocaleString('en-US')} of ${r.of.toLocaleString('en-US')} holders${sofar}: ${formatAmount(r.balance, current.info.decimals)} ${sym}, ${formatShare(r.share)} of the supply.`
    : `This wallet holds no ${sym || 'tokens'}${sofar}.`;
}
$('find-me').addEventListener('click', findMe);
$('mine').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); findMe(); } });

addTokenPicker(document.getElementById('token'));
