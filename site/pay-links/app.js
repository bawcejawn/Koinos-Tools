// Pay me links page. Making a link reads the chain only. Paying builds ONE token transfer here, has the
// payer's own Kondor wallet sign it, checks what was signed, and sends it. This file never sees a private
// key. Everything from a link, the chain, the address book or the person is shown with textContent only.
// What it keeps in this browser (the address book, and which payments were sent, so every tab knows) goes through ONE
// place: browserStorage().

import { utils } from 'koilib';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  KOIN, MAINNET_CHAIN_ID, checkPayee, checkRequest, findPayment, formatAmount, memoFor, newRequestId, readChainId,
  readRequestLink, readRequestToken, requestLink, typedAmount,
} from '../lib/tools/pay-links/src/request.js';
import { receiptFor, receiptText } from '../lib/tools/pay-links/src/receipt.js';
import { NETWORKS, blockHolding, describeError, payRequest, recallSent, sentKey, updateSent, withMyPayments } from '../lib/tools/pay-links/src/pay.js';
import { checkAddress, loadBook, makeKnowledge, resolveInput, saveEntry, storeBook } from '../lib/tools/address-book/src/address-book.js';
import { loadSiteFiles } from '../lib/tools/wallet-scanner/src/scanner.js';
import { addTimes } from '../lib/tools/wallet-history/src/history.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { plainError } from '../assets/errors.js';
import { anyTyped, live, plainAmount, shortAddress } from '../assets/live.js';
import { kondorAccounts, lastAnswerFromMemory, usingPocket, walletReady, walletSigner } from '../assets/wallet.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const EXPLORER_TX = (id) => `https://koinosscan.com/tx/${encodeURIComponent(id)}`;
const state = { connected: null, busy: false, request: null, token: null, payee: null, paid: null, checked: false, sent: [], counted: [], look: 0, opened: 0 };
const mine = new Map(); // the payments this tab sent, by request: known here even when the browser keeps nothing
// sent: the payments this browser sent for the request (withMyPayments); counted: the ids of those that state.paid was worked
// out with; checked: the receiver's address was looked at; look, opened: the newest look at the chain and the newest opening
// of a request (an older one that answers late is dropped).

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

const net = () => NETWORKS[$('network').value] ?? NETWORKS.mainnet;
const params = new URLSearchParams(location.search);

// ---- the only place this page touches localStorage ----

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function readBookNow() {
  const storage = browserStorage();
  return storage ? (await loadBook(storage)).book : { entries: [] };
}

async function fillContacts() {
  const book = await readBookNow();
  const pick = $('contacts');
  pick.replaceChildren(el('option', { value: '', text: 'Pick a saved address…' }), ...book.entries.map((e) => el('option', { value: e.address, text: `${e.label} (${e.address.slice(0, 6)}…${e.address.slice(-4)})` })));
  $('contacts-row').hidden = book.entries.length === 0;
}

// ---- make a link ----

$('contacts').addEventListener('change', () => {
  if ($('contacts').value) $('to').value = $('contacts').value;
});
$('token-pick').addEventListener('change', () => {
  $('token-row').hidden = $('token-pick').value !== 'other';
});

// KOIN on the chain picked: the real KOIN on mainnet, the test chain's own KOIN elsewhere.
async function koinOn(url, chainId) {
  if (isMainnetChainId(chainId)) return KOIN;
  // Test chains without the name service (like the local test chain kit) cannot say where KOIN is.
  const local = await readSystemAddress(url, 'koin').catch(() => null);
  if (!local) throw new Error('This test chain cannot say where its KOIN is. Pick "Another token" and paste the test KOIN address (npm run chain prints it).');
  return local;
}

// The link of a request on this site. On the test chain it says so, so it opens on the same chain.
function linkFor(req) {
  return requestLink(req, new URL('./', location.href).href).replace('?', $('network').value === 'local' ? '?network=local&' : '?');
}

