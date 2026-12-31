// Node and block producer health board. Your browser asks each node for its newest block (read
// only), and the page also shows what the last published check found (data/latest.json and
// data/history.json, published with the site). Everything from a node or a file is shown as text
// (textContent), never as HTML. Nothing is signed or sent; no wallet is used.

import { labelCells } from '../assets/stack-table.js';
import { LIMITS, STATUS_TEXT, assess, checkNode, isAddress, normalizeNodeUrl, pickReadNode, producerStats, rateNodes, readRecentBlocks, validateNodeList } from '../lib/tools/health-board/src/health.js';
import { LATEST_FORMAT, parseHistory, uptime } from '../lib/tools/health-board/src/history.js';
import { CARD_RULES, VERDICT_TEXT, parseNames, producerCards, readVhp } from '../lib/tools/health-board/src/cards.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { copyButton } from '../assets/copy.js';

const $ = (id) => document.getElementById(id);
const STORE_NODES = 'health-board:my-nodes';
const STORE_PRODUCERS = 'health-board:my-producers';
const WATCH_EVERY_MS = 60_000;
const OLD_CHECK_MS = 2 * 3600_000;
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

let list = null;
let history = null;
let names = {};
let watchTimer = null;
let lastAlertKeys = null;
let checking = false;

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

