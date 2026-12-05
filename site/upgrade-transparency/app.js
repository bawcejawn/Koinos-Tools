// Contract upgrades page. Reads code fingerprints, permissions and upload history from the official
// Koinos node. READ ONLY: no wallet, no key, nothing is signed or sent. Everything from the chain or
// a data file is shown as text (textContent), never as HTML, and only https:// links become clickable.

import {
  KOINOS_ADDRESS, compareStates, flagWords, isWebLink, mapLimit, noticeHours, noticeStatus, readContractState,
  readTxTime, readUploads, shortSha, upgradeRule, validateNotices, validateWatchlist, RECOMMENDED_NOTICE_HOURS,
} from '../lib/tools/upgrade-transparency/src/upgrades.js';

const MAINNET_NODE = 'https://api.koinos.io';
const $ = (id) => document.getElementById(id);
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const TX_EXPLORER = (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

// Only https:// links ever become clickable, and they say where they go.
function link(url, text, { showHost = false } = {}) {
  if (!isWebLink(url)) return document.createTextNode(text);
  const label = showHost ? `${text} (${new URL(url).hostname})` : text;
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: label });
}

function copyButton(text) {
  return el('button', { type: 'button', class: 'secondary copy-small', 'data-copy-text': text, text: 'Copy' });
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy-text]');
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset.copyText);
    button.textContent = 'Copied ✓';
  } catch {
    button.textContent = 'Select and press Ctrl+C';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 2000);
});

async function getJson(path, optional = false) {
  try {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    if (optional) return null;
    throw e;
  }
}

const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// Live chain reads are shared: each address is read once per page load.
const stateCache = new Map();
function stateOf(address) {
  if (!stateCache.has(address)) stateCache.set(address, readContractState(MAINNET_NODE, address));
  return stateCache.get(address);
}

let tokenLinks = new Map(); // address -> [{ name, url }]
let verified = new Map(); // codeSha256 -> source verification record summary
let watched = new Map(); // address -> watch list entry

function appLinks(app) {
  const box = el('span', { class: 'links' });
  if (app?.url) box.append(link(app.url, 'Open the app', { showHost: true }));
  if (app?.demo) box.append(link(app.demo, 'Try the demo', { showHost: true }));
  if (app?.site) box.append(link(app.site, 'Project website', { showHost: true }));
  return box;
}

function verifiedNote(codeSha256) {
  const record = verified.get(codeSha256);
  if (!record) return null;
  return el('span', {}, el('span', { class: 'ok', text: 'Source verified ' }),
    el('a', { href: '../source-verification/', text: `(${record.name})` }));
}

// ---- Coming up ----

function noticeCard(n, status) {
  const kind = n.kind === 'new-contract' ? 'New contract' : 'Upgrade';
  const badge = { done: 'pill pill-live', unexpected: 'pill bad', waiting: 'pill pill-building', due: 'pill pill-building' }[status.key] ?? 'pill';
  const card = el('article', { class: 'card' },
    el('div', { class: 'meta' }, `${kind} · ${n.project}`, ' ', el('span', { class: badge, text: status.text })),
    el('h3', { text: n.name }),
    el('p', { text: n.summary }));
  const facts = el('ul', { class: 'notes' });
  facts.append(el('li', { text: `Announced ${n.announced}` }));
  if (n.notBefore) {
    const hours = noticeHours(n);
    facts.append(el('li', { text: `Not before ${when(Date.parse(n.notBefore))}${hours !== null && hours < RECOMMENDED_NOTICE_HOURS && n.kind === 'upgrade' ? ` (short notice: ${hours} hours)` : ''}` }));
  }
  if (n.contract) facts.append(el('li', {}, 'Contract ', el('span', { class: 'addr', text: n.contract }), ' ', copyButton(n.contract)));
  if (n.to?.codeSha256) facts.append(el('li', {}, `New code fingerprint ${shortSha(n.to.codeSha256)} `, verifiedNote(n.to.codeSha256)));
  if (n.to?.flags) {
    const rule = n.to.flags.upload ? 'its own code will decide who may upgrade it next' : 'one key will be able to upgrade it at any time';
    facts.append(el('li', { text: `After this, ${rule}.` }));
  }
  card.append(facts);
  const links = appLinks(n.app);
  links.append(link(n.links.announcement, 'Announcement'));
  if (n.links.source) links.append(link(n.links.source, 'Source code'));
  if (n.links.changes) links.append(link(n.links.changes, 'What changes'));
  card.append(el('p', {}, links));
  return card;
}

