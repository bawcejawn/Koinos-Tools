// Mana calculator page. Reads an address's KOIN balance and Mana from a public mainnet node (read
// only) and the measured action costs, from data/costs.json when the site has one and else from the newest blocks. Everything
// from a node or a file is shown as text (textContent), never as HTML. No wallet, nothing is sent.

import { formatAmount, formatWait, gauge, koinFor, parseAmount, timesNow, waitFor } from '../lib/tools/mana-calculator/src/mana.js';
import { ADDRESS, DEFAULT_NODES, readAccount } from '../lib/tools/mana-calculator/src/chain.js';
import { KINDS, keepKnownCosts, validateCostsFile } from '../lib/tools/mana-calculator/src/costs.js';
import { measure } from '../lib/tools/mana-calculator/src/measure.js';
import { plainError } from '../assets/errors.js';

const $ = (id) => document.getElementById(id);
const OLD_COSTS_MS = 2 * 86_400_000;
const LIVE_BLOCKS = 1000;
const NAMES = Object.fromEntries(KINDS.map((k) => [k.id, k.name]));

let costs = null; // [{ kind, name, count, median, high }]
let costsInfo = null; // { checkedAt, headHeight, live }
let custom = null; // rc
let current = null; // gauge of the shown account, or null
let currentLabel = '';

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

const mana = (rc, digits = 4) => `${formatAmount(rc, { digits })} Mana`;
const whenText = (ms) => {
  if (ms === null) return 'never: needs more KOIN';
  if (ms === 0) return 'now';
  const at = new Date(Date.now() + ms);
  const sameDay = at.toDateString() === new Date().toDateString();
  const clock = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `in ${formatWait(ms)} (${sameDay ? clock : `${at.toLocaleDateString([], { weekday: 'short' })} ${clock}`})`;
};

// Every row the table and the planner use: measured kinds with a cost, then the user's own.
function rows() {
  // Names come from this page's own list, never from the file.
  const out = (costs ?? []).filter((c) => c.median).map((c) => ({ kind: c.kind, name: NAMES[c.kind], count: c.count, median: BigInt(c.median), high: BigInt(c.high) }));
  if (custom) out.push({ kind: 'custom', name: 'Your own action', count: null, median: custom, high: custom });
  return out;
}

// Set when neither the measured file nor the newest blocks could be read, so the note says so
// instead of "Loading" forever.
let costsFailed = false;
const COSTS_FAILED = 'Could not read the newest blocks right now. Try "Measure again" in a minute, or add your own cost below.';

function showCosts() {
  if (current) showSummary(); // its first line needs the cost of a send
  const body = $('costs');
  body.replaceChildren();
  const list = rows();
  for (const c of list) {
    const now = current ? timesNow(current.available, c.median).toLocaleString() : '–';
    const next = current ? whenText(waitFor(current, c.median)) : '–';
    body.append(el('tr', {},
      el('td', { text: c.name }),
      el('td', { text: formatAmount(c.median, { digits: 4 }) }),
      el('td', { text: formatAmount(c.high, { digits: 4 }) }),
      el('td', { text: now }),
      el('td', { text: next })));
  }
  if (!list.length) body.append(el('tr', {}, el('td', { colspan: '5', text: 'No costs measured yet. Press "Measure again" below, or add your own.' })));
  const missing = (costs ?? []).filter((c) => !c.median).map((c) => NAMES[c.kind].toLowerCase());
  const note = $('costs-note');
  if (!costsInfo) note.textContent = costsFailed ? COSTS_FAILED : 'Loading the measured costs...';
  else {
    const age = Date.now() - costsInfo.checkedAt;
    const from = costsInfo.live ? `the newest ${LIVE_BLOCKS.toLocaleString()} mainnet blocks, measured just now` : `recent mainnet blocks, measured ${formatWait(age)} ago`;
    note.textContent = `From ${from} (newest block ${costsInfo.headHeight.toLocaleString()}). Real costs move a little with each transaction.`
      + (missing.length ? ` Not seen often enough yet: ${missing.join(', ')}.` : '')
      + (!costsInfo.live && age > OLD_COSTS_MS ? ' These numbers are old: press "Measure again".' : '');
  }
  const select = $('plan-kind');
  const was = select.value;
  select.replaceChildren(...(list.length
    ? list.map((c) => el('option', { value: c.kind, text: `${c.name} (${mana(c.median)})` }))
    : [el('option', { value: '', text: 'No costs yet: add your own cost above' })]));
  if (list.some((c) => c.kind === was)) select.value = was;
}

