// Split the bill page. READ ONLY: it makes a bill link and reads who has paid. It builds, signs and sends
// nothing: each share is paid on the Pay me links page, in the payer's own wallet, after its preview.
// Everything from a link, the chain, the address book or the person is shown with textContent only.
// The address book (koinos-tools.address-book.v1) is only read, in ONE place: bookStorage().

import {
  KOIN, MAINNET_CHAIN_ID, checkPayee, formatAmount, readChainId, readRequestToken,
} from '../lib/tools/pay-links/src/request.js';
import {
  billLink, billStatus, billTotal, makeBill, readBillLink, readPeople, reminderFor, shareAmounts, shareLink,
} from '../lib/tools/split-bill/src/split.js';
import { loadBook, resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { copyButton } from '../assets/copy.js';
import { keepNodes } from '../assets/viewer.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const NETWORKS = Object.freeze({
  mainnet: 'https://api.koinos.io',
  local: 'http://127.0.0.1:8280',
});
const state = { busy: false, bill: null, token: null };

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

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

const network = () => ($('network').value === 'local' ? 'local' : 'mainnet');
const rpc = () => NETWORKS[network()];
const params = new URLSearchParams(location.search);

// Links made or opened on the test chain keep ?network=local, so they open on the same chain.
function onNetwork(link) {
  return network() === 'local' ? link.replace('?', '?network=local&') : link;
}

// ---- the address book: read only, the only place this page touches localStorage ----

function bookStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function fillContacts() {
  const storage = bookStorage();
  const book = storage ? (await loadBook(storage)).book : { entries: [] };
  const options = (first) => [el('option', { value: '', text: first }), ...book.entries.map((e) => el('option', { value: e.address, text: `${e.label} (${e.address.slice(0, 6)}…${e.address.slice(-4)})` }))];
  $('contacts').replaceChildren(...options('Pick a saved address…'));
  $('people-contacts').replaceChildren(...options('Pick a saved name…'));
  for (const [i, e] of book.entries.entries()) $('people-contacts').options[i + 1].dataset.label = e.label;
  $('contacts-row').hidden = book.entries.length === 0;
  $('people-contacts-row').hidden = book.entries.length === 0;
}

$('contacts').addEventListener('change', () => {
  if ($('contacts').value) $('to').value = $('contacts').value;
});
$('people-contacts').addEventListener('change', () => {
  const opt = $('people-contacts').selectedOptions[0];
  if (!opt?.value) return;
  const box = $('people');
  box.value = `${box.value.replace(/\s+$/, '')}${box.value.trim() ? '\n' : ''}${opt.dataset.label}`;
  $('people-contacts').value = '';
});
$('token-pick').addEventListener('change', () => {
  $('token-row').hidden = $('token-pick').value !== 'other';
});

// KOIN on the chain picked: the real KOIN on mainnet, the test chain's own KOIN elsewhere.
async function koinOn(url, chainId) {
  if (isMainnetChainId(chainId)) return KOIN;
  const local = await readSystemAddress(url, 'koin').catch(() => null);
  if (!local) throw new Error('This test chain cannot say where its KOIN is. Pick "Another token" and paste the test KOIN address (npm run chain prints it).');
  return local;
}

async function checkNode(url) {
  const chainId = await readChainId(url);
  if (network() === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
  if (network() !== 'mainnet' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a test chain.');
  return chainId;
}

// ---- split a bill ----

$('split').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  $('split').disabled = true;
  $('made').hidden = true;
  try {
    const url = rpc();
    say('make-status', 'Checking…');
    const people = readPeople($('people').value);
    const chainId = await checkNode(url);
    const who = await resolveInput($('to').value, { url, chainId });
    const token = $('token-pick').value === 'KOIN' ? await koinOn(url, chainId) : $('token').value.trim();
    const info = await readRequestToken(url, { token, amount: '1' });
    const { shares, total } = shareAmounts(people, $('total').value, info.decimals);
    const bill = await makeBill({ to: who.address, name: who.name ?? '', token, note: $('note').value, people, amounts: shares, decimals: info.decimals });
    const link = onNetwork(billLink(bill, new URL('./', location.href).href));
    $('made-title').textContent = `${formatAmount(total, info.decimals)} ${info.symbol} split ${bill.shares.length} ways, paid back to ${bill.name ? `@${bill.name}` : `${bill.to.slice(0, 8)}…`}${bill.note ? `: ${bill.note}` : ''}`;
    $('made-shares').replaceChildren(...bill.shares.map((s) => el('li', { class: 'finding level-info', text: `${s.who}: ${s.amount} ${info.symbol}` })));
    $('made-link').textContent = link;
    $('made-open').href = link;
    $('made').hidden = false;
    const warn = info.fakeKoin ? ' Careful: this token calls itself KOIN but is not the real KOIN.' : '';
    say('make-status', `Your bill is ready. Send the link to the group. Nothing was signed or sent.${warn}`, warn ? 'warn' : 'ok');
  } catch (error) {
    say('make-status', plainError(error), 'bad');
  } finally {
    state.busy = false;
    $('split').disabled = false;
  }
});