async function showNotices(file) {
  const box = $('notices');
  const { errors } = validateNotices(file);
  if (errors.length) {
    box.replaceChildren(el('p', { class: 'bad', text: 'The announcements file has a problem, so it is not shown.' }));
    return;
  }
  const order = { announced: 0, planned: 1, done: 2, cancelled: 3 };
  const notices = [...file.notices].sort((a, b) => order[a.status] - order[b.status] || b.announced.localeCompare(a.announced));
  if (!notices.length) {
    box.replaceChildren(el('p', { text: 'Nothing announced right now.' }));
    return;
  }
  box.replaceChildren(...notices.map((n) => noticeCard(n, noticeStatus(n, null))));
  // Then the live status from the chain (done, or changed to something else).
  await mapLimit(notices, 3, async (n, i) => {
    if (!n.contract) return;
    try {
      const state = await stateOf(n.contract);
      box.children[i].replaceWith(noticeCard(n, noticeStatus(n, state)));
    } catch { /* keep the card without live status */ }
  });
}

// ---- Watched contracts ----

function ruleCell(state) {
  const rule = upgradeRule(state);
  const cls = { 'one-key': 'bad', system: 'ok' }[rule.level] ?? '';
  const short = { 'one-key': 'One key, any time', system: 'Governance vote', 'own-rules': 'Its own rules', none: 'No contract' }[rule.level];
  return el('td', {}, el('span', { class: cls, text: short }), el('div', { class: 'hint', text: rule.text }));
}

function watchedRow(c) {
  const links = el('div', { class: 'links' });
  for (const a of tokenLinks.get(c.address) ?? []) links.append(link(a.url, a.name));
  if (c.app) links.append(appLinks(c.app));
  if (c.changes) links.append(link(c.changes, 'What changed'));
  links.append(link(EXPLORER(c.address), 'KoinosScan'));
  const history = el('button', { type: 'button', class: 'secondary copy-small', 'data-check': c.address, text: 'History' });
  return el('tr', { 'data-address': c.address },
    el('td', {}, el('strong', { text: c.name }), el('br'), el('span', { class: 'addr', text: c.address }), el('br'), copyButton(c.address), ' ', history),
    el('td', { class: 'code-now', text: 'Reading…' }),
    el('td', { text: '' }),
    el('td', {}, links));
}

async function fillWatchedRow(row, c) {
  try {
    const state = await stateOf(c.address);
    const changes = compareStates(c.known, state);
    const code = el('td', { class: 'code-now' });
    const codeOnly = changes.length > 0 && changes.every((ch) => ch.startsWith('code changed'));
    if (!c.known) code.append(el('span', { text: `${shortSha(state.codeSha256)} (not recorded yet)` }));
    else if (c.updatesOften && codeOnly) {
      // Its project ships updates often: a new version is news, shown with its date.
      code.append(el('span', { class: 'ok', text: 'Updated since ' + c.known.checked }), el('div', { class: 'hint', text: `Now ${shortSha(state.codeSha256)}` }));
    } else if (changes.length) {
      code.append(el('span', { class: 'bad', text: 'Changed since ' + c.known.checked }));
      for (const ch of changes) code.append(el('div', { class: 'hint', text: ch }));
    } else code.append(el('span', { class: 'ok', text: 'Same as on ' + c.known.checked }), el('div', { class: 'hint', text: shortSha(state.codeSha256) }));
    const v = verifiedNote(state.codeSha256);
    if (v) code.append(el('div', {}, v));
    if (c.updatesOften) code.append(el('div', { class: 'hint', text: 'Its project updates it often.' }));
    row.children[1].replaceWith(code);
    row.children[2].replaceWith(ruleCell(state));
    if (c.updatesOften) lastUpdate(code, c.address);
  } catch (e) {
    row.children[1].replaceWith(el('td', { class: 'code-now', text: `Could not read it: ${e.message}` }));
  }
}

// The date of the newest code upload (for contracts that are updated often).
async function lastUpdate(cell, address) {
  try {
    const { uploads } = await readUploads(MAINNET_NODE, address, { pages: 1, pageSize: 50 });
    if (!uploads.length) return;
    const t = await readTxTime(MAINNET_NODE, uploads[0].tx);
    if (t?.time) cell.append(el('div', { class: 'hint', text: `Last code update: ${when(t.time)}` }));
  } catch { /* the date is extra: leave it out */ }
}

async function showWatched(list) {
  const body = $('watched');
  if (validateWatchlist(list).length) {
    body.replaceChildren(el('tr', {}, el('td', { colspan: '4', class: 'bad', text: 'The watch list file has a problem, so it is not shown.' })));
    return;
  }
  const rows = list.contracts.map(watchedRow);
  body.replaceChildren(...rows);
  $('count').textContent = `(${list.contracts.length})`;
  await mapLimit(list.contracts, 3, (c, i) => fillWatchedRow(rows[i], c));
}

// ---- Check a contract ----

function show(kind, ...parts) {
  $('answer').replaceChildren(el('div', { class: `answer ${kind}` }, ...parts.map((p) => (typeof p === 'string' ? el('p', { text: p }) : p))));
}