$('make-link').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  $('make-link').disabled = true;
  $('made').hidden = true;
  try {
    const { rpc: url } = net();
    if (!$('to').value.trim()) throw new Error('Say who gets paid: paste an address, type an @name, or connect your wallet.');
    const amount = typedAmount($('amount').value);
    say('make-status', 'Checking…');
    const chainId = await readChainId(url);
    if ($('network').value === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    const who = await resolveInput($('to').value, { url, chainId });
    const token = $('token-pick').value === 'KOIN' ? await koinOn(url, chainId) : $('token').value.trim();
    const req = await checkRequest({ to: who.address, name: who.name ?? '', token, amount, note: $('note').value, id: newRequestId() });
    const info = await readRequestToken(url, req); // the amount must fit the token's decimals
    req.amount = formatAmount(info.raw, info.decimals);
    showLink(linkFor(req), `Pay ${req.amount} ${info.symbol} to ${req.name ? `@${req.name}` : `${req.to.slice(0, 8)}…`}${req.note ? `: ${req.note}` : ''}`);
    say('make-status', 'Your link is ready. Send it or show the QR code. Nothing was signed or sent.', 'ok');
  } catch (error) {
    say('make-status', plainError(error), 'bad');
  } finally {
    state.busy = false;
    $('make-link').disabled = false;
  }
});

// The payment page filling in beside the form. A picture only: the real request is checked by "Make my link".
const lookAgain = live($('link-form'), $('look'), () => {
  const typed = anyTyped('to', 'amount', 'note');
  const symbol = $('token-pick').value === 'KOIN' ? 'KOIN' : 'your token';
  const amount = typed ? plainAmount($('amount').value) : '50';
  const to = typed ? shortAddress($('to').value.trim()) : '@sam';
  const note = typed ? $('note').value.trim() : 'Bread for Friday';
  $('look-big').textContent = `Pay ${amount ?? '…'} ${symbol}`;
  $('look-to').textContent = `to ${to || '…'}`;
  $('look-note').textContent = note ? `“${note}”` : '';
  return typed;
});

function showLink(link, title) {
  $('made-title').textContent = title;
  $('made-link').textContent = link;
  $('made-open').href = link;
  drawQr(link);
  $('made').hidden = false;
}

// The QR code is drawn on a canvas from the library's module grid (no HTML from the library).
function drawQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const canvas = $('qr');
  const n = qr.getModuleCount();
  const quiet = 4;
  const cell = Math.floor(canvas.width / (n + quiet * 2));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  $('qr-download').href = canvas.toDataURL('image/png');
}

// ---- pay a link ----

const nextLook = () => { state.look += 1; return state.look; };
const requestKey = () => sentKey($('network').value, state.request);