export function ago(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '–';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min ago`;
  if (s < 48 * 3600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const percent = (share) => (share === null ? '–' : `${(share * 100).toFixed(share >= 0.995 || share < 0.1 ? 0 : 1)}%`);
const statusClass = (status) => (status === 'ok' ? 'ok' : status === 'slow' || status === 'behind' ? 'warn' : 'bad');

const MAX_SAVED = 20; // nodes, and producers, each person can add in this browser

function loadSaved(key, check) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter(check).slice(0, MAX_SAVED) : [];
  } catch {
    return [];
  }
}
// Saves a list; returns a plain problem, or null when it was saved.
function saveList(key, items) {
  if (items.length > MAX_SAVED) return `You can add up to ${MAX_SAVED}. Press "Forget my nodes and producers" to start over.`;
  try {
    localStorage.setItem(key, JSON.stringify(items));
    return null;
  } catch {
    return 'This browser does not let the page keep data (private mode?), so it was not saved.';
  }
}
const goodUrl = (u) => {
  try {
    return typeof u === 'string' && normalizeNodeUrl(u) === u;
  } catch {
    return false;
  }
};
const myNodes = () => loadSaved(STORE_NODES, goodUrl);
const myProducers = () => loadSaved(STORE_PRODUCERS, isAddress);

function setStatus(text, cls = '') {
  const s = $('status');
  s.className = `result ${cls}`.trim();
  s.textContent = text;
}

// --- The scheduled check (run on the site owner's computer, published with the site) -------------------------------------------------

async function loadScheduled() {
  const box = $('github');
  box.replaceChildren();
  let latest = null;
  try {
    const [l, h] = await Promise.all([fetch('data/latest.json', { cache: 'no-cache' }), fetch('data/history.json', { cache: 'no-cache' })]);
    if (l.ok) latest = await l.json();
    history = h.ok ? parseHistory(await h.json(), { nodeUrls: list.nodes.map((n) => n.url) }) : null;
  } catch {
    latest = null;
  }
  if (!latest || latest.format !== LATEST_FORMAT || !Number.isSafeInteger(latest.checkedAt)) {
    box.append(el('p', { class: 'hint', text: 'No scheduled check has been published yet. Press "Check now" to check from your browser.' }));
    return;
  }
  const age = Date.now() - latest.checkedAt;
  box.append(el('p', {}, 'The scheduled check last ran ', el('strong', { text: ago(age) }), ` (${new Date(latest.checkedAt).toLocaleString()}).`,
    history ? ` ${history.entries.length} checks kept, back to ${history.entries.length ? new Date(history.entries[0].t).toLocaleDateString() : '–'}.` : ''));
  if (age > OLD_CHECK_MS) {
    box.append(el('p', { class: 'notice', text: `This check is old (${ago(age)}). The live check at the top is newer: your browser asks the nodes itself.` }));
  }
  const alerts = Array.isArray(latest.alerts) ? latest.alerts.filter((a) => a && typeof a.text === 'string').slice(0, 20) : [];
  if (alerts.length) {
    box.append(el('p', { text: 'Problems it found then:' }), el('ul', {}, ...alerts.map((a) => el('li', { text: a.text }))));
  } else {
    box.append(el('p', { class: 'ok', text: 'It found no problems then.' }));
  }
}

// --- Checking from this browser --------------------------------------------------------------------

function allNodes() {
  return [
    ...list.nodes.map((n) => ({ ...n, mine: false })),
    ...myNodes().filter((u) => !list.nodes.some((n) => n.url === u)).map((url) => ({ name: url.replace(/^https?:\/\//, ''), url, operator: 'Added by you', mine: true })),
  ];
}

function renderNodes(rated) {
  const body = $('nodes');
  body.replaceChildren();
  for (const n of rated) {
    const up = history && !n.mine ? uptime(history, n.url) : null;
    const status = el('td', {}, el('span', { class: statusClass(n.status), text: STATUS_TEXT[n.status] }));
    if (!n.ok) status.append(el('br'), el('small', { text: n.message }));
    else if (n.status === 'behind') status.append(el('br'), el('small', { text: `${n.behind} blocks behind` }));
    const remove = n.mine ? el('button', { type: 'button', class: 'secondary', text: 'Remove' }) : null;
    remove?.addEventListener('click', () => {
      saveList(STORE_NODES, myNodes().filter((u) => u !== n.url));
      checkNow();
    });
    body.append(el('tr', {},
      el('td', {}, el('strong', { text: n.name }), el('br'), el('small', { text: `${n.url} · ${n.operator}` })),
      status,
      el('td', { text: n.ok ? n.height.toLocaleString('en-US') : '–' }),
      el('td', { text: n.ok ? ago(n.ageMs) : '–' }),
      el('td', { text: `${(n.latencyMs / 1000).toFixed(1)} s` }),
      el('td', { text: up && up.checks ? `${percent(up.share)} of ${up.checks} checks` : n.mine ? 'Only checked here' : '–' }),
      el('td', {}, remove),
    ));
  }
  labelCells(body);
}

const VERDICT_CLASS = { ahead: 'pill-ok', 'on-track': 'pill-ok', behind: 'pill-warning', silent: 'pill-danger', unsure: '' };
const vhpText = (v) => `${Math.round(Number(v / 100_000_000n)).toLocaleString('en-US')} VHP`;

// One report card per producer and burn pool (item 98): blocks made, what its VHP suggests, two weeks of checks.
function renderProducers(stats, watch, vhp = {}) {
  const box = $('producers');
  const w = stats.window;
  $('producers-note').textContent = w.blocks
    ? `The last ${w.blocks.toLocaleString('en-US')} blocks (${w.fromHeight.toLocaleString('en-US')} to ${w.toHeight.toLocaleString('en-US')}, about ${Math.max(1, Math.round((w.toTime - w.fromTime) / 60_000))} minutes), read from ${stats.node}.`
    : 'No blocks were read.';
  const cards = producerCards(stats, { vhp, names, history, watch });
  box.replaceChildren(...cards.map((c) => {
    const title = c.name ?? (c.kind === 'pool' ? 'Burn pool' : 'Producer');
    const expected = c.expected === null
      ? el('p', { class: 'hint', text: 'Its VHP was not read, so there is nothing to compare with.' })
      : el('p', { class: 'hint', text: `Its VHP (${vhpText(c.vhp)}, ${percent(c.vhpShare)} of the producers here) suggests about ${Math.round(c.expected).toLocaleString('en-US')} blocks${c.fewer ? `: ${c.fewer.toLocaleString('en-US')} fewer than that` : ''}.` });
    const up = c.uptime && c.uptime.checks
      ? el('p', { class: 'hint', text: `Making blocks in ${c.uptime.active} of ${c.uptime.checks} checks over two weeks (${percent(c.uptime.share)}).` })
      : null;
    return el('div', { class: `card producer-card${c.verdict === 'silent' ? ' bad' : ''}${c.address === ASKED_PRODUCER ? ' asked' : ''}`, id: `producer-${c.address}` },
      el('h3', {}, title, ' ', el('span', { class: 'pill', text: c.kind === 'pool' ? 'Burn pool' : 'Producer' })),
      c.project ? el('p', { class: 'hint', text: c.project }) : null,
      el('p', {}, el('strong', { text: `${c.blocks.toLocaleString('en-US')} blocks` }), ` · ${percent(c.share)} of these blocks · last ${c.lastTime ? ago(Date.now() - c.lastTime) : '–'}`),
      el('p', {}, el('span', { class: `pill ${VERDICT_CLASS[c.verdict]}`.trim(), text: VERDICT_TEXT[c.verdict] })),
      expected,
      up,
      el('p', {}, el('a', { href: EXPLORER(c.address), target: '_blank', rel: 'noopener noreferrer', class: 'addr', text: c.address }), ' ', copyButton(c.address, 'Copy', 'copy')),
      c.watched ? el('p', { class: 'hint', text: c.blocks ? 'Watched by you' : 'Watched by you: made none of these blocks' }) : null);
  }));
}

async function loadNames() {
  try {
    const res = await fetch('producers.json', { cache: 'no-cache' });
    names = parseNames(await res.json());
  } catch {
    names = {};
  }
}

// One big light on top: green all good, amber something to watch, red a serious problem.
function statusLight(level, label) {
  return el('span', { class: `status-light status-light-${level}`, role: 'img', 'aria-label': label });
}

function renderSummary(alerts, blocksRead) {
  const box = $('summary');
  box.replaceChildren();
  if (!alerts.length && !blocksRead) {
    box.className = 'answer unsure';
    box.append(statusLight('warn', 'Not fully checked'), el('strong', { text: 'The nodes answer with fresh blocks. ' }), 'But the newest blocks could not be read, so who is making them is not checked. Try again in a minute.');
    return;
  }
  if (!alerts.length) {
    box.className = 'answer good';
    box.append(statusLight('good', 'All good'), el('strong', { text: 'Koinos is running well. ' }), 'Every node answers with fresh blocks, and no single producer is making most blocks.');
    return;
  }
  const critical = alerts.some((a) => a.level === 'critical');
  box.className = `answer ${critical ? 'danger' : 'unsure'}`;
  box.append(statusLight(critical ? 'bad' : 'warn', critical ? 'Serious problem' : 'Something to watch'), el('strong', { text: `${alerts.length} problem${alerts.length === 1 ? '' : 's'} right now:` }), el('ul', {}, ...alerts.map((a) => el('li', { text: a.text })), ...(blocksRead ? [] : [el('li', { text: 'The newest blocks could not be read, so who is making them is not checked.' })])));
}

function notifyNew(alerts) {
  const keys = new Set(alerts.map((a) => a.key));
  const fresh = lastAlertKeys ? alerts.filter((a) => !lastAlertKeys.has(a.key)) : [];
  lastAlertKeys = keys;
  if (!fresh.length) return;
  $('watch-note').textContent = `New problem found ${new Date().toLocaleTimeString()}: ${fresh.map((a) => a.text).join(' ')}`;
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('Koinos health alert', { body: fresh.map((a) => a.text).join('\n').slice(0, 300) });
    } catch { /* some browsers only allow notifications from a service worker */ }
  }
}

const ASKED_PRODUCER = (() => {
  const v = new URLSearchParams(location.search).get('producer') ?? '';
  return /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v) ? v : null;
})();
let shownAsked = false;
if (ASKED_PRODUCER) $('every').open = true; // a link to one producer opens the part that shows it
let checkAgain = false; // something changed during a check: run one more when it ends

export async function checkNow() {
  if (checking) {
    checkAgain = true;
    return;
  }
  checking = true;
  $('check').disabled = true;
  setStatus('Asking each node for its newest block…');
  try {
    const nodes = allNodes();
    const results = await Promise.all(nodes.map((n) => checkNode(n.url)));
    const rated = rateNodes(results, { chainId: list.chainId }).map((r, i) => ({ ...nodes[i], ...r }));
    renderNodes(rated);
    // ?producer=<address> (from a wallet profile): always show that producer's card, even if not on the watch list.
    const watch = [...new Set([...myProducers(), ...(ASKED_PRODUCER ? [ASKED_PRODUCER] : [])])];
    let stats = null;
    const reader = pickReadNode(rated);
    if (reader) {
      setStatus(`Reading the newest blocks from ${reader.url}…`);
      try {
        stats = { node: reader.url, ...producerStats(await readRecentBlocks(reader.url, { headId: reader.headId, headHeight: reader.height, count: Number($('blocks').value) })) };
        renderProducers(stats, watch);
        if (isMainnetChainId(list.chainId)) {
          setStatus('Reading each producer\'s VHP…');
          const addresses = [...new Set([...stats.producers.map((p) => p.address), ...watch])].slice(0, CARD_RULES.maxHistoryProducers);
          renderProducers(stats, watch, await readVhp(reader.url, addresses));
        }
      } catch (e) {
        $('producers').replaceChildren();
        $('producers-note').textContent = `Could not read the newest blocks: ${e.message}`;
      }
    } else {
      $('producers').replaceChildren();
      $('producers-note').textContent = 'No working node to read blocks from.';
    }
    if (ASKED_PRODUCER && !shownAsked) {
      const card = document.getElementById(`producer-${ASKED_PRODUCER}`);
      if (card) { shownAsked = true; card.scrollIntoView({ block: 'center' }); }
    }
    const alerts = assess({ nodes: rated, producers: stats, watch });
    renderSummary(alerts, Boolean(stats));
    notifyNew(alerts);
    setStatus(`Checked ${new Date().toLocaleTimeString()} from your browser.`);
  } catch (e) {
    setStatus(`The check failed: ${e.message}`, 'bad');
  } finally {
    checking = false;
    $('check').disabled = false;
  }
  if (checkAgain) {
    checkAgain = false;
    await checkNow();
  }
}

function setupForms() {
  $('check').addEventListener('click', checkNow);
  $('watch').addEventListener('change', () => {
    clearInterval(watchTimer);
    watchTimer = null;
    if ($('watch').checked) {
      watchTimer = setInterval(checkNow, WATCH_EVERY_MS);
      $('watch-note').textContent = 'Watching: checks again every minute while this page stays open.';
      checkNow();
    } else {
      $('watch-note').textContent = '';
    }
  });
  $('notify').addEventListener('click', async () => {
    if (!('Notification' in window)) {
      $('watch-note').textContent = 'This browser cannot show alerts on the desktop. The red box on this page still shows problems.';
      return;
    }
    const answer = await Notification.requestPermission();
    $('watch-note').textContent = answer === 'granted' ? 'Desktop alerts are on for this page.' : 'Desktop alerts were not allowed. The red box on this page still shows problems.';
  });
  $('add-node-form').addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const url = normalizeNodeUrl($('my-node').value);
      const problem = saveList(STORE_NODES, [...new Set([...myNodes(), url])]);
      if (problem) {
        $('add-node-note').textContent = problem;
        return;
      }
      $('my-node').value = '';
      $('add-node-note').textContent = `Added ${url}. Saved only in this browser.`;
      checkNow();
    } catch (err) {
      $('add-node-note').textContent = err.message;
    }
  });
  $('add-producer-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const address = $('my-producer').value.trim();
    if (!isAddress(address)) {
      $('add-producer-note').textContent = 'That is not a Koinos address. It starts with 1 and has about 34 letters and numbers.';
      return;
    }
    const problem = saveList(STORE_PRODUCERS, [...new Set([...myProducers(), address])]);
    if (problem) {
      $('add-producer-note').textContent = problem;
      return;
    }
    $('my-producer').value = '';
    $('add-producer-note').textContent = `Watching ${address}. Saved only in this browser.`;
    checkNow();
  });
  if (myNodes().length || myProducers().length) $('own').open = true; // someone who saved their own sees where to change them
  $('clear-mine').addEventListener('click', () => {
    try {
      localStorage.removeItem(STORE_NODES);
      localStorage.removeItem(STORE_PRODUCERS);
    } catch { /* nothing was saved in a browser that blocks storage */ }
    $('add-producer-note').textContent = 'Your nodes and producers were removed from this browser.';
    checkNow();
  });
}

async function start() {
  try {
    const res = await fetch('nodes.json', { cache: 'no-cache' });
    list = await res.json();
    const problems = validateNodeList(list);
    if (problems.length) throw new Error(problems[0]);
  } catch (e) {
    setStatus(`The node list has a problem: ${e.message}`, 'bad');
    return;
  }
  $('blocks').value = String(Math.min(500, LIMITS.maxBlocks));
  setupForms();
  await loadNames();
  await loadScheduled();
  await checkNow();
}

if (typeof document !== 'undefined' && document.getElementById('check')) start();

