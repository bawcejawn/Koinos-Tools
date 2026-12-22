// Pre-deploy checklist: the page. READ ONLY: it never signs or sends anything and never sees a key.
// The code and the .wasm file are read inside this page and never sent anywhere. Everything from the
// person or the chain is shown as text (textContent), never as HTML. The one chain read (Mana and prices)
// goes through the starter kit's read-only client (tools/kit/src/chain-read.js).

import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { checkSource, readWasm, uploadCost, readAccount, learnedUrl, REFERENCE_PRICES, MAX_SOURCE } from '../lib/tools/predeploy-check/src/predeploy-check.js';
import { EXAMPLE_SOURCE } from '../lib/tools/predeploy-check/src/example.js';
import { plainError } from '../assets/errors.js';
import { nice, report } from '../assets/viewer.js';

const $ = (id) => document.getElementById(id);
const ui = {
  source: $('source'), files: $('source-files'), checkSource: $('check-source'), sourceStatus: $('source-status'), sourceResult: $('source-result'),
  wasm: $('wasm'), wasmStatus: $('wasm-status'), wasmResult: $('wasm-result'),
  address: $('address'), checkAccount: $('check-account'), network: $('network'), accountStatus: $('account-status'), accountResult: $('account-result'),
  allowances: $('allowances-link'),
};
const state = { files: [], wasmSize: null, prices: null, pricesNetwork: null };

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function say(box, text, kind = '') {
  box.textContent = text;
  box.className = kind ? `result ${kind}` : 'result';
}

const koin = (sats) => nice(formatUnits(sats, 8).replace(/(\.\d{0,2})\d*$/, '$1').replace(/\.$/, ''));

const WORDS = { danger: 'Fix this', warn: 'Check this', info: 'Look once', good: 'Good' };

function findingItem(f) {
  const li = el('li', `finding level-${f.level}`);
  const head = el('strong', '', `${WORDS[f.level]}: ${f.title}`);
  li.append(head);
  if (f.at) li.append(el('span', 'predeploy-at', ` (${f.at.file}, line ${f.at.line})`));
  li.append(el('p', '', f.says));
  if (f.list?.length) {
    const ul = el('ul', 'predeploy-names');
    for (const x of f.list) ul.append(el('li', '', x));
    li.append(ul);
  }
  if (f.fix) {
    const p = el('p', 'predeploy-fix');
    p.append(el('strong', '', 'Fix: '), f.fix);
    li.append(p);
  }
  if (f.learned) {
    const p = el('p', 'predeploy-learned');
    const a = el('a', '', 'Where we learned this');
    a.href = learnedUrl(f.learned);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    p.append(a);
    li.append(p);
  }
  return li;
}

function showSource() {
  const text = ui.source.value;
  const files = state.files.length ? state.files : [{ name: 'pasted code', text }];
  if (state.files.length && text.trim() && !state.files.some((f) => f.text === text)) files.push({ name: 'pasted code', text });
  try {
    const r = checkSource(files);
    const box = ui.sourceResult;
    report(box, {
      items: [
        { value: String(r.counts.danger), label: 'to fix', tone: r.counts.danger ? 'bad' : 'good' },
        { value: String(r.counts.warn), label: 'to check', tone: r.counts.warn ? 'warn' : 'good' },
        { value: String(r.counts.info), label: 'to look at once' },
        { value: nice(String(r.lines)), label: r.files === 1 ? 'lines read' : `lines in ${r.files} files` },
      ],
      says: r.counts.danger
        ? 'Do not upload yet: fix the red lines first. These are hints from the text, not an audit.'
        : 'No red lines. Go through the orange ones, then have someone else read the code. These are hints, not an audit.',
      mood: r.counts.danger ? 'bad' : 'warn',
    });
    const ul = el('ul', 'findings');
    for (const f of r.findings) ul.append(findingItem(f));
    box.append(ul);
    box.hidden = false;
    say(ui.sourceStatus, '');
  } catch (e) {
    ui.sourceResult.hidden = true;
    say(ui.sourceStatus, e.message, 'bad');
  }
}

async function readFiles(list) {
  const out = [];
  let total = 0;
  for (const file of [...list].slice(0, 50)) {
    total += file.size;
    if (total > MAX_SOURCE) throw new Error('Those files are too big to read at once (2 MB). Pick the contract\'s own .ts files.');
    out.push({ name: file.name, text: await file.text() });
  }
  return out;
}