// ---- open a bill ----

// Someone who opens a bill came to pay their share: the bill is all they see.
function showBillFirst() {
  $('calc').hidden = true;
  $('make').hidden = true;
  $('koin-bill').open = true;
  $('koin-bill').querySelector('summary').hidden = true;
}

async function openBill(bill) {
  state.bill = bill;
  showBillFirst();
  $('bill').hidden = false;
  say('bill-status', 'Reading the chain…');
  try {
    const url = rpc();
    const chainId = await checkNode(url);
    state.token = await readRequestToken(url, { token: bill.token, amount: bill.shares[0].amount });
    const t = state.token;
    // The link's @name is only a label: on mainnet it is looked up again, and a mismatch is shown in red.
    const payee = await checkPayee(url, bill, { chainId }).catch(() => ({ nameMoved: false }));
    const total = billTotal(bill, t.decimals);
    const notKoin = bill.token !== KOIN && network() === 'mainnet';
    $('bill-head').replaceChildren(...keepNodes(
      el('p', { class: 'big' }, el('strong', { text: `${formatAmount(total, t.decimals)} ${t.symbol} split ${bill.shares.length} ways` })),
      bill.note ? el('p', { text: `“${bill.note}”` }) : null,
      el('p', { class: 'hint', text: `Paid back to ${bill.name ? `@${bill.name}, ` : ''}${bill.to}` }),
      payee.nameMoved ? el('p', { class: 'finding level-danger', text: `@${bill.name} belongs to ${payee.nameNow ?? 'nobody'}, not to the address in this link. Payments go to the address in the link (${bill.to}). Ask the person before paying.` }) : null,
      notKoin ? el('p', { class: 'finding level-warning', text: t.fakeKoin ? `This token calls itself ${t.symbol}, but it is NOT the real KOIN.` : `Not KOIN: ${t.name} (${t.symbol}), ${bill.token}. Check it on the token report card first.` }) : null,
    ));
    await refresh();
  } catch (error) {
    say('bill-status', plainError(error, 'Could not read this bill: '), 'bad');
  }
}

const MARK = { paid: '✅ Paid', part: '◐ Part paid', unpaid: '○ Not paid yet' };

async function refresh() {
  const bill = state.bill;
  const t = state.token;
  say('bill-status', 'Looking for payments…');
  const s = await billStatus(rpc(), bill, t.decimals);
  $('shares').replaceChildren(...s.shares.map((share, i) => {
    const row = el('li', { class: `share ${share.status}` },
      el('span', { class: 'who', text: share.who }),
      el('span', { class: 'amount', text: `${formatAmount(share.due, t.decimals)} ${t.symbol}` }),
      el('span', { class: 'mark', text: share.status === 'part' ? `${MARK.part} (${formatAmount(share.paid, t.decimals)})` : MARK[share.status] }));
    if (share.status !== 'paid') {
      const link = onNetwork(shareLink(bill, i, new URL('../pay-links/', location.href).href));
      row.append(el('a', { class: 'button', href: link, text: 'Pay my share' }));
      row.append(' ', copyButton(reminderFor(bill, share, { amount: formatAmount(share.due - share.paid, t.decimals), symbol: t.symbol, link }), 'Copy reminder'));
    }
    return row;
  }));
  const pct = s.total > 0n ? Number((s.paid * 100n) / s.total) : 0;
  $('bill-progress').value = pct;
  const sum = `${s.paidCount} of ${bill.shares.length} paid (${formatAmount(s.paid, t.decimals)} of ${formatAmount(s.total, t.decimals)} ${t.symbol}).`;
  if (s.paidCount === bill.shares.length) say('bill-status', `✅ Everyone has paid: ${sum}`, 'ok');
  else say('bill-status', s.complete ? sum : `${sum} Only the newest ${s.searched} entries of the receiver's history were checked.`, s.complete ? '' : 'warn');
}

$('check').addEventListener('click', () => {
  if (state.bill && state.token) refresh().catch((e) => say('bill-status', plainError(e), 'bad'));
});

// ---- start ----

if (params.get('network') === 'local') {
  $('network').value = 'local';
  $('koin-bill').open = true;
  $('network').closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
function showWhere() {
  const main = network() === 'mainnet';
  $('where').className = `where ${main ? 'good' : 'unsure'}`;
  $('where').textContent = main ? 'Bills on Koinos mainnet. Each person pays in their own Kondor wallet.' : 'Practice on the local test chain on this computer. Nothing here is real money.';
}
$('network').addEventListener('change', showWhere);
showWhere();
fillContacts();
readBillLink(params)
  .then((bill) => (bill ? openBill(bill) : null))
  .catch((error) => {
    showBillFirst();
    $('bill').hidden = false;
    say('bill-status', `${error.message} Ask for a new link.`, 'bad');
  });
