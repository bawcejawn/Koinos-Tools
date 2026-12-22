// Invoice tracker: the page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from a person, a file or the chain is shown as text (textContent), never as HTML.
// The invoice list is kept in this browser's localStorage under STORE_KEY, and in files the person saves.
// Payments are read from the chain with the Pay me links check (account history, read only).

import {
  DAMAGED_KEY, LIMITS, STATUS_WORDS, STORE_KEY, checkPayments, invoiceText, invoiceTotal, invoicesCsv, lineTotal, listFile, makeInvoice, markPaid,
  copyOf, markUnpaid, moneyText, nextNumber, parseNumber, readList, reminderText, statusOf, today, waitingTotals,
} from '../lib/tools/invoice-tracker/src/invoice-tracker.js';
import { addTimes } from '../lib/tools/wallet-history/src/history.js';
import { plainError } from '../assets/errors.js';
import { live } from '../assets/live.js';

const $ = (id) => document.getElementById(id);
const NODES = Object.freeze({ mainnet: 'https://api.koinos.io', local: 'http://127.0.0.1:8280' });
const PAY_BASE = new URL('../pay-links/', location.href).href;
const state = { invoices: [], chain: new Map(), shown: null, damaged: null };

const params = new URLSearchParams(location.search);
const network = $('network');
if (params.get('network') === 'local') {
  network.value = 'local';
  network.closest('details')?.setAttribute('open', '');
}

