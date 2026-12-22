// Why won't it send?: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain or the person is shown as text (textContent), never as HTML.
// Chain reads go through the starter kit's read-only client (tools/kit/src/chain-read.js); the only other
// file read is this site's own measured Mana costs (../mana-calculator/data/costs.json).

import { createReader } from '../lib/tools/kit/src/chain-read.js';
import { readSendState, diagnose, sendCostFrom, koinText } from '../lib/tools/why-wont-it-send/src/why-wont-it-send.js';
import { plainError } from '../assets/errors.js';
import { report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = {
  address: $('address'), check: $('check'), watch: $('watch'), network: $('network'),
  status: $('status'), result: $('result'), findings: $('findings'),
};
export const WATCH_EVERY_MS = 10_000;
export const WATCH_FOR_MS = 5 * 60_000;
const watching = { timer: null, until: 0 };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

let sendCost = null;
const costsLoaded = (async () => {
  try {
    const res = await fetch('../mana-calculator/data/costs.json', { cache: 'no-cache' });
    if (res.ok) sendCost = sendCostFrom(await res.json());
  } catch {
    sendCost = null; // the page says it uses 0.05 KOIN then
  }
})();

const LEVEL = { bad: 'danger', warn: 'warn', info: 'info', good: 'good' };

function show(state, d) {
  const g = d.gauge;
  // The answer first, big, with what to do; the numbers behind it come after.
  const LEAD = { waiting: (f) => f.level === 'warn', blocked: (f) => f.level === 'bad', unknown: (f) => f.id === 'no-mempool', ok: (f) => f.id === 'clear' };
  const first = d.findings.find(LEAD[d.verdict]);
  const rest = d.findings.filter((f) => f !== first);
  const mood = d.verdict === 'ok' ? 'good' : d.verdict === 'waiting' || d.verdict === 'unknown' ? 'warn' : 'bad';
  const big = document.createElement('p');
  big.className = 'answer-big';
  const strong = document.createElement('strong');
  strong.textContent = d.verdict === 'ok' && first ? `${first.title}.` : d.title;
  big.append(strong);
  const why = document.createElement('p');
  why.id = 'why';
  why.textContent = !first ? '' : d.verdict === 'ok' ? first.says : `${first.title}. ${first.says}`;
  report(ui.result, {
    items: [
      state.mempool
        ? { value: String(d.waiting), label: d.waiting === 1 ? 'send waiting for a block' : 'sends waiting for a block', tone: d.waiting ? 'warn' : 'good' }
        : { value: '?', label: 'sends waiting: the node did not say', tone: 'warn' },
      { value: koinText(g.available), label: 'KOIN of Mana free now', tone: g.available >= d.sendCost ? 'good' : 'bad' },
      { value: koinText(g.reserved), label: 'KOIN of Mana held for waiting sends', tone: g.reserved > 0n ? 'warn' : 'good' },
      { value: koinText(d.canSend), label: 'KOIN you can send now' },
    ],
    next: [{ label: 'See Mana in the Mana calculator', href: `../mana-calculator/?address=${encodeURIComponent(state.address)}` }],
  });
  ui.result.classList.add('answer');
  for (const [m, cls] of [['good', 'good'], ['warn', 'unsure'], ['bad', 'danger']]) ui.result.classList.toggle(cls, m === mood);
  ui.result.prepend(big, why);
  ui.result.hidden = false;
  ui.findings.replaceChildren();
  for (const f of rest) {
    const li = document.createElement('li');
    li.className = `finding level-${LEVEL[f.level] ?? 'info'}`;
    const strong = document.createElement('strong');
    strong.textContent = f.title;
    const p = document.createElement('p');
    p.textContent = f.says;
    li.append(strong, p);
    ui.findings.append(li);
  }
  ui.findings.hidden = rest.length === 0;
}

function stopWatching(text) {
  clearTimeout(watching.timer);
  watching.timer = null;
  ui.watch.textContent = 'Watch until clear';
  if (text) say(text);
}

async function check({ fromWatch = false } = {}) {
  const address = ui.address.value.trim();
  if (!fromWatch) {
    stopWatching();
    ui.result.hidden = true;
    ui.findings.hidden = true;
    ui.watch.hidden = true;
  }
  if (!address) return say('Paste the address that is sending first, or press Connect wallet.', 'bad');
  ui.check.disabled = true;
  if (!fromWatch) say('Reading the chain…');
  try {
    await costsLoaded;
    const state = await readSendState(createReader({ network: ui.network.value }), address);
    const d = diagnose(state, { sendCost });
    show(state, d);
    ui.watch.hidden = d.verdict === 'ok' && !watching.timer;
    if (watching.timer !== null || fromWatch) {
      if (d.verdict === 'ok') stopWatching(`Clear at ${new Date().toLocaleTimeString()}: safe to send now.`);
      else if (Date.now() > watching.until) stopWatching('Still not clear after 5 minutes. Check the wallet steps below, or press Watch again.');
      else {
        say(`Watching: checked at ${new Date().toLocaleTimeString()}, again in 10 seconds…`);
        watching.timer = setTimeout(() => check({ fromWatch: true }), WATCH_EVERY_MS);
      }
    } else {
      say('');
    }
  } catch (e) {
    if (fromWatch && watching.timer !== null) {
      say(`A check did not load (${plainError(e)}). Trying again in 10 seconds…`, 'bad');
      watching.timer = setTimeout(() => check({ fromWatch: true }), WATCH_EVERY_MS);
    } else {
      stopWatching();
      say(plainError(e, 'Could not check: '), 'bad');
    }
  } finally {
    ui.check.disabled = false;
  }
}

ui.check.addEventListener('click', () => check());
ui.watch.addEventListener('click', () => {
  if (watching.timer !== null) return stopWatching('Stopped watching.');
  watching.until = Date.now() + WATCH_FOR_MS;
  watching.timer = 0; // watching, first check now
  ui.watch.textContent = 'Stop watching';
  check({ fromWatch: true });
});
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
if (params.get('address')) check();
