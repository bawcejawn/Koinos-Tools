// Public node list page. Checks each node on the reviewed list (../health-board/nodes.json) from
// the browser (read only), and shows the order and uptime GitHub's check published
// (data/rpc-nodes.json). Everything from a node or a file is shown as text (textContent), never as
// HTML. Nothing is signed or sent.

import { STATUS_TEXT, checkNode, rateNodes, validateNodeList } from '../lib/tools/health-board/src/health.js';
import { isFresh, nodeListEntry, validateRpcNodes } from '../lib/tools/rpc-nodes/src/rpc-nodes.js';

const $ = (id) => document.getElementById(id);
let busy = false;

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

const statusClass = (s) => (s === 'ok' ? 'ok' : s === 'slow' || s === 'behind' ? 'warn' : 'bad');
// Rounded down, so 99.95% is never shown as 100%.
const share = (x) => (typeof x === 'number' && x >= 0 && x <= 1 ? (x === 1 ? '100%' : `${(Math.floor(x * 1000) / 10).toFixed(1)}%`) : '–');
const ago = (ms) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

async function loadJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function check() {
  if (busy) return;
  busy = true;
  $('check').disabled = true;
  $('status').textContent = 'Checking every node…';
  try {
    let list;
    try {
      list = await loadJson('../health-board/nodes.json');
    } catch (e) {
      throw new Error(`The node list could not be loaded (${e.message}).`);
    }
    const problems = validateNodeList(list);
    if (problems.length) throw new Error(`The node list has a problem, so it was not used: ${problems[0]}.`);

    let published = null;
    try {
      const data = await loadJson('data/rpc-nodes.json');
      if (!validateRpcNodes(data).length && data.chainId === list.chainId) published = data;
    } catch {
      published = null;
    }
    const fresh = published && isFresh(published);
    $('published').textContent = !published
      ? 'GitHub has not published its ranking yet: nodes are shown in list order.'
      : `GitHub last ranked the nodes ${ago(Date.now() - published.checkedAt)}.${fresh ? '' : ' That is old, so apps use the list order until the next check.'}`;

    const results = await Promise.all(list.nodes.map((n) => checkNode(n.url)));
    const rated = rateNodes(results, { chainId: list.chainId });
    const byUrl = new Map(rated.map((r) => [r.url, r]));
    const pub = new Map((published?.nodes ?? []).map((n) => [n.url, n]));
    const order = fresh ? published.order.filter((u) => byUrl.has(u)) : [];
    for (const n of list.nodes) if (!order.includes(n.url)) order.push(n.url);

    const body = $('nodes');
    body.replaceChildren();
    order.forEach((url, i) => {
      const r = byUrl.get(url);
      const meta = list.nodes.find((n) => n.url === url);
      const p = pub.get(url);
      body.append(el('tr', {},
        el('td', { text: String(i + 1) }),
        el('td', {}, el('span', { class: 'addr', text: url })),
        el('td', { text: meta.operator }),
        el('td', {}, el('span', { class: statusClass(r.status), text: STATUS_TEXT[r.status] ?? r.status })),
        el('td', { text: r.ok ? `${Math.round(r.latencyMs)} ms` : '–' }),
        el('td', { text: r.ok ? r.height.toLocaleString('en-US') : '–' }),
        el('td', { text: share(p?.uptimeDay) }),
        el('td', { text: share(p?.uptimeTwoWeeks) }),
      ));
    });
    const working = rated.filter((r) => r.status === 'ok' || r.status === 'slow').length;
    $('status').textContent = `${working} of ${rated.length} nodes working, checked ${new Date().toLocaleTimeString()}.`;
  } catch (e) {
    $('status').textContent = e.message;
  } finally {
    busy = false;
    $('check').disabled = false;
  }
}

$('add-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('add-result').hidden = true;
  const note = $('add-note');
  let entry;
  try {
    entry = nodeListEntry({ url: $('add-url').value, operator: $('add-operator').value, source: $('add-source').value });
  } catch (e) {
    note.textContent = e.message;
    return;
  }
  note.textContent = `Checking ${entry.url}…`;
  let list = null;
  try {
    list = await loadJson('../health-board/nodes.json');
  } catch {
    list = null;
  }
  if (list?.nodes?.some((n) => n.url === entry.url)) {
    note.textContent = 'That node is already on the list.';
    return;
  }
  const [r] = rateNodes([await checkNode(entry.url)], { chainId: list?.chainId });
  if (r.status === 'down') {
    note.textContent = `It did not answer (${r.message}). A public node must answer web pages (Access-Control-Allow-Origin) on https.`;
    return;
  }
  if (r.status === 'wrong-chain') {
    note.textContent = 'It answers, but it is not on Koinos mainnet.';
    return;
  }
  if (r.status === 'stale') {
    note.textContent = 'It answers, but its newest block is old: it is not keeping up with the chain.';
    return;
  }
  note.textContent = `${STATUS_TEXT[r.status] ?? r.status}: block ${r.height.toLocaleString('en-US')}, answered in ${Math.round(r.latencyMs)} ms.`;
  $('entry').textContent = `${JSON.stringify(entry, null, 2).split('\n').map((l) => `    ${l}`).join('\n')}`;
  $('add-result').hidden = false;
});

$('check').addEventListener('click', check);
check();