function costLine(size) {
  const prices = state.prices ?? REFERENCE_PRICES;
  const cost = uploadCost(size, prices);
  const when = state.prices ? `at ${state.pricesNetwork === 'local' ? 'the local test chain\'s' : 'mainnet\'s'} prices now` : `at mainnet prices on ${REFERENCE_PRICES.date}`;
  return { cost, when };
}

function showWasm() {
  const size = state.wasmSize;
  if (size === null) return;
  const { cost, when } = costLine(size);
  const box = ui.wasmResult;
  const findings = state.wasmFindings;
  const bad = findings.some((f) => f.level === 'danger');
  report(box, {
    items: [
      { value: nice(String(size)), label: 'bytes' },
      { value: `about ${koin(cost)}`, label: `KOIN of Mana to upload, ${when}`, tone: 'warn' },
    ],
    says: bad
      ? 'The chain cannot run this file as it is: fix the red lines and build again.'
      : `The upload address needs at least this much KOIN as Mana. Mana comes back over about 5 days, but on a sealed contract the KOIN itself is stuck forever, so send only a little more.`,
    mood: bad ? 'bad' : 'info',
  });
  const ul = el('ul', 'findings');
  for (const f of findings) ul.append(findingItem(f));
  box.append(ul);
  box.hidden = false;
}

async function onWasm() {
  const file = ui.wasm.files?.[0];
  ui.wasmResult.hidden = true;
  if (!file) return;
  try {
    const r = readWasm(new Uint8Array(await file.arrayBuffer()));
    state.wasmSize = r.size;
    state.wasmFindings = r.findings;
    say(ui.wasmStatus, '');
    showWasm();
    if (state.account) showAccount();
  } catch (e) {
    state.wasmSize = null;
    say(ui.wasmStatus, e.message, 'bad');
  }
}

function showAccount() {
  const a = state.account;
  const items = [{ value: koin(a.mana), label: 'KOIN of Mana you can spend now', tone: a.mana > 0n ? 'good' : 'bad' }];
  let says = 'Open your .wasm file above to see if this is enough for the upload.';
  let mood = 'info';
  if (state.wasmSize !== null) {
    const { cost } = costLine(state.wasmSize);
    const enough = a.mana >= cost;
    items.push({ value: `about ${koin(cost)}`, label: 'KOIN of Mana the upload needs', tone: enough ? 'good' : 'bad' });
    says = enough
      ? 'Enough Mana for the upload. Check the address has no allowances before you upload (link below).'
      : `Not enough Mana yet: send about ${koin(cost - a.mana)} more KOIN to this address, or wait for Mana to refill.`;
    mood = enough ? 'good' : 'bad';
  }
  report(ui.accountResult, {
    items,
    says,
    mood,
    next: [
      { label: 'Check its allowances', href: `../allowances/?address=${encodeURIComponent(a.address)}`, primary: true },
      { label: 'Mana calculator', href: `../mana-calculator/?address=${encodeURIComponent(a.address)}` },
    ],
  });
  ui.accountResult.hidden = false;
}

async function checkAccount() {
  const address = ui.address.value.trim();
  ui.accountResult.hidden = true;
  if (!address) return say(ui.accountStatus, 'Paste the address you will upload from first, or press Connect wallet.', 'bad');
  ui.checkAccount.disabled = true;
  say(ui.accountStatus, 'Reading the chain…');
  try {
    const network = ui.network.value;
    const a = await readAccount(createReader({ network }), address);
    state.account = a;
    state.prices = a.prices;
    state.pricesNetwork = network;
    ui.allowances.href = `../allowances/?address=${encodeURIComponent(a.address)}`;
    say(ui.accountStatus, '');
    showAccount();
    if (state.wasmSize !== null) showWasm();
  } catch (e) {
    say(ui.accountStatus, plainError(e, 'Could not check: '), 'bad');
  } finally {
    ui.checkAccount.disabled = false;
  }
}

ui.checkSource.addEventListener('click', showSource);
$('example-source').addEventListener('click', () => {
  state.files = [];
  ui.source.value = EXAMPLE_SOURCE;
  showSource();
  ui.sourceResult.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
ui.files.addEventListener('change', async () => {
  try {
    state.files = await readFiles(ui.files.files ?? []);
    if (state.files.length) showSource();
  } catch (e) {
    state.files = [];
    say(ui.sourceStatus, e.message, 'bad');
  }
});
ui.wasm.addEventListener('change', onWasm);
ui.checkAccount.addEventListener('click', checkAccount);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') checkAccount(); });
if (params.get('address')) checkAccount();
