// Tip jar page. READ ONLY: it makes a tip button and, for a visitor, a fresh Pay me request for the tip
// they pick, then opens it on the Pay me links page. It builds, signs and sends nothing.
// Everything from a link, the chain, the address book or the person is shown with textContent only.
// The address book (koinos-tools.address-book.v1) is only read, in ONE place: bookStorage().

import { KOIN, MAINNET_CHAIN_ID, checkPayee, parseAmount, readChainId, readRequestToken, typedAmount } from '../lib/tools/pay-links/src/request.js';
import { buttonSnippet, buttonText, checkJar, jarLink, markdownSnippet, readAmounts, readJarLink, tipPayLink, tipRequest } from '../lib/tools/tip-jar/src/tip.js';
import { loadBook, resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { readSystemAddress } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { qrcode } from '../lib/qrcode-generator/qrcode.mjs';
import { plainError } from '../assets/errors.js';
import { keepNodes } from '../assets/viewer.js';
import { anyTyped, live } from '../assets/live.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
const NETWORKS = Object.freeze({
  mainnet: 'https://api.koinos.io',
  local: 'http://127.0.0.1:8280',
});
const state = { busy: false, jar: null, token: null, amount: null };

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
const onNetwork = (link) => (network() === 'local' ? link.replace('?', '?network=local&') : link);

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
  $('contacts').replaceChildren(el('option', { value: '', text: 'Pick a saved address…' }), ...book.entries.map((e) => el('option', { value: e.address, text: `${e.label} (${e.address.slice(0, 6)}…${e.address.slice(-4)})` })));
  $('contacts-row').hidden = book.entries.length === 0;
}

$('contacts').addEventListener('change', () => {
  if ($('contacts').value) $('to').value = $('contacts').value;
});
$('token-pick').addEventListener('change', () => {
  $('token-row').hidden = $('token-pick').value !== 'other';
});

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

// ---- make a tip button ----

$('make-jar').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  $('make-jar').disabled = true;
  $('made').hidden = true;
  try {
    const url = rpc();
    say('make-status', 'Checking…');
    const chainId = await checkNode(url);
    const who = await resolveInput($('to').value, { url, chainId });
    const token = $('token-pick').value === 'KOIN' ? await koinOn(url, chainId) : $('token').value.trim();
    const jar = await checkJar({ to: who.address, name: who.name ?? '', token, title: $('title').value, amounts: $('amounts').value });
    const info = await readRequestToken(url, { token, amount: jar.amounts[0] }); // the amounts must fit the token's decimals
    for (const a of jar.amounts) parseAmount(a, info.decimals); // too many decimal places: a plain message
    const base = new URL('./', location.href).href;
    const link = onNetwork(jarLink(jar, base));
    const options = { base, symbol: info.symbol };
    $('made-button').textContent = `🫙 ${buttonText(jar, info.symbol)}`;
    $('made-button').href = link;
    $('made-html').textContent = network() === 'local' ? buttonSnippet(jar, options).replace('?', '?network=local&amp;') : buttonSnippet(jar, options);
    $('made-md').textContent = network() === 'local' ? markdownSnippet(jar, options).replace('?', '?network=local&') : markdownSnippet(jar, options);
    $('made-link').textContent = link;
    drawQr(link);
    $('made').hidden = false;
    const warn = info.fakeKoin ? ' Careful: this token calls itself KOIN but is not the real KOIN.' : '';
    say('make-status', `Your tip button is ready. Copy the line below. Nothing was signed or sent.${warn}`, warn ? 'warn' : 'ok');
  } catch (error) {
    say('make-status', plainError(error), 'bad');
  } finally {
    state.busy = false;
    $('make-jar').disabled = false;
  }
});

// The QR code is drawn on a canvas from the library's module grid (no HTML from the library).
function drawQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const canvas = $('qr');
  const n = qr.getModuleCount();
  const cell = Math.floor(canvas.width / (n + 8));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  const offset = Math.floor((canvas.width - cell * n) / 2);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
  $('qr-download').href = canvas.toDataURL('image/png');
}

// The button filling in beside the form. A picture only: the real one is checked when "Make my tip button" is pressed.
live($('jar-form'), $('look'), () => {
  const typed = anyTyped('to', 'title', 'amounts');
  const symbol = $('token-pick').value === 'KOIN' ? 'KOIN' : 'your token';
  const to = $('to').value.trim();
  const name = /^@[a-z0-9.-]{1,32}$/i.test(to) ? to.slice(1) : '';
  $('look-button').textContent = `🫙 ${buttonText({ title: $('title').value.trim() || (typed ? '' : 'Buy Sam a coffee'), name }, symbol)}`;
  let amounts;
  try {
    amounts = readAmounts($('amounts').value);
  } catch {
    amounts = []; // half typed
  }
  $('look-amounts').replaceChildren(...amounts.map((a) => el('span', { text: `${a} ${symbol}` })));
  return typed;
});