let checking = 0;
async function check(address) {
  const run = ++checking;
  address = String(address ?? '').trim();
  if (!KOINOS_ADDRESS.test(address)) {
    show('danger', 'That is not a Koinos address. It starts with 1 and has 26 to 35 letters and digits.');
    return;
  }
  show('unsure', 'Reading the chain…');
  let state;
  try {
    state = await stateOf(address);
  } catch (e) {
    stateCache.delete(address);
    if (run === checking) show('danger', `Could not read it: ${e.message}`);
    return;
  }
  if (run !== checking) return;
  if (!state.exists) {
    show('unsure', 'No contract runs at this address. It is a plain wallet, or nothing was uploaded to it.');
    return;
  }
  const rule = upgradeRule(state);
  const entry = watched.get(address);
  const parts = [];
  parts.push(el('p', {}, el('strong', { text: entry ? entry.name : 'Contract ' }), entry ? ' ' : el('span', { class: 'addr', text: address })));
  parts.push(el('p', {}, `Code fingerprint now: `, el('span', { class: 'addr', text: state.codeSha256 }), ' ', copyButton(state.codeSha256)));
  const v = verifiedNote(state.codeSha256);
  if (v) parts.push(el('p', {}, v));
  if (entry?.known) {
    const changes = compareStates(entry.known, state);
    parts.push(changes.length
      ? el('p', { class: 'bad', text: `Changed since we recorded it on ${entry.known.checked}: ${changes.join('; ')}.` })
      : el('p', { class: 'ok', text: `Same as when we recorded it on ${entry.known.checked}.` }));
  }
  parts.push(el('p', {}, el('strong', { text: 'Who can change it: ' }), rule.text));
  const flags = el('ul', { class: 'notes' });
  for (const f of ['upload', 'call', 'transaction']) flags.append(el('li', { text: flagWords(f, state.flags[f]) }));
  parts.push(flags);
  const uploads = el('div', {}, el('p', { text: 'Looking for recent uploads in its history…' }));
  parts.push(uploads);
  show(rule.level === 'one-key' ? 'unsure' : 'good', ...parts);

  try {
    const found = await readUploads(MAINNET_NODE, address, { pages: 2, pageSize: 100, oldest: true });
    if (run !== checking) return;
    const partly = found.complete ? '' : ' Its history is long, so only its newest and oldest parts were read: an upgrade in between would not be listed.';
    if (!found.uploads.length) {
      uploads.replaceChildren(el('p', { class: 'hint', text: `No code upload found in its history.${partly}` }));
      return;
    }
    const list = el('ul', {});
    for (const u of found.uploads) {
      const item = el('li', {}, `${u.codeSha256 ? shortSha(u.codeSha256) : 'unknown code'}${u.codeSha256 === state.codeSha256 ? ' (running now)' : ''}, upload permission ${u.flags.upload ? 'its own code' : 'its key'} · `,
        link(TX_EXPLORER(u.tx), 'transaction'));
      list.append(item);
      readTxTime(MAINNET_NODE, u.tx).then((t) => { if (t?.time) item.prepend(`${when(t.time)}: `); }).catch(() => {});
    }
    uploads.replaceChildren(el('p', {}, el('strong', { text: 'Code uploads (newest first):' })), list);
    if (partly) uploads.append(el('p', { class: 'hint', text: partly.trim() }));
  } catch (e) {
    if (run === checking) uploads.replaceChildren(el('p', { class: 'hint', text: `Could not read its history: ${e.message}` }));
  }
}

$('check').addEventListener('click', () => check($('address').value));
$('address').addEventListener('keydown', (e) => { if (e.key === 'Enter') check($('address').value); });
document.addEventListener('click', (event) => {
  const demo = event.target.closest('[data-demo], [data-check]');
  if (!demo) return;
  const address = demo.dataset.demo ?? demo.dataset.check;
  $('address').value = address;
  check(address);
  if (demo.dataset.check) $('address').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// ---- start ----

(async () => {
  const [notices, list, tokens, records] = await Promise.all([
    getJson('notices.json'),
    getJson('watchlist.json'),
    getJson('../token-list/mainnet.json', true),
    getJson('../source-verification/records/index.json', true),
  ]);
  for (const t of tokens?.tokens ?? []) {
    const links = (t.apps ?? []).filter((a) => isWebLink(a.url)).map((a) => ({ name: a.name, url: a.url }));
    if (isWebLink(t.website)) links.push({ name: 'Website', url: t.website });
    tokenLinks.set(t.address, links);
  }
  for (const r of records?.records ?? []) if (typeof r?.codeSha256 === 'string' && typeof r.name === 'string') verified.set(r.codeSha256, r);
  watched = new Map((list.contracts ?? []).map((c) => [c.address, c]));
  $('updated').textContent = `Announcements updated ${notices.updated}; watch list updated ${list.updated}.`;
  await Promise.all([showNotices(notices), showWatched(list)]);
})().catch((e) => {
  $('notices').replaceChildren(el('p', { class: 'bad', text: `Could not load the page's data: ${e.message}` }));
});