async function openRequest(req) {
  nextLook();
  state.opened += 1;
  const { opened } = state;
  const late = () => opened !== state.opened; // another network was picked meanwhile
  Object.assign(state, { request: req, token: null, payee: null, paid: null, checked: false, sent: [], counted: [] });
  $('request').replaceChildren();
  $('payee-checks').replaceChildren();
  $('receipt-box').hidden = true;
  $('unchecked-row').hidden = true;
  $('unchecked-ok').checked = false;
  updatePayButton();
  $('make').hidden = true;
  $('pay').hidden = false;
  const { rpc: url } = net();
  say('paid-status', 'Reading the chain…');
  try {
    const chainId = await readChainId(url);
    if ($('network').value === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if ($('network').value !== 'mainnet' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a test chain.');
    const token = await readRequestToken(url, req);
    const payee = await checkPayee(url, req, { chainId });
    if (late()) return;
    Object.assign(state, { token, payee });
    showRequest(req);
    say('paid-status', 'Checking the address…');
    await showPayeeChecks(url, chainId, req, late);
    if (late()) return;
    state.checked = true;
    await refreshPaid();
  } catch (error) {
    if (!late()) say('paid-status', plainError(error, 'Could not read this request: '), 'bad');
  }
}

function showRequest(req) {
  const t = state.token;
  const who = req.name ? `@${req.name}` : 'this address';
  const unverified = req.token !== KOIN && $('network').value === 'mainnet' ? ' (not KOIN: check this token)' : '';
  $('request').replaceChildren(
    el('p', { class: 'big' }, el('strong', { text: `Pay ${req.amount} ${t.symbol}${unverified} to ${who}` })),
    req.note ? el('p', { text: `“${req.note}”` }) : null,
    el('p', { class: 'hint', text: `Address: ${req.to}` }),
    el('p', { class: 'hint', text: `Token: ${t.name} (${t.symbol}), ${req.token}` }),
  );
}

async function showPayeeChecks(url, chainId, req, late) {
  const box = $('payee-checks');
  box.replaceChildren();
  const add = (level, text) => { if (!late()) box.append(el('li', { class: `finding level-${level}`, text })); };
  if (state.payee.nameMoved) add('danger', `@${req.name} now points to ${state.payee.nameNow ?? 'nobody'}, not to the address in this link. The payment goes to the address in the link (${req.to}). Ask the person if that is still right.`);
  if (req.token !== KOIN && isMainnetChainId(chainId)) {
    if (state.token.fakeKoin) add('danger', `This token calls itself ${state.token.symbol}, but it is NOT the real KOIN. Do not pay unless you know why.`);
    else add('warning', 'This link asks for a token other than KOIN. Check it on the token report card first.');
  }
  try {
    const check = async () => {
      const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
      return checkAddress(req.to, { url, chainId, book: await readBookNow(), knowledge: makeKnowledge({ chainId, files, notes }) });
    };
    const report = await withTimeout(check(), 20_000, 'too slow');
    for (const f of report.findings.filter((x) => x.level !== 'info')) add(f.level, f.text);
  } catch {
    add('warning', 'Could not run the safety check on this address.');
  }
}

// The payments sent for this request (withMyPayments), kept in this browser: a reload or another tab must not ask for the
// same money again. sent = one this tab sent (again with its block once that is known); gone = ids that never landed.
// drop = ids the person says never arrived.
function keepSent({ sent = null, seen = [], gone = [], drop = [] }) {
  const key = requestKey();
  const own = (mine.get(key) ?? []).filter((m) => m.txId !== sent?.txId && !gone.includes(m.txId) && !drop.includes(m.txId));
  if (sent) own.push(sent);
  mine.set(key, own);
  state.sent = updateSent(browserStorage, $('network').value, state.request, { mine: own, seen, gone, drop });
}
// False when the browser keeps nothing (storage off or full): then only this tab knows what it sent.
const isKept = (txId) => recallSent(browserStorage, $('network').value, state.request).some((m) => m.txId === txId);

// Stops when this browser sent a payment for this request that the amount on Pay was worked out without.
function stopIfPaidElsewhere() {
  if (recallSent(browserStorage, $('network').value, state.request).every((m) => state.counted.includes(m.txId))) return;
  const error = new Error('A payment for this request was just sent from another tab, so this one stopped. Nothing was sent from here. Press Check again before you pay.');
  error.paidElsewhere = true;
  throw error;
}

const STALE_MS = 60 * 60_000; // far longer than any node's history lags behind its blocks

// A payment the history still does not list after an hour: only the person can say, with the receiver, that it never arrived.
function offerPayAgain(seen) {
  const stale = state.sent.filter((m) => Date.now() - m.at > STALE_MS && !seen.payments.some((p) => p.txId === m.txId));
  if (!stale.length) return;
  const again = el('button', { type: 'button', id: 'never-arrived', text: 'I asked the receiver: it did not arrive' });
  again.addEventListener('click', async () => {
    if (state.busy) return;
    const { opened } = state;
    again.disabled = true;
    const note = (text) => { if (opened === state.opened) say('pay-status', text, 'warn'); };
    try {
      const provider = new TimeoutProvider([net().rpc]);
      const gone = [];
      for (const { txId } of stale) {
        const block = await blockHolding(provider, txId);
        if (block) return note(`The chain holds this payment, in block ${block}. Ask the receiver to look again. If you still have to pay, ask them for a new link.`);
        gone.push(txId);
      }
      if (opened !== state.opened || state.busy) return undefined;
      note('The chain does not hold that payment, so it is no longer counted.');
      keepSent({ drop: gone });
      return await checkAgain();
    } catch {
      return note('The node could not say whether the payment is on the chain. Nothing changed: try again in a minute.');
    } finally {
      again.disabled = false;
    }
  });
  const where = seen.complete ? 'the receiver\'s history does not list it' : `it is not in the newest ${seen.searched} entries of the receiver's history`;
  $('paid-status').append(` It was sent more than an hour ago and ${where}. If it did not arrive, close other tabs of this page, then press: `, again);
}

async function refreshPaid() {
  const look = nextLook();
  const req = state.request;
  const { rpc: url } = net();
  state.paid = null; // Pay stays off until this look has its answer
  updatePayButton();
  say('paid-status', 'Looking for the payment…');
  const seen = await findPayment(url, req, state.token.raw).catch((e) => { if (look === state.look) throw e; });
  if (look !== state.look) return;
  // When each payment arrived, for the receipt. A node that cannot say leaves the date out.
  if (seen.status === 'paid') {
    const found = seen.payments.map((p) => ({ kind: 'tx', id: p.txId }));
    await addTimes(url, found);
    if (look !== state.look) return;
    seen.payments.forEach((p, i) => { p.time = found[i].time ?? null; });
  }
  // A payment sent from here or another tab counts before the history lists it, so nobody is asked for the same money twice.
  keepSent({});
  const { result: r, sent, counted, waiting } = withMyPayments(seen, state.token.raw, state.sent);
  keepSent({ seen: sent, gone: state.sent.filter((m) => !sent.some((k) => k.txId === m.txId)).map((m) => m.txId) });
  state.paid = waiting ? null : r;
  state.counted = state.sent.map((m) => m.txId);
  const t = state.token;
  if (waiting) {
    say('paid-status', waiting.blockNumber
      ? `Your payment is in block ${waiting.blockNumber}, but the node does not list it yet. Do not pay again: press Check again in a minute.`
      : 'Your payment is not listed yet. It may still arrive, so Pay stays off for 10 minutes after you sent it. Press Check again in a minute.', 'warn');
  } else if (r.status === 'paid') {
    say('paid-status', `✅ Paid: ${formatAmount(r.paid, t.decimals)} ${t.symbol} arrived (${counted ? `${counted.blockNumber ? `in block ${counted.blockNumber}` : 'in its block'}; the history list catches up in a minute` : `first from ${r.payments[0].from}`}).`, 'ok');
  } else if (r.status === 'part') {
    say('paid-status', `Part paid: ${formatAmount(r.paid, t.decimals)} of ${req.amount} ${t.symbol} so far.`, 'warn');
  } else {
    say('paid-status', r.complete ? 'Not paid yet.' : `Not paid in the newest ${r.searched} entries of the receiver's history. Older entries were not checked.`, r.complete ? '' : 'warn');
  }
  if ((waiting ?? counted) && !isKept((waiting ?? counted).txId)) $('paid-status').append(' Keep this page open until the history lists it: your browser does not let it remember the payment.');
  offerPayAgain(seen);
  drawReceipt(seen);
  $('unchecked-row').hidden = r.complete || r.status === 'paid' || Boolean(waiting);
  if ($('unchecked-row').hidden) $('unchecked-ok').checked = false;
  updatePayButton();
}

// ---- the receipt (item 78): shown once the request is paid, printable, with a link to check it again ----

function drawReceipt(result) {
  $('receipt-box').hidden = result.status !== 'paid';
  if (result.status !== 'paid') return;
  const r = receiptFor({ req: state.request, token: state.token, result, link: linkFor(state.request) });
  const rows = r.payments.map((p) => {
    const tx = el('a', { href: `../tx-explainer/?id=${encodeURIComponent(p.txId)}`, class: 'addr', text: `${p.txId.slice(0, 12)}…${p.txId.slice(-6)}` });
    return el('tr', {}, el('td', { class: 'addr', text: p.from }), el('td', { class: 'num', text: `${p.amount} ${r.symbol}` }), el('td', {}, tx, p.when ? el('br') : null, p.when ? el('span', { class: 'paper-check', text: p.when }) : null));
  });
  const check = el('a', { href: r.link, text: 'open the payment link' });
  $('receipt').replaceChildren(
    el('div', {}, el('h2', { text: 'Receipt' }), el('span', { class: 'paper-stamp paid', text: 'Paid' })),
    el('p', { class: 'paper-meta', text: `Receipt ${r.number} · checked on chain ${r.checked}` }),
    el('p', {}, el('strong', { text: 'Paid to: ' }), `${r.to}${r.name ? ` (@${r.name})` : ''}`),
    r.note ? el('p', {}, el('strong', { text: 'For: ' }), r.note) : null,
    el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'From' }), el('th', { class: 'num', text: 'Amount' }), el('th', { text: 'Transaction' }))), el('tbody', {}, ...rows)),
    el('p', { class: 'paper-total', text: `Total paid ${r.amount} ${r.symbol}` }),
    el('p', { class: 'paper-check' }, 'Anyone can check this on the Koinos chain: ', check, ` (${r.link})`),
  );
  $('copy-receipt').dataset.copyText = receiptText(r);
  $('copy-receipt').dataset.label = 'Copy receipt';
}