// The answer people came for, first: "You can send KOIN about 40 times right now." Null until the costs are in.
function sendsLine(g) {
  const send = rows().find((c) => c.kind === 'koin-transfer');
  if (!send) return null;
  const times = timesNow(g.available, send.median);
  if (times > 0n) return `You can send KOIN about ${times.toLocaleString()} time${times === 1n ? '' : 's'} right now.`;
  const wait = waitFor(g, send.median);
  if (wait === null) return 'This wallet needs more KOIN before it can send. Its Mana never gets high enough for one send.';
  return `Not enough Mana to send KOIN right now. The next send is ready ${whenText(wait)}.`;
}

function showSummary() {
  const box = $('summary');
  box.replaceChildren();
  if (!current) {
    box.className = '';
    return;
  }
  $('look').hidden = true;
  const g = current;
  box.className = `answer ${g.max === 0n ? 'danger' : g.percent < 10 ? 'unsure' : 'good'}`;
  if (g.max === 0n) {
    box.append(el('p', {}, el('strong', { text: 'No KOIN, so no Mana. ' }), 'This wallet cannot pay for transactions until it holds some KOIN (or an app pays for it).'));
    return;
  }
  const answer = sendsLine(g);
  if (answer) {
    const big = el('p', { class: 'answer-big tank', text: answer }); // a tank, as full as the Mana
    big.style.setProperty('--full', `${g.percent}%`);
    box.append(big);
  }
  else if (costsFailed) box.append(el('p', { class: 'hint', text: 'What a send costs did not load, so this page cannot say how many you can do. Reload to try again.' }));
  box.append(el('p', {}, el('strong', { text: `${mana(g.now)} of ${mana(g.max)} (${g.percent}%)` }), currentLabel ? ` · ${currentLabel}` : ''));
  box.append(el('p', { text: g.msToFull === 0 ? 'Full. Mana you use now starts coming back right away.' : `Full again ${whenText(g.msToFull)}.` }));
  box.append(el('p', { text: `It comes back at ${mana(g.perHour)} an hour (${mana(g.perDay)} a day).` }));
  if (g.reserved > 0n) {
    box.append(el('p', { text: `${mana(g.reserved)} is held for a transaction that was just sent; it is free again within about 3 minutes. Free to use right now: ${mana(g.available)}.` }));
  }
}

async function readFromNodes(address) {
  let last;
  for (const url of DEFAULT_NODES) {
    try {
      return await readAccount(url, address);
    } catch (e) {
      if (!e.kind) throw e; // the address itself is wrong
      last = e;
    }
  }
  throw last;
}

async function lookup(text) {
  const status = $('status');
  const value = String(text ?? '').trim();
  status.className = 'result';
  if (!value) {
    status.textContent = 'Paste an address or type an amount of KOIN first.';
    return;
  }
  try {
    if (/^1/.test(value) && value.length > 20) {
      status.textContent = 'Reading the chain...';
      const account = await readFromNodes(value);
      current = gauge(account);
      currentLabel = `${value.slice(0, 6)}…${value.slice(-4)}, holding ${formatAmount(account.koin, { digits: 4 })} KOIN`;
      status.textContent = '';
      const url = new URL(location.href);
      url.searchParams.set('addr', value);
      history.replaceState(null, '', url);
    } else {
      const koin = parseAmount(value);
      current = gauge({ koin, mana: koin });
      currentLabel = `with ${formatAmount(koin)} KOIN, starting full`;
      status.textContent = '';
    }
  } catch (e) {
    current = null;
    status.className = 'result bad';
    status.textContent = e.kind ? plainError(e, 'Could not read the chain: ') : e.message;
  }
  showSummary();
  showCosts();
}

