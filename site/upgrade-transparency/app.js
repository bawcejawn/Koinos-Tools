// Contract upgrades page. Reads code fingerprints, permissions and upload history from the official
// Koinos node. READ ONLY: no wallet, no key, nothing is signed or sent. Everything from the chain or
// a data file is shown as text (textContent), never as HTML, and only https:// links become clickable.

import {
  KOINOS_ADDRESS, compareStates, flagWords, isWebLink, mapLimit, noticeHours, noticeStatus, readContractState,
  readTxTime, readUploads, shortSha, upgradeRule, validateNotices, validateWatchlist, RECOMMENDED_NOTICE_HOURS,
} from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { sealedCodes } from '../lib/tools/contract-audit/src/lookup.js';
import { backupFetch } from '../lib/tools/kit/src/node-backup.js';
import { copyButton } from '../assets/copy.js';
import { plainError, isNetworkError } from '../assets/errors.js';
import { addContractPicker } from '../assets/token-picker.js';

const MAINNET_NODE = 'https://api.koinos.io';
const options = { fetchFn: backupFetch() }; // a second public node when the first is down or busy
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
// "2026-12-05" -> "Dec 5, 2026" (the date as written, not moved to another time zone).
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const shortAddr = (a) => `${a.slice(0, 6)}…${a.slice(-5)}`;

// Live chain reads are shared: each address is read once per page load.
const stateCache = new Map();
function stateOf(address) {
  if (!stateCache.has(address)) stateCache.set(address, readContractState(MAINNET_NODE, address, options));
  return stateCache.get(address);
}

let tokenLinks = new Map(); // address -> [{ name, url }]
let verified = new Map(); // codeSha256 -> source verification record summary
let watched = new Map(); // address -> watch list entry
// Which codes refuse every upload (a short list made from the code audit). If it does not load,
// those contracts just show as "Own rules".
const sealed = getJson('../known-contracts/sealed-codes.json', true).then(sealedCodes).catch(() => new Set());
async function ruleOf(state) {
  return upgradeRule(state, { sealed: Boolean(state.flags?.upload) && (await sealed).has(state.codeSha256) });
}

function verifiedNote(codeSha256) {
  const record = verified.get(codeSha256);
  if (!record) return null;
  return el('span', {}, el('span', { class: 'ok', text: record.edited ? 'Source verified, with a small change ' : 'Source verified ' }),
    el('a', { href: '../source-verification/', text: `(${record.name})` }));
}

// ---- Announced upgrades ----

