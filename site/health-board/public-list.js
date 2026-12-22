// The public node list part of the health board: the order the scheduled check published for apps
// (../rpc-nodes/data/rpc-nodes.json, from the reviewed list nodes.json), and "add your public
// node", which checks a node from the browser (read only) and gives the lines to send in.
// Everything from a node or a file is shown as text (textContent), never as HTML. Nothing is signed or sent.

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

// Rounded down, so 99.95% is never shown as 100%.
const share = (x) => (typeof x === 'number' && x >= 0 && x <= 1 ? (x === 1 ? '100%' : `${(Math.floor(x * 1000) / 10).toFixed(1)}%`) : '–');
const ago = (ms) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 90) return `${m} min ago`;
  return m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

async function loadJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// The old public list address, and links to this part, open it.
const openLinked = () => { if (location.hash === '#public-list') document.getElementById('public-list').open = true; };
window.addEventListener('hashchange', openLinked);
openLinked();

async function loadList() {
  const list = await loadJson('nodes.json');
  const problems = validateNodeList(list);
  if (problems.length) throw new Error(`The node list has a problem, so it was not used: ${problems[0]}.`);
  return list;
}

// The order apps use: the published ranking when it is fresh, else the list order.
export async function showOrder() {
  if (busy) return;
  busy = true;
  const body = $('app-order');
  try {
    const list = await loadList();
    let published = null;
    try {
      const data = await loadJson('../rpc-nodes/data/rpc-nodes.json');
      if (!validateRpcNodes(data).length && data.chainId === list.chainId) published = data;
    } catch {
      published = null;
    }
    const fresh = published && isFresh(published);
    $('published').textContent = !published
      ? 'No ranking has been published yet, so apps use this order.'
      : `Nodes last ranked ${ago(Date.now() - published.checkedAt)}.${fresh ? '' : ' That is old, so apps use the list order until the next check.'}`;
    const pub = new Map((published?.nodes ?? []).map((n) => [n.url, n]));
    const order = fresh ? published.order.filter((u) => list.nodes.some((n) => n.url === u)) : [];
    for (const n of list.nodes) if (!order.includes(n.url)) order.push(n.url);
    body.replaceChildren(...order.map((url, i) => {
      const meta = list.nodes.find((n) => n.url === url);
      const p = fresh ? pub.get(url) : null;
      return el('tr', {},
        el('td', { text: String(i + 1) }),
        el('td', {}, el('span', { class: 'addr', text: url })),
        el('td', { text: meta.operator }),
        el('td', { text: share(p?.uptimeDay) }),
        el('td', { text: share(p?.uptimeTwoWeeks) }));
    }));
  } catch (e) {
    $('published').textContent = e.message;
  } finally {
    busy = false;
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
    list = await loadList();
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
  if (r.status === 'untrusted') {
    note.textContent = 'It answers, but its newest block is not believable (far ahead of the chain, or in the future).';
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

$('check').addEventListener('click', showOrder);
showOrder();