function updatePayButton() {
  $('check').disabled = state.busy; // a look while paying would change what the payment was worked out with
  const ready = state.connected && state.request && state.token && state.checked && state.paid && state.paid.status !== 'paid' && !state.busy
    && (state.paid.complete || $('unchecked-ok').checked);
  $('pay-now').disabled = !ready;
  if (!ready) {
    $('preview').hidden = true;
    return;
  }
  const t = state.token;
  const req = state.request;
  const due = t.raw - state.paid.paid;
  const left = state.paid.paid > 0n ? ` (what is left of ${req.amount})` : '';
  $('preview-lines').replaceChildren(
    el('li', { text: `You send ${formatAmount(due, t.decimals)} ${t.symbol}${left} from ${state.connected}.` }),
    el('li', { text: `To ${req.to}${req.name ? ` (@${req.name})` : ''}.` }),
    el('li', { text: `With the public memo "${memoFor(req.id)}". The note is not sent.` }),
    el('li', { text: 'You also spend a little Mana (it refills by itself). Nothing else is signed.' }),
  );
  $('preview').hidden = false;
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

// The header's Connect wallet presses this button too (site/assets/wallet.js), on either view.
const walletStatus = () => ($('pay').hidden ? 'make-status' : 'pay-status');
$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say(walletStatus(), 'Kondor was not found. On a computer, install the Kondor extension (link below) and reload this page. On a phone, press Connect wallet at the top and pick Use Pocket Signer.', 'bad');
    return;
  }
  say(walletStatus(), usingPocket() ? 'Waiting for Pocket Signer… share your address in its tab.' : 'Waiting for Kondor… pick an account in the Kondor window.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    const remembered = lastAnswerFromMemory();
    const address = Array.isArray(accounts) ? accounts.map((a) => a?.address).find((a) => ADDRESS.test(String(a))) : undefined;
    if (!address) throw new Error('Kondor did not share an account.');
    state.connected = address;
    $('connect').textContent = `Connected: ${address.slice(0, 6)}…${address.slice(-4)}`;
    if ($('pay').hidden) {
      if (remembered) {
        // Reconnected from memory: never fill where coins go by itself (shared computers).
        say('make-status', 'Connected. Type the address that gets paid, or press Connect Kondor to fill in yours.', 'ok');
      } else {
        if (!$('to').value.trim()) $('to').value = address; // "pay me": the connected wallet gets paid
        lookAgain();
        say('make-status', 'Connected. Your address is filled in as the one that gets paid.', 'ok');
      }
    } else {
      say('pay-status', 'Connected. Read the box above, then press Pay.', 'ok');
    }
    updatePayButton();
  } catch (e) {
    say(walletStatus(), describeError(e, 'connect'), 'bad');
  }
});