function noticeCard(n, status) {
  const kind = n.kind === 'new-contract' ? 'New contract' : 'Upgrade';
  const badge = { done: 'pill pill-live', unexpected: 'pill bad', early: 'pill bad', waiting: 'pill pill-building', due: 'pill pill-building' }[status.key] ?? 'pill';
  const card = el('article', { class: 'card' },
    el('div', { class: 'meta' }, `${kind} · ${n.project}`, ' ', el('span', { class: badge, text: status.text })),
    el('h3', { text: n.name }),
    el('p', { text: n.summary }));
  const facts = el('ul', { class: 'notes' });
  facts.append(el('li', { text: `Announced ${day(n.announced)}` }));
  if (n.notBefore) {
    const hours = noticeHours(n);
    facts.append(el('li', { text: `Not before ${when(Date.parse(n.notBefore))}${hours !== null && hours < RECOMMENDED_NOTICE_HOURS && n.kind === 'upgrade' ? ` (short notice: ${hours} hours)` : ''}` }));
  }
  if (n.contract) facts.append(el('li', {}, 'Contract ', el('span', { class: 'addr', title: n.contract, text: shortAddr(n.contract) }), ' ', copyButton(n.contract)));
  if (n.to?.codeSha256) facts.append(el('li', {}, fingerprints(`New code ${shortSha(n.to.codeSha256)} `, verifiedNote(n.to.codeSha256))));
  if (n.to?.flags) {
    const rule = n.to.flags.upload ? 'its own code will decide who may upgrade it next' : 'one key will be able to upgrade it at any time';
    facts.append(el('li', { text: `After this, ${rule}.` }));
  }
  card.append(facts);
  const links = el('div', { class: 'links' });
  if (n.app?.url) links.append(link(n.app.url, 'Open the app'));
  if (n.app?.demo) links.append(link(n.app.demo, 'Demo'));
  if (n.app?.site) links.append(link(n.app.site, new URL(n.app.site).hostname));
  links.append(link(n.links.announcement, 'Announcement'));
  if (n.links.source) links.append(link(n.links.source, 'Source code'));
  if (n.links.changes) links.append(link(n.links.changes, 'What changes'));
  card.append(links);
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

// The short label for who can change a contract. The legend on the page explains each one once.
const RULE_BADGE = {
  system: { text: 'Governance vote', cls: 'badge badge-good' },
  sealed: { text: 'Sealed', cls: 'badge badge-good' },
  'own-rules': { text: 'Own rules', cls: 'badge' },
  'one-key': { text: 'Owner key', cls: 'badge badge-warn' },
  none: { text: 'No contract', cls: 'badge' },
};
// The answer to "Can someone change this contract?", in one line.
const SHORT_ANSWER = {
  sealed: 'No. Nobody can ever change it.',
  system: 'Only by a vote of the block producers.',
  'own-rules': 'Maybe. Its own code decides who can.',
  'one-key': 'Yes. Whoever holds its key can.',
};

function ruleBadge(rule) {
  const b = RULE_BADGE[rule.level];
  return el('span', { class: b.cls, title: rule.text, text: b.text });
}


const GROUPS = [
  { key: 'app', title: 'Apps', hint: 'Contracts behind Koinos apps and games.' },
  { key: 'system', title: 'System contracts', hint: 'Part of Koinos itself.' },
  { key: 'token', title: 'Tokens', hint: 'Every token on the verified token list.', folded: true },
];

function watchedCard(c) {
  const links = el('div', { class: 'links' });
  for (const a of tokenLinks.get(c.address) ?? []) links.append(link(a.url, a.name));
  if (c.app?.url) links.append(link(c.app.url, 'Open the app'));
  if (c.app?.demo) links.append(link(c.app.demo, 'Demo'));
  if (c.app?.site) links.append(link(c.app.site, new URL(c.app.site).hostname));
  if (c.changes) links.append(link(c.changes, 'What changed'));
  links.append(link(EXPLORER(c.address), 'KoinosScan'));
  return el('article', { class: 'card watch-card', 'data-address': c.address },
    el('div', { class: 'watch-head' }, el('h4', { text: c.name }), el('span', { class: 'badge', text: '…' })),
    el('p', { class: 'watch-status', text: 'Reading…' }),
    el('p', { class: 'watch-addr' },
      el('span', { class: 'addr', title: c.address, text: shortAddr(c.address) }), ' ', copyButton(c.address), ' ',
      el('button', { type: 'button', class: 'secondary copy-small', 'data-check': c.address, text: 'Details' })),
    links);
}

// What changed, one line each, starting with a capital letter.
// Each change in plain words; the code fingerprints stay, small, for whoever wants to compare them.
const fingerprints = (...kids) => el('details', { class: 'prints' }, el('summary', { text: 'Code fingerprints' }), el('p', { class: 'hint' }, ...kids));
function changeWords(ch) {
  if (ch.startsWith('code changed')) return ['Its code was replaced. ', fingerprints(`Code changed: ${ch.slice('code changed: '.length)}`)];
  const words = ch.replace(/^\w+ turned (on|off): /, 'New rule: ');
  return [words[0].toUpperCase() + words.slice(1)];
}

function changeList(changes) {
  return el('ul', { class: 'notes change-list' }, ...changes.map((ch) => el('li', {}, ...changeWords(ch))));
}

async function fillWatchedCard(card, c) {
  const status = card.querySelector('.watch-status');
  try {
    const state = await stateOf(c.address);
    card.querySelector('.watch-head .badge').replaceWith(ruleBadge(await ruleOf(state)));
    const changes = compareStates(c.known, state);
    const codeOnly = changes.length > 0 && changes.every((ch) => ch.startsWith('code changed'));
    const parts = [];
    if (!c.known) parts.push(el('span', { text: 'Not recorded yet' }));
    else if (!changes.length) parts.push(el('span', { class: 'ok', text: '✓ Same code' }), ` since ${day(c.known.checked)}`);
    else if (c.updatesOften && codeOnly) parts.push(el('span', { class: 'ok', text: '✓ New version' }), ` since ${day(c.known.checked)}`);
    else parts.push(el('span', { class: 'bad', text: '⚠ Changed' }), ` since ${day(c.known.checked)}`, changeList(changes));
    if (c.known?.codeRead === false && !changes.length) parts.push(' · ', el('span', { class: 'warn', text: 'new code, not read by us yet' }));
    if (verified.has(state.codeSha256)) parts.push(' · ', el('a', { href: '../source-verification/', text: verified.get(state.codeSha256).edited ? 'source verified, with a small change' : 'source verified' }));
    status.replaceChildren(...parts);
    if (c.updatesOften) lastUpdate(status, c.address);
    if (c.known && changes.length && !(c.updatesOften && codeOnly)) return 'changed';
    return c.known && changes.length ? 'updated' : 'same';
  } catch (e) {
    status.replaceChildren(el('span', { class: 'warn', text: isNetworkError(e) ? 'Could not reach a node right now.' : `Could not read it right now (${e.message}).` }));
    return 'unread';
  }
}

// One line for the whole list: did anything change that nobody expected?
function summarize(results) {
  const n = (kind) => results.filter((r) => r === kind).length;
  const parts = [];
  if (n('changed')) parts.push(el('span', { class: 'bad', text: `⚠ ${n('changed')} changed since we last looked: see the ⚠ cards below.` }));
  else if (n('unread') < results.length) parts.push(el('span', { class: 'ok', text: n('unread') ? `✓ Nothing unexpected changed in the ${results.length - n('unread')} we could read.` : '✓ Nothing unexpected changed.' }));
  if (n('updated')) parts.push(` ${n('updated')} that update${n('updated') === 1 ? 's' : ''} often ${n('updated') === 1 ? 'has' : 'have'} a new version.`);
  if (n('unread')) parts.push(el('span', { class: 'warn', text: ` ${n('unread')} could not be read right now. Reload the page to try again.` }));
  $('watch-summary').replaceChildren(...parts);
}

// The date of the newest code upload (for contracts that are updated often).
async function lastUpdate(status, address) {
  try {
    const { uploads } = await readUploads(MAINNET_NODE, address, { pages: 1, pageSize: 50, ...options });
    if (!uploads.length) return;
    const t = await readTxTime(MAINNET_NODE, uploads[0].tx, options);
    if (t?.time) status.append(el('span', { class: 'hint-inline', text: ` · last update ${day(new Date(t.time).toISOString().slice(0, 10))}` }));
  } catch { /* the date is extra: leave it out */ }
}

async function showWatched(list) {
  const box = $('watched');
  if (validateWatchlist(list).length) {
    box.replaceChildren(el('p', { class: 'bad', text: 'The watch list file has a problem, so it is not shown.' }));
    return;
  }
  $('count').textContent = `(${list.contracts.length})`;
  const cards = new Map();
  const sections = [];
  for (const g of GROUPS) {
    const members = list.contracts.filter((c) => c.group === g.key);
    if (!members.length) continue;
    const grid = el('div', { class: 'cards watch-grid' }, ...members.map((c) => {
      const card = watchedCard(c);
      cards.set(c, card);
      return card;
    }));
    const heading = `${g.title} (${members.length})`;
    sections.push(g.folded
      ? el('details', { class: 'watch-group', 'data-group': g.key }, el('summary', {}, el('strong', { text: heading }), ` · ${g.hint} Click to show or hide.`), grid)
      : el('section', { class: 'watch-group', 'data-group': g.key }, el('h3', { text: heading }), el('p', { class: 'hint', text: g.hint }), grid));
  }
  box.replaceChildren(...sections);
  let read = 0;
  const all = [...cards.keys()];
  const results = await mapLimit(all, 3, async (c) => {
    const result = await fillWatchedCard(cards.get(c), c);
    read += 1;
    if (read < all.length) $('watch-summary').textContent = `Checking each one now… ${read} of ${all.length}`;
    return result;
  });
  summarize(results);
  // No node answered: one line says so, and the cards that all say the same fold away.
  if (results.length && results.every((r) => r === 'unread')) box.replaceChildren(el('details', {}, el('summary', { text: 'Show the list anyway' }), ...sections));
  // A changed contract is never left inside a folded group.
  all.forEach((c, i) => { if (results[i] === 'changed') cards.get(c).closest('details')?.setAttribute('open', ''); });
}

// ---- Check a contract ----

function show(kind, ...parts) {
  $('answer').replaceChildren(el('div', { class: `answer ${kind}` }, ...parts.map((p) => (typeof p === 'string' ? el('p', { text: p }) : p))));
  $('answer').hidden = false;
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
    if (run === checking) show('danger', plainError(e, 'Could not read it: '));
    return;
  }
  if (run !== checking) return;
  if (!state.exists) {
    show('unsure', 'No contract runs at this address. It is a plain wallet, or nothing was uploaded to it.');
    return;
  }
  const rule = await ruleOf(state);
  if (run !== checking) return;
  const entry = watched.get(address);
  const parts = [];
  parts.push(el('p', { class: 'watch-head' }, el('strong', { text: entry ? entry.name : shortAddr(address) }), ruleBadge(rule)));
  parts.push(el('p', { class: 'answer-big' }, el('strong', { text: SHORT_ANSWER[rule.level] ?? '' })), el('p', {}, rule.text));
  const code = el('p', {}, 'Code ', el('span', { class: 'addr', title: state.codeSha256, text: shortSha(state.codeSha256) }), ' ', copyButton(state.codeSha256));
  const v = verifiedNote(state.codeSha256);
  if (v) code.append(' · ', v);
  if (entry?.known) {
    const changes = compareStates(entry.known, state);
    const expected = entry.updatesOften && changes.every((ch) => ch.startsWith('code changed'));
    parts.push(!changes.length
      ? el('p', { class: 'ok', text: `✓ Same code since ${day(entry.known.checked)}.` })
      : el('div', {}, el('p', { class: expected ? 'ok' : 'bad', text: `${expected ? '✓ New version' : '⚠ Changed'} since ${day(entry.known.checked)}:` }), changeList(changes)));
    if (entry.known.codeRead === false && !changes.length) parts.push(el('p', { class: 'warn', text: 'Block producers voted this code in. We have not read it yet.' }));
  }
  const flags = el('ul', { class: 'notes' });
  for (const f of ['upload', 'call', 'transaction']) flags.append(el('li', { text: flagWords(f, state.flags[f]) }));
  parts.push(el('details', { class: 'dev-details' }, el('summary', { text: 'For developers: permissions and code fingerprint' }), flags, code));
  const uploads = el('div', {}, el('p', { class: 'hint', text: 'Looking for code uploads in its history…' }));
  parts.push(uploads);
  show(rule.level === 'one-key' ? 'unsure' : 'good', ...parts);

  try {
    const found = await readUploads(MAINNET_NODE, address, { pages: 2, pageSize: 100, oldest: true, ...options });
    if (run !== checking) return;
    const partly = found.complete ? '' : ' Its history is long: only the newest and oldest parts were read, so an upgrade in between is not listed.';
    if (!found.uploads.length) {
      uploads.replaceChildren(el('p', { class: 'hint', text: `No code upload found in its history.${partly}` }));
      return;
    }
    const list = el('ul', {});
    for (const u of found.uploads) {
      const item = el('li', {}, `Code ${u.codeSha256 ? shortSha(u.codeSha256) : '(unknown)'}${u.codeSha256 === state.codeSha256 ? ' (running now)' : ''} · `,
        link(TX_EXPLORER(u.tx), 'transaction'));
      list.append(item);
      readTxTime(MAINNET_NODE, u.tx, options).then((t) => { if (t?.time) item.prepend(el('strong', { text: `${when(t.time)}: ` })); }).catch(() => {});
    }
    uploads.replaceChildren(el('p', {}, el('strong', { text: 'Code uploads (newest first):' })), list);
    // What changed between versions is on the contract diff page, not repeated here.
    if (found.uploads.length > 1) {
      const diff = new URL('../contract-diff/', location.href);
      diff.searchParams.set('a', address);
      uploads.append(el('p', {}, el('a', { href: diff.href, text: 'See what changed between these versions' })));
    }
    if (partly) uploads.append(el('p', { class: 'hint', text: partly.trim() }));
  } catch (e) {
    if (run === checking) uploads.replaceChildren(el('p', { class: 'hint', text: plainError(e, 'Could not read its history: ') }));
  }
}

$('check').addEventListener('click', () => check($('address').value));
addContractPicker($('address'));
$('address').addEventListener('keydown', (e) => { if (e.key === 'Enter') check($('address').value); });
document.addEventListener('click', (event) => {
  const demo = event.target.closest('[data-demo], [data-check]');
  if (!demo) return;
  const address = demo.dataset.demo ?? demo.dataset.check;
  $('address').value = address;
  check(address);
  if (demo.dataset.check) $('address').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// A link to one contract (?address=1...), once the lists that name it are here.
let linked = new URLSearchParams(location.search).get('address');
function openLinked() {
  if (!linked) return;
  $('address').value = linked.trim().slice(0, 40);
  linked = null;
  check($('address').value);
}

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
  $('updated').textContent = `Announcements updated ${day(notices.updated)} · watch list updated ${day(list.updated)}.`;
  openLinked();
  await Promise.all([showNotices(notices), showWatched(list)]);
})().catch((e) => {
  openLinked(); // one contract can still be read without the lists
  $('watched').replaceChildren(el('p', { class: 'bad', text: 'The watch list did not load. Reload the page to try again.' }));
  $('notices').replaceChildren(el('p', { class: 'bad', text: `Could not load the page's data: ${e.message}` }));
});