async function loadCosts() {
  try {
    const res = await fetch('data/costs.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = await res.json();
    if (validateCostsFile(file).length) throw new Error('bad file');
    costs = file.costs;
    costsInfo = { checkedAt: file.checkedAt, headHeight: file.headHeight, live: false };
    showCosts();
  } catch {
    await measureNow();
  }
}

async function measureNow() {
  const button = $('measure');
  button.disabled = true;
  $('costs-note').textContent = `Measuring from the newest ${LIVE_BLOCKS.toLocaleString()} mainnet blocks...`;
  try {
    const file = await measure({ blocks: LIVE_BLOCKS, log: () => {} });
    // Never wipe the table: kinds the newest blocks were too few to measure keep their earlier numbers.
    const merged = keepKnownCosts(costs, file.costs);
    if (merged.measured.length || !costsInfo) {
      costs = merged.costs;
      costsInfo = { checkedAt: file.checkedAt, headHeight: file.headHeight, live: true };
    }
    costsFailed = false;
    showCosts();
    if (!merged.measured.length && costsInfo) $('costs-note').textContent += ' The newest blocks had too few actions to measure, so the table keeps its numbers.';
    else if (merged.kept.length) $('costs-note').textContent += ` ${merged.kept.length} ${merged.kept.length === 1 ? 'row keeps its' : 'rows keep their'} earlier number: the newest blocks had too few of ${merged.kept.length === 1 ? 'that action' : 'those actions'}.`;
  } catch {
    costsFailed = true;
    showCosts();
    if (costsInfo) $('costs-note').textContent += ' Measuring again did not work right now: try in a minute.';
  } finally {
    button.disabled = false;
  }
}

$('lookup').addEventListener('submit', (e) => {
  e.preventDefault();
  lookup($('who').value);
});
$('measure').addEventListener('click', () => measureNow());
$('custom').addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    const rc = parseAmount($('custom-cost').value);
    if (rc === 0n) throw new Error('A cost must be more than 0.');
    custom = rc;
    $('custom-note').textContent = `Added: ${mana(rc, 8)} a time.`;
    showCosts();
  } catch (err) {
    $('custom-note').textContent = err.message;
  }
});
$('plan').addEventListener('submit', (e) => {
  e.preventDefault();
  const answer = $('plan-answer');
  const row = rows().find((c) => c.kind === $('plan-kind').value);
  const count = Number($('plan-count').value.trim());
  answer.className = 'result';
  if (!row) {
    answer.textContent = costsFailed && !costsInfo
      ? 'The measured costs did not load. Reload the page, or add your own cost above.'
      : 'Pick an action first (costs are still loading, or add your own above).';
    return;
  }
  if (!Number.isInteger(count) || count < 1 || count > 100_000) {
    answer.textContent = 'Type how many times a day, as a whole number from 1 to 100,000.';
    return;
  }
  const need = koinFor(row.median, count);
  const safe = koinFor(row.high, count);
  answer.textContent = `For "${row.name}" ${count.toLocaleString()} time${count === 1 ? '' : 's'} a day, every day, you need about `
    + `${formatAmount(need, { digits: 2 })} KOIN (${formatAmount(safe, { digits: 2 })} KOIN to be safe).`
    + (current && current.max > 0n ? ` This wallet has ${formatAmount(current.max, { digits: 2 })} KOIN.` : '');
});

// ?address=1... opens straight to that address (links from other pages; the old ?addr= still works).
const linkParams = new URL(location.href).searchParams;
const start = linkParams.get('address') ?? linkParams.get('addr');
showCosts();
loadCosts();
if (start && ADDRESS.test(start)) {
  $('who').value = start;
  lookup(start);
}