// ---- tip ----

// A button press is the newest choice, so it also clears a typed amount (which would win over it).
function pick(amount) {
  state.amount = amount;
  $('custom').value = '';
  for (const b of $('amount-buttons').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.amount === amount));
  tipLabel();
}

// The button says exactly what it opens: "Tip 5 KOIN".
function tipLabel() {
  let amount = state.amount;
  try {
    if ($('custom').value.trim()) amount = typedAmount($('custom').value);
  } catch {
    amount = null;
  }
  $('tip-now').textContent = amount && state.token ? `Tip ${amount} ${state.token.symbol}` : 'Tip';
}

async function openJar(jar) {
  state.jar = jar;
  $('make').hidden = true;
  $('tip').hidden = false;
  say('tip-status', 'Reading the chain…');
  try {
    const url = rpc();
    const chainId = await checkNode(url);
    state.token = await readRequestToken(url, { token: jar.token, amount: jar.amounts[0] });
    const t = state.token;
    for (const a of jar.amounts) parseAmount(a, t.decimals); // every button must be payable
    // The link's @name is only a label: on mainnet it is looked up again, and a mismatch is shown in red.
    const payee = await checkPayee(url, jar, { chainId }).catch(() => ({ nameMoved: false }));
    const notKoin = jar.token !== KOIN && network() === 'mainnet';
    $('jar-head').replaceChildren(...keepNodes(
      el('p', { class: 'big' }, el('strong', { text: `🫙 ${buttonText(jar, t.symbol)}` })),
      el('p', { class: 'hint', text: `Tips go to ${jar.name ? `@${jar.name}, ` : ''}${jar.to}` }),
      payee.nameMoved ? el('p', { class: 'finding level-danger', text: `@${jar.name} belongs to ${payee.nameNow ?? 'nobody'}, not to the address in this link. Tips go to the address in the link (${jar.to}). Do not tip unless you trust it.` }) : null,
      notKoin ? el('p', { class: 'finding level-warning', text: t.fakeKoin ? `This token calls itself ${t.symbol}, but it is NOT the real KOIN.` : `Not KOIN: ${t.name} (${t.symbol}), ${jar.token}. Check it on the token report card first.` }) : null,
    ));
    $('amount-buttons').replaceChildren(...jar.amounts.map((a) => {
      const b = el('button', { type: 'button', class: 'secondary', 'data-amount': a, 'aria-pressed': 'false', text: `${a} ${t.symbol}` });
      b.addEventListener('click', () => pick(a));
      return b;
    }));
    pick(jar.amounts[Math.min(1, jar.amounts.length - 1)]);
    say('tip-status', '');
  } catch (error) {
    say('tip-status', plainError(error, 'Could not read this tip jar: '), 'bad');
    $('tip-now').disabled = true;
  }
}

// Typed: no button is picked. Cleared again: back to the last button, because that is what Tip would send.
$('custom').addEventListener('input', () => {
  const typed = $('custom').value.trim() !== '';
  for (const b of $('amount-buttons').querySelectorAll('button')) b.setAttribute('aria-pressed', String(!typed && b.dataset.amount === state.amount));
  tipLabel();
});

$('tip-now').addEventListener('click', async () => {
  if (!state.jar || !state.token) return;
  try {
    const amount = $('custom').value.trim() ? typedAmount($('custom').value) : state.amount;
    const req = await tipRequest(state.jar, amount);
    parseAmount(req.amount, state.token.decimals); // too many decimal places: a plain message
    say('tip-status', 'Opening the preview…', 'ok');
    location.assign(onNetwork(tipPayLink(req, new URL('../pay-links/', location.href).href)));
  } catch (error) {
    say('tip-status', plainError(error), 'bad');
  }
});

// ---- start ----

if (params.get('network') === 'local') {
  $('network').value = 'local';
  $('network').closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
function showWhere() {
  const main = network() === 'mainnet';
  $('where').className = `where ${main ? 'good' : 'unsure'}`;
  $('where').textContent = main ? 'Tips on Koinos mainnet, paid in the visitor\'s own Kondor wallet.' : 'Practice on the local test chain on this computer. Nothing here is real money.';
}
$('network').addEventListener('change', showWhere);
showWhere();
fillContacts();
readJarLink(params)
  .then((jar) => (jar ? openJar(jar) : null))
  .catch((error) => {
    $('make').hidden = true;
    $('tip').hidden = false;
    $('tip-now').disabled = true;
    say('tip-status', `${error.message} Nothing can be tipped from this link.`, 'bad');
  });