function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function say(id, text, kind = '') {
  $(id).textContent = text;
  $(id).className = kind ? `result ${kind}` : 'result';
}
function button(text, onClick, cls = 'secondary copy-small') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function download(text, name, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// ---- the saved list ----
function store() {
  try {
    localStorage.setItem(STORE_KEY, listFile(state.invoices));
    return true;
  } catch {
    say('list-status', 'This browser would not keep the list. Press Save list as file so you do not lose it.', 'bad');
    return false;
  }
}
async function load() {
  let text = null;
  try {
    text = localStorage.getItem(STORE_KEY);
  } catch {
    text = null;
  }
  // The next save writes over the list, so one that could not be read whole is put aside first: nothing is lost.
  const putAside = () => {
    state.damaged = text;
    try {
      localStorage.setItem(DAMAGED_KEY, text);
      return 'The old list is kept: save it as a file below.';
    } catch {
      return 'This browser has no room to keep the old list: save it as a file below before you close this page.';
    }
  };
  try {
    const { invoices, dropped } = await readList(text, { base: PAY_BASE });
    state.invoices = invoices;
    if (dropped) {
      say('list-status', `${dropped} saved invoice(s) could not be read and are not in the list. ${putAside()}`, 'bad');
    }
  } catch {
    state.invoices = [];
    say('list-status', `The saved list could not be read, so this one starts empty. ${putAside()} You can also open a list file you saved.`, 'bad');
  }
  showDamaged();
}
function showDamaged() {
  let kept = state.damaged; // this visit's, even when the browser had no room for it
  try {
    kept ??= localStorage.getItem(DAMAGED_KEY);
  } catch {
    // storage is blocked: only this visit's copy
  }
  $('damaged').hidden = !kept;
  return kept;
}

// ---- the form ----
function addLine(what = '', qty = '1', price = '') {
  const tr = el('tr');
  const cell = (value, label, mode) => {
    const td = el('td');
    td.dataset.label = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.setAttribute('aria-label', label);
    input.autocomplete = 'off';
    if (mode) input.inputMode = mode;
    input.addEventListener('input', showTotal);
    td.append(input);
    return td;
  };
  const remove = el('td');
  remove.append(button('Remove', () => {
    tr.remove();
    showTotal();
  }));
  tr.append(cell(what, 'What', ''), cell(qty, 'Quantity', 'decimal'), cell(price, 'Price each', 'decimal'), remove);
  $('lines').append(tr);
}
function readLines() {
  return [...$('lines').querySelectorAll('tr')].map((tr) => {
    const [what, qty, price] = [...tr.querySelectorAll('input')].map((i) => i.value);
    return { what, qty, price };
  });
}
let lookAgain = null; // set once the page is ready: redraws the invoice beside the form
function showTotal() {
  lookAgain?.();
  let total = 0n;
  try {
    for (const line of readLines()) if (line.price.trim()) total += lineTotal(line);
    $('total').textContent = `${moneyText(total)} ${$('currency').value.trim()}`;
  } catch {
    $('total').textContent = 'check the numbers';
  }
}
function resetForm() {
  $('number').value = nextNumber(state.invoices);
  $('bill-to').value = '';
  $('note').value = '';
  $('pay-amount').value = '';
  $('issued').value = today();
  $('due').value = '';
  $('lines').replaceChildren();
  addLine();
  showTotal();
}

function fillForm(v) {
  $('number').value = v.number;
  $('from').value = v.from;
  $('bill-to').value = v.billTo;
  $('currency').value = v.currency;
  $('issued').value = v.issued;
  $('due').value = v.due;
  $('note').value = v.note;
  $('pay-to').value = v.payTo;
  $('pay-amount').value = v.payAmount;
  if (v.payTo) $('koin-box').setAttribute('open', '');
  $('lines').replaceChildren();
  for (const it of v.items) addLine(it.what, it.qty, it.price);
  showTotal();
}

async function save() {
  // The address may have been filled in by Connect wallet while this part is closed: closed and with no amount
  // means no KOIN link was asked for.
  const koin = $('koin-box').open || $('pay-amount').value.trim() !== '';
  try {
    if (state.invoices.length >= LIMITS.invoices) throw new Error(`This list is full (${LIMITS.invoices} invoices). Press Save list as file, then delete old ones to make room.`);
    const inv = await makeInvoice({
      number: $('number').value, from: $('from').value, billTo: $('bill-to').value, currency: $('currency').value,
      issued: $('issued').value, due: $('due').value, note: $('note').value, items: readLines(),
      payTo: koin ? $('pay-to').value.trim() : '', payAmount: $('pay-amount').value.trim(),
    }, { base: PAY_BASE });
    if (state.invoices.some((x) => x.number === inv.number)) $('more-box').open = true; // where the number is
    if (state.invoices.some((x) => x.number === inv.number)) throw new Error(`You already have invoice ${inv.number}. Pick another number.`);
    state.invoices.unshift(inv);
    const kept = store();
    drawList();
    showPaper(inv);
    if (kept) say('status', `Invoice ${inv.number} saved. Print it or copy it below.`, 'good');
    else say('status', `Invoice ${inv.number} is ready below, but this browser did not keep it. Press Save list as file so you do not lose it.`, 'bad');
    resetForm();
  } catch (e) {
    say('status', plainError(e), 'bad');
  }
}

// ---- the printable invoice ----
function showPaper(inv) {
  state.shown = inv.id;
  drawPaper($('paper'), inv, statusOf(inv, state.chain.get(inv.id)));
  $('copy-text').dataset.copyText = invoiceText(inv);
  $('copy-text').dataset.label = 'Copy as text';
  $('copy-link').hidden = !inv.pay;
  if (inv.pay) {
    $('copy-link').dataset.copyText = inv.pay.link;
    $('copy-link').dataset.label = 'Copy pay link';
  }
  $('paper-box').hidden = false;
}

// The invoice as it prints. Also the one that fills in beside the form (a picture: its heading is a plain line there).
function drawPaper(paper, inv, status, heading = 'h2') {
  const head = el('div');
  head.append(el(heading, `Invoice ${inv.number}`, heading === 'h2' ? '' : 'paper-title'));
  if (status === 'paid' || status === 'overdue') head.append(el('span', STATUS_WORDS[status], `paper-stamp ${status}`));
  const meta = el('p', `Date ${inv.issued}${inv.due ? ` · Due ${inv.due}` : ''}`, 'paper-meta');
  const who = el('p');
  if (inv.from) who.append(el('strong', 'From: '), inv.from, el('br'));
  who.append(el('strong', 'Bill to: '), inv.billTo);
  const table = el('table');
  const thead = el('thead');
  const hr = el('tr');
  hr.append(el('th', 'What'), el('th', 'Qty', 'num'), el('th', 'Price', 'num'), el('th', 'Amount', 'num'));
  thead.append(hr);
  const body = el('tbody');
  for (const it of inv.items) {
    const tr = el('tr');
    tr.append(el('td', it.what), el('td', it.qty, 'num'), el('td', moneyText(parseNumber(it.price, 8)), 'num'), el('td', moneyText(lineTotal(it)), 'num'));
    body.append(tr);
  }
  table.append(thead, body);
  const total = el('p', `Total ${moneyText(invoiceTotal(inv))} ${inv.currency}`, 'paper-total');
  paper.replaceChildren(head, meta, who, table, total);
  if (inv.pay) {
    const pay = el('p');
    const a = el('a', 'this Pay me link');
    a.href = inv.pay.link;
    pay.append(`Pay ${inv.pay.amount} KOIN with `, a, ` to ${inv.pay.to}.`);
    paper.append(pay, el('p', inv.pay.link, 'paper-check'));
  }
  if (inv.note) paper.append(el('p', inv.note));
}

const EXAMPLE = Object.freeze({
  from: 'Ana, garden work', billTo: "Sam's Bakery", items: [{ what: 'Hedge trimmed', qty: '1', price: '80' }, { what: 'Plants', qty: '6', price: '4.50' }], note: 'Thank you!',
});
// Only lines whose numbers can be read; a half-typed one shows once it is whole.
function goodLines() {
  return readLines().filter((line) => {
    try {
      return (line.what.trim() || line.price.trim()) && line.price.trim() && lineTotal(line) >= 0n;
    } catch {
      return false;
    }
  });
}
function look() {
  const typed = $('bill-to').value.trim() !== '' || $('from').value.trim() !== '' || readLines().some((l) => l.what.trim() || l.price.trim());
  const mine = { from: $('from').value.trim(), billTo: $('bill-to').value.trim() || '…', items: goodLines(), note: $('note').value.trim() };
  drawPaper($('look-paper'), {
    ...(typed ? mine : EXAMPLE), number: $('number').value.trim(), issued: $('issued').value, due: $('due').value, currency: $('currency').value.trim(), pay: null,
  }, 'unpaid', 'p');
  const koin = $('pay-amount').value.trim();
  if (typed && /^\d+(\.\d+)?$/.test(koin)) $('look-paper').append(el('p', `Pay ${koin} KOIN with a Pay me link (added when you save).`));
  return typed;
}

// ---- the list ----
function drawList() {
  const rows = state.invoices.map((inv) => {
    const status = statusOf(inv, state.chain.get(inv.id));
    const tr = el('tr');
    const actions = el('td');
    actions.append(button('Open', () => {
      showPaper(inv);
      $('paper-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }), ' ');
    actions.append(button(status === 'paid' && inv.paid ? 'Mark unpaid' : 'Mark paid', () => {
      const i = state.invoices.findIndex((x) => x.id === inv.id);
      if (i < 0) return;
      state.invoices[i] = inv.paid ? markUnpaid(inv) : markPaid(inv);
      store();
      drawList();
      if (state.shown === inv.id) showPaper(state.invoices[i]);
    }), ' ');
    if (status !== 'paid') {
      const remind = button('Copy reminder', () => {});
      remind.dataset.copyText = reminderText(inv);
      remind.dataset.label = 'Copy reminder';
      actions.append(remind, ' ');
    }
    actions.append(button('Copy as new', () => {
      fillForm(copyOf(inv, state.invoices));
      say('status', `Copied from ${inv.number}: change what you need, then press Save invoice.`, 'good');
      $('bill-to').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }), ' ');
    actions.append(button('Delete', () => {
      if (actions.dataset.sure !== 'yes') {
        actions.dataset.sure = 'yes';
        actions.lastChild.textContent = 'Sure? Delete';
        return;
      }
      state.invoices = state.invoices.filter((x) => x.id !== inv.id);
      store();
      drawList();
      if (state.shown === inv.id) $('paper-box').hidden = true;
    }));
    const chain = state.chain.get(inv.id);
    const statusCell = el('td', STATUS_WORDS[status], `status-${status}`);
    if (chain?.status === 'part') statusCell.append(el('br'), el('span', `${moneyText(chain.paid)} of ${inv.pay.amount} KOIN`, 'hint'));
    if (inv.pay && !inv.paid && chain?.status !== 'paid') statusCell.append(el('br'), el('span', 'KOIN link', 'hint'));
    tr.append(el('td', inv.number), el('td', inv.billTo), el('td', `${moneyText(invoiceTotal(inv))} ${inv.currency}`), el('td', inv.due || '—'), statusCell, actions);
    return tr;
  });
  $('list').replaceChildren(...rows);
  $('list-table').hidden = !rows.length;
  const count = (s) => state.invoices.filter((inv) => statusOf(inv, state.chain.get(inv.id)) === s).length;
  const waiting = waitingTotals(state.invoices, state.chain).map((w) => `${moneyText(w.raw)} ${w.currency}`).join(' + ');
  $('summary').textContent = rows.length
    ? `${rows.length} invoice(s): ${count('paid')} paid, ${count('unpaid') + count('part')} waiting, ${count('overdue')} overdue.${waiting ? ` Still to come in: ${waiting}.` : ''}`
    : 'No invoices yet.';
}

async function check() {
  const waiting = state.invoices.filter((inv) => inv.pay && !inv.paid);
  if (!waiting.length) return say('list-status', 'No KOIN invoices are waiting. Invoices paid another way: press Mark paid.', '');
  $('check').disabled = true;
  say('list-status', 'Reading the chain…');
  try {
    const found = await checkPayments(NODES[network.value], waiting);
    for (const [id, r] of found) state.chain.set(id, r);
    // The day it was paid, from the chain (today, when the node gives no date).
    const last = [...found.values()].filter((r) => r.status === 'paid').map((r) => ({ kind: 'tx', id: r.payments.at(0)?.txId })).filter((x) => x.id);
    if (last.length) await addTimes(NODES[network.value], last);
    const paidOn = new Map(last.map((x) => [x.id, x.time]));
    let newlyPaid = 0;
    state.invoices = state.invoices.map((inv) => {
      const r = found.get(inv.id);
      if (r?.status !== 'paid') return inv;
      newlyPaid += 1;
      const txId = r.payments.at(0)?.txId ?? null; // newest first: the payment that finished it
      const time = paidOn.get(txId);
      return markPaid(inv, { how: 'chain', txId, now: time ? new Date(time) : new Date() });
    });
    store();
    drawList();
    if (state.shown) {
      const inv = state.invoices.find((x) => x.id === state.shown);
      if (inv) showPaper(inv);
    }
    // A busy address: older payments were not looked at, so "not paid" is not certain.
    const cut = [...found.values()].some((r) => r.status !== 'paid' && !r.complete) ? ' Only the newest 500 entries of your address were read: an older payment may be missing.' : '';
    say('list-status', `${newlyPaid ? `${newlyPaid} invoice(s) are now paid.` : 'No new payments found.'}${cut}`, newlyPaid ? 'good' : '');
  } catch (e) {
    say('list-status', plainError(e, 'Could not check: '), 'bad');
  } finally {
    $('check').disabled = false;
  }
}

async function openFile(file) {
  try {
    const { invoices, dropped } = await readList(await file.text(), { base: PAY_BASE });
    const have = new Set(state.invoices.map((x) => x.id));
    const added = invoices.filter((x) => !have.has(x.id));
    if (added.length + state.invoices.length > LIMITS.invoices) throw new Error(`That would make more than ${LIMITS.invoices} invoices, so nothing was added. Save this list as a file and delete old ones first.`);
    state.invoices = [...added, ...state.invoices].sort((a, b) => b.issued.localeCompare(a.issued));
    if (!store()) return drawList();
    drawList();
    resetForm();
    say('list-status', `Added ${added.length} invoice(s)${dropped ? `; ${dropped} damaged one(s) left out` : ''}.`, 'good');
  } catch (e) {
    say('list-status', plainError(e), 'bad');
  }
}

$('add-line').addEventListener('click', () => addLine());
$('currency').addEventListener('input', showTotal);
$('save').addEventListener('click', save);
$('print').addEventListener('click', () => {
  $('paper').classList.add('printing');
  window.print();
});
window.addEventListener('afterprint', () => $('paper').classList.remove('printing'));
$('check').addEventListener('click', check);
$('save-file').addEventListener('click', () => download(listFile(state.invoices), `invoices-${today()}.json`, 'application/json'));
$('save-csv').addEventListener('click', () => download(invoicesCsv(state.invoices, state.chain), `invoices-${today()}.csv`, 'text/csv'));
$('open-file').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) openFile(file);
  e.target.value = '';
});

$('save-damaged').addEventListener('click', () => {
  const kept = showDamaged();
  if (kept) download(kept, `invoices-old-${today()}.json`, 'application/json');
});
// Another tab changed the list: show that one, so saving here never writes over it.
window.addEventListener('storage', async (e) => {
  if (e.key !== STORE_KEY) return;
  await load();
  drawList();
});

await load();
drawList();
resetForm();
lookAgain = live($('invoice-form'), $('look'), look);