// Kondor's signer, handed plain data (the extension cannot receive class instances) and koilib's built-in
// token ABI for this token, so Kondor shows "transfer" with its details in words.
function kondorSigner(address, token) {
  const inner = walletSigner(address);
  const abi = JSON.parse(JSON.stringify(utils.tokenAbi));
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), { [token]: abi })));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

$('pay-now').addEventListener('click', async () => {
  if (state.busy || $('pay-now').disabled) return;
  state.busy = true;
  $('pay-now').disabled = true;
  $('check').disabled = true;
  $('network').disabled = true; // the payment, and what is kept about it, belong to the network it started on
  let step = 'start';
  let sending = null; // the payment's id, once it is handed to the node
  const t = state.token;
  const wallet = usingPocket() ? 'Pocket Signer' : 'Kondor';
  const steps = {
    check: 'Checking the request and the network…',
    estimate: `${wallet} opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…`,
    sign: `${wallet} opens again: this is the real one. Check it says transfer ${formatAmount(t.raw - state.paid.paid, t.decimals)} ${t.symbol}, and accept…`,
    send: 'Sending…',
    wait: 'Sent. Waiting for the next block…',
    confirm: 'Looking for your payment on the chain…',
  };
  try {
    stopIfPaidElsewhere();
    const { rpc: url, network } = net();
    const r = await payRequest({
      provider: new TimeoutProvider([url]), nodeUrl: url, signer: kondorSigner(state.connected, state.request.token),
      payer: state.connected, request: state.request, raw: t.raw, due: t.raw - state.paid.paid, allowUnchecked: $('unchecked-ok').checked, network,
      onStep: (s) => { step = s; say('pay-status', steps[s] ?? s); },
      onSending: (txId) => { stopIfPaidElsewhere(); sending = txId; keepSent({ sent: { txId, at: Date.now() } }); },
    });
    const box = $('pay-status');
    box.className = 'result ok';
    box.replaceChildren(`Paid ${formatAmount(r.sent, t.decimals)} ${t.symbol} (block ${r.blockNumber}). `);
    if (network === 'mainnet') box.append(el('a', { href: EXPLORER_TX(r.transactionId), target: '_blank', rel: 'noopener noreferrer', text: 'See it on KoinosScan' }));
    else box.append(`Transaction ${r.transactionId}.`);
    keepSent({ sent: { txId: sending, at: Date.now(), blockNumber: r.blockNumber, arrived: r.arrived } });
    try {
      await refreshPaid();
    } catch {
      state.paid = null; // paid, but nobody could look: Pay stays off until Check again has
      say('paid-status', 'Your payment is in its block, but the node did not answer the last look. Press Check again in a minute.', 'warn');
    }
  } catch (e) {
    if (e?.unconfirmed || e?.paidElsewhere || step === 'confirm') state.paid = null; // it may have gone out: Pay stays off until Check again has looked
    else if (sending) keepSent({ gone: [sending] }); // the chain said no: nothing was paid
    say('pay-status', e?.paidElsewhere ? e.message : describeError(e, step), 'bad');
  } finally {
    state.busy = false;
    $('network').disabled = false;
    updatePayButton();
  }
});

$('unchecked-ok').addEventListener('change', updatePayButton);
$('print-receipt').addEventListener('click', () => {
  $('receipt').classList.add('printing');
  window.print();
});
window.addEventListener('afterprint', () => $('receipt').classList.remove('printing'));
// Without the token's details (the node did not answer the first time) the whole request is read again.
const checkAgain = () => (state.token ? refreshPaid() : openRequest(state.request)).catch((e) => say('paid-status', plainError(e), 'bad'));
$('check').addEventListener('click', () => { if (state.request) checkAgain(); });
// Another tab of this browser paid this request, or learned what became of a payment: look again.
window.addEventListener('storage', (e) => {
  if (state.request && state.token && !state.busy && e.key === sentKey($('network').value, state.request)) checkAgain();
});

$('save-payee').addEventListener('click', async () => {
  const storage = browserStorage();
  if (!storage || !state.request) return;
  try {
    const { book } = await loadBook(storage);
    const old = book.entries.find((e) => e.address === state.request.to);
    if (old) {
      say('pay-status', `Already in your address book as "${old.label}".`, 'ok');
      return;
    }
    const label = state.request.name ? `@${state.request.name}` : `Paid via link ${state.request.id}`;
    const next = await saveEntry(book, { address: state.request.to, label, note: state.request.note });
    storeBook(storage, next);
    say('pay-status', `Saved as "${label}" in your address book (this browser only).`, 'ok');
  } catch (e) {
    say('pay-status', plainError(e), 'bad');
  }
});

// ---- start ----

if (params.get('network') === 'local') {
  $('network').value = 'local';
  $('network').closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
function showWhere() {
  const main = $('network').value === 'mainnet';
  $('where').className = `where ${main ? 'good' : 'unsure'}`;
  $('where').textContent = main ? 'Payments on Koinos mainnet, paid in your own Kondor wallet.' : 'Practice on the local test chain on this computer. Nothing here is real money.';
}
$('network').addEventListener('change', () => {
  showWhere();
  if (state.request) openRequest(state.request); // what was read and what is kept belong to the network picked before
});
showWhere();
fillContacts();
readRequestLink(params)
  .then((req) => { if (req) return openRequest(req); return null; })
  .catch((error) => {
    $('make').hidden = true;
    $('pay').hidden = false;
    say('paid-status', `${error.message} Nothing can be paid from this link.`, 'bad');
    $('connect').disabled = true;
  });
