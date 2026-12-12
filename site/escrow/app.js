// Escrow page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed,
// and sends it. This file never sees a private key. Everything from the chain, a file or the person is
// shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, DEPLOYMENTS, ESCROW_ABI, NETWORKS, TEMPLATE_SHA256, createSummary, deployEscrow, describeDeal, describeError, formatAmount,
  UNVERIFIED_RISK, isRetiredEscrow, listOpenDeals, secondNodeFor, unitPrice, listDeals, listMyDeals, readCreateForm, readDeal, readEscrow, readTokenMeta, sendEscrowAction, sha256Hex,
  unverifiedTokens,
} from '../lib/tools/escrow/src/escrow.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, escrows: {}, createReviewed: null, reviewedArgs: null, armed: null };
const plain = (text, max = 40) => String(text ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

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

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['connect', 'create', 'read-deal', 'my-deals', 'recent-deals', 'deploy', 'check-escrow', 'network', 'escrow', 'custom-url', 'wallet']) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#deals button')) b.disabled = busy;
  if ($('use-local')) $('use-local').disabled = busy;
  if ($('open-deals')) $('open-deals').disabled = busy;
  if (retiredNow()) $('create').disabled = true; // no new deals on the old escrow, ever (AB-113)
}

// The escrow picked now takes no new deals (the live version 1 on mainnet, audit AB-113).
function retiredNow() {
  return $('network').value === 'mainnet' && isRetiredEscrow(DEPLOYMENTS.mainnet);
}

// Shows or hides the "no new deals" notice on the Make a deal tab, and locks its Send button.
function showRetired() {
  const retired = retiredNow();
  $('retired-note').hidden = !retired;
  $('create').disabled = retired || state.busy;
}

// ---------- network and escrow ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet, key: 'mainnet' };
  if (choice === 'local') return { ...NETWORKS.local, key: 'local' };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test', key: 'custom' };
}

const provider = (net) => new TimeoutProvider([net.rpc]);
// the second, independent node for this network (another site than net.rpc), or none on a test network
function secondNode(net) {
  const url = secondNodeFor(net.rpc, net.network);
  return url ? { secondProvider: new TimeoutProvider([url]), secondNodeUrl: url } : {};
}
// what a card or a review showed for each token: its decimals and symbol (the take is refused if a node now says else)
const shownTokens = (metas = {}) => Object.fromEntries(Object.entries(metas).filter(([, m]) => m).map(([t, m]) => [t, { decimals: m.decimals, symbol: m.symbol }]));

function escrowAddress() {
  // mainnet: only the pinned escrow (DEPLOYMENTS), never a pasted or linked one (a look-alike copy can hide planted deals)
  if ($('network').value === 'mainnet') {
    if (!DEPLOYMENTS.mainnet) throw new Error('The escrow is not live on Koinos mainnet yet. Try it on a test chain for now.');
    return DEPLOYMENTS.mainnet;
  }
  const a = $('escrow').value.trim();
  if (!ADDRESS.test(a)) throw new Error('Paste the escrow address first (under Advanced, at the top).');
  return a;
}

function fillDefaultEscrow() {
  if ($('network').value === 'mainnet') {
    $('escrow').value = DEPLOYMENTS.mainnet ?? '';
    $('escrow').readOnly = true;
    $('escrow-note').textContent = DEPLOYMENTS.mainnet
      ? 'The shared escrow on mainnet (the one A Few Pools uses). On mainnet this page uses no other address.'
      : 'For real deals on mainnet, use the escrow on A Few Pools: https://afewpools.com/escrow.html. Here you can paste an escrow address, or try it free on the local test chain.';
  } else {
    $('escrow').readOnly = false;
    $('escrow-note').textContent = 'Paste the escrow address on this test chain, or put one there (see "Put the escrow on a network" below).';
  }
  showWhere();
}

// One plain line at the top of the app: where the deals live, and what to do when the escrow is not there yet.
function showWhere() {
  const box = $('where');
  const choice = $('network').value;
  if (choice === 'mainnet' && !DEPLOYMENTS.mainnet && !$('escrow').value.trim()) {
    const use = el('button', { type: 'button', id: 'use-local', class: 'secondary', text: 'Try it on my local test chain' });
    use.disabled = state.busy;
    use.addEventListener('click', () => {
      $('network').value = 'local';
      $('network').closest('details').open = true;
      $('network').dispatchEvent(new Event('change'));
    });
    box.replaceChildren(el('strong', { text: 'Koinos mainnet: ' }), 'the escrow is not live on mainnet yet. Until it is, try every step for free on a test chain on your own computer (',
      el('a', { href: '../local-chain/', text: 'set one up' }), ', then paste the escrow address under Advanced). ', use);
    box.className = 'where unsure';
    return;
  }
  showRetired();
  if (retiredNow()) {
    const list = el('button', { type: 'button', id: 'open-deals', class: 'secondary', text: 'List every open deal' });
    list.disabled = state.busy;
    list.addEventListener('click', listEveryOpenDeal);
    box.replaceChildren(el('strong', { text: 'Koinos mainnet: no new deals. ' }),
      'A flaw found on 9 Dec 2026 could let anyone freeze every deposit in this escrow, and its code can never be fixed. '
      + 'Made a deal here? Cancel it now to get your tokens back (My deals, then Cancel). Open deals can still be taken. ', list);
    box.className = 'where unsure';
    return;
  }
  const label = choice === 'mainnet' ? 'Koinos mainnet' : choice === 'local' ? 'Local test chain (fake coins)' : 'Another test node (fake coins)';
  box.replaceChildren(el('strong', { text: `${label}: ` }), $('escrow').value.trim() ? `escrow ${$('escrow').value.trim()}` : 'paste the escrow address under Advanced.');
  box.className = `where ${choice === 'mainnet' ? 'good' : ''}`;
  if (choice !== 'mainnet') $('network').closest('details').open = true;
}

// Reads the escrow at the address once per node, and refuses to show deals from anything else.
async function verifiedEscrow(net, address) {
  const key = `${net.rpc}|${address}`;
  if (!state.escrows[key]) {
    const e = await readEscrow({ nodeUrl: net.rpc, provider: provider(net), address, network: net.network });
    if (!e.ok) throw new Error(`${e.reason} Its deals are not shown.`);
    state.escrows[key] = e;
  }
  return state.escrows[key];
}

// Everything shown or armed belongs to one network, escrow and wallet: when one changes, forget it.
function resetDeals() {
  state.armed = null;
  $('deals').replaceChildren();
  say('deal-status', '');
}

const verifiedList = () => Object.keys(state.verified);

async function checkEscrow() {
  try {
    const net = pickNetwork();
    const e = await readEscrow({ nodeUrl: net.rpc, provider: provider(net), address: escrowAddress(), network: net.network });
    if (!e.ok) throw new Error(e.reason);
    say('setup-status', `This is a Koinos Tools escrow (${e.template}) nobody can change. Deals so far: ${e.info.dealCount}.`, 'ok');
    return true;
  } catch (e) {
    say('setup-status', describeError(e, 'check'), 'bad');
    return false;
  }
}

// ---------- tokens ----------

async function loadTokenList() {
  try {
    const res = await fetch('../token-list/mainnet.json');
    if (!res.ok) return;
    const list = await res.json();
    const options = [];
    for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
      if (!ADDRESS.test(String(t?.address)) || (t.tier && t.tier !== 'verified')) continue;
      state.verified[t.address] = String(t.symbol ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 12);
      options.push(el('option', { value: t.address, label: `${state.verified[t.address]} (verified)` }));
    }
    $('known-tokens').replaceChildren(...options);
  } catch {
    // The list only helps people pick: without it they paste addresses.
  }
}

async function tokenMeta(address, net = pickNetwork()) {
  const key = `${net.rpc}|${address}`;
  if (!state.metas[key]) {
    const m = await readTokenMeta(net.rpc, provider(net), address);
    state.metas[key] = { ...m, symbol: plain(m.symbol, 12), name: plain(m.name) };
  }
  return state.metas[key];
}

async function showToken(inputId, noteId) {
  const box = $(noteId);
  const address = $(inputId).value.trim();
  box.textContent = '';
  if (!address) return;
  if (!ADDRESS.test(address)) {
    box.textContent = 'That is not a Koinos address. Paste the token\'s contract address (it starts with 1).';
    return;
  }
  try {
    const m = await tokenMeta(address);
    const net = pickNetwork();
    let trust = '';
    if (net.key === 'mainnet') {
      trust = state.verified[address] ? ' On the verified token list.' : ` NOT on the verified token list. ${UNVERIFIED_RISK}`;
    }
    box.textContent = `${plain(m.name)} (${plain(m.symbol, 12)}), ${m.decimals} decimals.${trust}`;
  } catch {
    box.textContent = 'This address could not be read as a token on this network.';
  }
}

// ---------- Kondor ----------

function kondorSigner(address, escrow) {
  const inner = walletSigner(address);
  const abis = escrow ? { [escrow]: JSON.parse(JSON.stringify(ESCROW_ABI)) } : {};
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        const signed = await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis);
        return JSON.parse(JSON.stringify(signed));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

function fillAccounts() {
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['deploy-account', 'Pick the NEW account']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
    else if (id === 'wallet' && state.accounts.length === 1) select.value = state.accounts[0].address;
  }
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('setup-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('setup-status', 'Waiting for Kondor…');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('setup-status', 'Connected. Pick your wallet.', 'ok');
  } catch (e) {
    say('setup-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

function wallet() {
  const w = $('wallet').value;
  if (!w || !walletReady() || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (at the top).');
  return w;
}

const STEPS = {
  check: 'Checking the network, the escrow and the tokens…',
  estimate: 'Kondor opens for a free test run: the node tries a signed test copy and does not put it in a block. Accept it to measure the Mana…',
  sign: 'Kondor opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading the deal back from the chain…',
};

// ---------- make a deal ----------

function createForm() {
  return {
    giveToken: $('give-token').value.trim(),
    giveAmount: $('give-amount').value,
    getToken: $('get-token').value.trim(),
    getAmount: $('get-amount').value,
    taker: $('taker').value.trim(),
    days: $('days').value,
    note: $('note').value,
  };
}

function unreviewCreate() {
  state.createReviewed = null;
  state.reviewedArgs = null;
  $('create-review').replaceChildren();
  $('create-review').className = '';
  $('create').textContent = 'Review';
}

function shareLink(net, escrow, id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  u.searchParams.set('escrow', escrow);
  u.searchParams.set('deal', String(id));
  return u.toString();
}

$('create').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const escrow = escrowAddress();
    const maker = wallet();
    const form = createForm();
    const metas = {};
    for (const t of [form.giveToken, form.getToken]) if (ADDRESS.test(t)) metas[t] = await tokenMeta(t, net).catch(() => undefined);
    const head = await provider(net).getHeadInfo();
    const { args, problems } = readCreateForm({ ...form, maker }, metas, Number(head?.head_block_time ?? Date.now()));
    const risky = unverifiedTokens([form.giveToken, form.getToken], net.network, verifiedList());
    if (risky.length && !$('unverified-ok').checked) problems.push(`${UNVERIFIED_RISK} Tick the box under the note if you are sure.`);
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, escrow, maker, form });
    if (state.createReviewed !== key) {
      state.createReviewed = key;
      state.reviewedArgs = args;
      const box = $('create-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: 'You are about to make this deal:' })),
        el('ul', {}, ...createSummary(args, metas).map((line) => el('li', { text: line }))));
      $('create').textContent = 'Send';
      say('create-status', 'Read the summary, then press Send. Kondor opens twice.', 'ok');
      return;
    }
    const r = await sendEscrowAction({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(maker, escrow), escrow, network: net.network,
      action: 'create', form, expect: state.reviewedArgs, verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      ...secondNode(net), shown: shownTokens(metas),
      onStep: (s) => { step = s; say('create-status', STEPS[s] ?? s); },
    });
    unreviewCreate();
    if (r.deal) {
      say('create-status', `Done: deal ${r.deal.id} is open (block ${r.blockNumber}). Send this link to the other person:`, 'ok');
      $('share-link').textContent = shareLink(net, escrow, r.deal.id);
      $('share-box').hidden = false;
      $('deal-id').value = String(r.deal.id);
      await showDeals([r.deal], net, escrow);
    } else {
      say('create-status', `Sent (block ${r.blockNumber}). Press My deals to see it.`, 'ok');
    }
  } catch (e) {
    say('create-status', describeError(e, step), 'bad');
    unreviewCreate();
  } finally {
    setBusy(false);
  }
});

// ---------- find, take, cancel ----------

// The deal at a glance, like an order: "Gives 12.5 TKN → Wants 3 KOIN", and the price per token.
function dealHead(deal, metas) {
  const side = (amount, token) => {
    const m = metas[token];
    return m ? `${formatAmount(amount, m.decimals)} ${m.symbol}` : `${amount} base units`;
  };
  const head = el('p', { class: 'trade' },
    el('span', { class: 'deal-no', text: `#${deal.id}` }), ' ',
    el('span', { class: 'give', text: `Gives ${side(deal.giveAmount, deal.giveToken)}` }), ' → ',
    el('span', { class: 'get', text: `Wants ${side(deal.getAmount, deal.getToken)}` }));
  const g = metas[deal.giveToken];
  const w = metas[deal.getToken];
  const price = g && w ? unitPrice(deal.giveAmount, g.decimals, deal.getAmount, w.decimals) : null;
  return price ? el('div', {}, head, el('p', { class: 'hint', text: `Price: 1 ${g.symbol} = ${price} ${w.symbol}` })) : head;
}

// Filter shown deals by a word (symbol, address, #number) and by "only open".
function applyFilter() {
  // a filter change never leaves a Take or Cancel half-pressed
  state.armed = null;
  for (const b of $('deals').querySelectorAll('button[data-label]')) b.textContent = b.dataset.label;
  const words = $('deal-filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  const onlyOpen = $('only-open').checked;
  let shown = 0;
  const cards = [...$('deals').querySelectorAll('.deal')];
  for (const card of cards) {
    card.hidden = (onlyOpen && card.dataset.open !== 'true') || !words.every((w) => card.dataset.search.includes(w));
    if (!card.hidden) shown += 1;
  }
  const none = $('deals').querySelector('.none-shown');
  if (none) none.hidden = !(cards.length && shown === 0);
}

async function dealCard(deal, now, viewer, ctx) {
  const metas = {};
  for (const t of [deal.giveToken, deal.getToken]) metas[t] = await tokenMeta(t, ctx.net).catch(() => undefined);
  const w = describeDeal(deal, metas, now, viewer);
  const risky = unverifiedTokens([deal.giveToken, deal.getToken], ctx.net.network, verifiedList());
  const isMaker = viewer && viewer === deal.maker;
  const open = deal.state === 'open' && now < deal.deadline;
  const card = el('div', { class: `answer deal ${deal.state === 'open' ? (open ? 'good' : 'unsure') : ''}` },
    dealHead(deal, metas),
    el('p', {}, el('strong', { text: w.status })),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l }))));
  if (viewer) card.append(el('p', { class: 'hint', text: isMaker ? 'You made this deal.' : deal.taker === viewer ? 'This deal names your wallet as the taker.' : deal.takenBy === viewer ? 'You took this deal.' : 'Someone else\'s deal.' }));
  for (const t of risky) card.append(el('p', { class: 'hint', text: `Warning: ${t} is not on the verified token list. ${UNVERIFIED_RISK}` }));
  if (w.why) card.append(el('p', { class: 'hint', text: w.why }));
  const row = el('div', { class: 'row' });
  if (w.canTake) {
    const pay = metas[deal.getToken] ? `${formatAmount(deal.getAmount, metas[deal.getToken].decimals)} ${metas[deal.getToken].symbol}` : `${deal.getAmount} base units`;
    const getBack = metas[deal.giveToken] ? `${formatAmount(deal.giveAmount, metas[deal.giveToken].decimals)} ${metas[deal.giveToken].symbol}` : `${deal.giveAmount} base units`;
    row.append(actionButton('Take', 'take', deal, `You pay ${pay} to the maker and get ${getBack}, in one step.`, { ...ctx, metas }, risky.length ? card : null));
  }
  // a third party gains nothing from cancelling, so with an unverified token only the maker sees Cancel
  if (w.canCancel && (isMaker || !risky.length)) {
    row.append(actionButton('Cancel', 'cancel', deal, `The maker's tokens go back to the maker${now >= deal.deadline ? ' (the deadline has passed, so anyone can do this)' : ''}.`, ctx, risky.length ? card : null));
  }
  card.dataset.open = String(open);
  card.dataset.search = [deal.giveToken, deal.getToken, metas[deal.giveToken]?.symbol, metas[deal.getToken]?.symbol, deal.maker, `#${deal.id}`].filter(Boolean).join(' ').toLowerCase();
  if (row.childNodes.length) {
    if (risky.length) card.append(el('label', {}, el('input', { type: 'checkbox', class: 'risk-ok' }), ' I understand the risk of a token that is not verified'));
    card.append(row);
  }
  return card;
}

function actionButton(label, action, deal, words, ctx, riskCard) {
  const b = el('button', { type: 'button', class: action === 'cancel' ? 'secondary' : '', text: label, 'data-label': label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const key = `${ctx.net.rpc}|${ctx.escrow}|${ctx.viewer}|${action}:${deal.id}`;
    const riskOk = Boolean(riskCard?.querySelector('.risk-ok')?.checked);
    if (riskCard && !riskOk) {
      say('deal-status', `Tick "I understand the risk" first. ${UNVERIFIED_RISK}`, 'bad');
      return;
    }
    if (state.armed !== key) {
      state.armed = key;
      b.textContent = `${label}: press again to send`;
      say('deal-status', `${words} Press "${label}" again to open Kondor.`, 'ok');
      return;
    }
    state.armed = null;
    let step = 'start';
    setBusy(true);
    try {
      // the network, escrow and wallet the card was shown for, not whatever the fields say now
      const { net, escrow } = ctx;
      const me = wallet();
      if (me !== ctx.viewer) throw new Error('The wallet changed since this deal was shown. Read it again.');
      // a take on mainnet is checked on a second, independent node too: the deal, and the decimals and symbols this
      // card showed (AB-114)
      const r = await sendEscrowAction({
        provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, escrow), escrow, network: net.network,
        action, id: deal.id, expect: deal, verified: verifiedList(), allowUnverified: riskOk,
        ...secondNode(net), shown: shownTokens(ctx.metas),
        onStep: (s) => { step = s; say('deal-status', STEPS[s] ?? s); },
      });
      say('deal-status', action === 'take' ? `Done: you took deal ${deal.id} (block ${r.blockNumber}). Both sides have their tokens.` : `Done: deal ${deal.id} is cancelled and the tokens went back to the maker (block ${r.blockNumber}).`, 'ok');
      $('only-open').checked = false; // keep the deal just taken or cancelled in sight
      $('deal-filter').value = '';
      if (r.deal) await showDeals([r.deal], net, escrow);
    } catch (e) {
      say('deal-status', describeError(e, step), 'bad');
      b.textContent = label;
    } finally {
      setBusy(false);
    }
  });
  return b;
}

async function showDeals(deals, net = pickNetwork(), escrow = escrowAddress()) {
  state.armed = null;
  const stillPicked = () => { try { return pickNetwork().rpc === net.rpc && escrowAddress() === escrow; } catch { return false; } };
  if (!stillPicked()) return; // the network or escrow changed while reading: never show deals under the wrong label
  const ctx = { net, escrow, viewer: $('wallet').value };
  const head = await provider(net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  const cards = [];
  for (const d of deals) cards.push(await dealCard(d, now, ctx.viewer, ctx));
  if (!stillPicked()) return;
  $('deals').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No deals found.' })]),
    el('p', { class: 'none-shown hint', text: 'No deals match the filter. Untick "Only open deals" or clear the filter.' }));
  applyFilter();
}

async function run(fn) {
  if (state.busy) return;
  setBusy(true);
  say('deal-status', 'Reading the chain…');
  try {
    const done = await fn(); // a reader may return a line to show: { text, kind }
    say('deal-status', done?.text ?? '', done?.kind ?? '');
  } catch (e) {
    say('deal-status', describeError(e, 'check'), 'bad');
  } finally {
    setBusy(false);
  }
}

$('read-deal').addEventListener('click', () => run(async () => {
  const text = $('deal-id').value.trim();
  if (!/^\d{1,19}$/.test(text) || text === '0') throw new Error('Type a deal number, like 12.');
  const net = pickNetwork();
  const escrow = escrowAddress();
  await verifiedEscrow(net, escrow);
  const deal = await readDeal({ provider: provider(net), address: escrow, id: BigInt(text) });
  $('only-open').checked = false; // a deal asked for by number is shown whatever its state
  $('deal-filter').value = '';
  await showDeals([deal], net, escrow);
}));

$('my-deals').addEventListener('click', () => run(async () => {
  const net = pickNetwork();
  const escrow = escrowAddress();
  const me = wallet();
  await verifiedEscrow(net, escrow);
  // your own deals (made or taken) first, read further back; open deals that only name your wallet come after:
  // anyone can name your wallet in a deal (AB-111)
  const { own, named } = await listMyDeals({ provider: provider(net), address: escrow, account: me });
  await showDeals([...own, ...named].slice(0, 30), net, escrow);
}));

// Every open deal in the old escrow (read only, no wallet): who still has tokens in it (AB-113).
function listEveryOpenDeal() {
  return run(async () => {
    const net = pickNetwork();
    const escrow = escrowAddress();
    await verifiedEscrow(net, escrow);
    const { deals, complete } = await listOpenDeals({ provider: provider(net), address: escrow });
    $('only-open').checked = true;
    $('deal-filter').value = '';
    await showDeals(deals, net, escrow);
    const more = complete ? '' : ' The list stopped early: there may be more.';
    const text = deals.length ? `${deals.length} open deal${deals.length === 1 ? '' : 's'} still hold tokens in this escrow.${more}` : `No open deals: nothing is waiting in this escrow.${more}`;
    return { text, kind: deals.length || !complete ? 'bad' : 'ok' };
  });
}

$('recent-deals').addEventListener('click', () => run(async () => {
  const net = pickNetwork();
  const escrow = escrowAddress();
  await verifiedEscrow(net, escrow);
  await showDeals(await listDeals({ provider: provider(net), address: escrow, limit: 20 }), net, escrow);
}));

// ---------- deploy ----------

async function loadCode() {
  const res = await fetch('../lib/escrow/escrow.wasm');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
  return bytes;
}

$('deploy').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const net = pickNetwork();
    const account = $('deploy-account').value;
    if (!account || !state.accounts.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
    if (!$('deploy-confirm').checked) throw new Error('Tick "I understand this account can never be used for anything else" first.');
    // When only one account is shared, the page picks it as "your wallet" by itself: that is the new account the
    // person shared on purpose, not their own wallet, so it is allowed (the setup-account checks below still run).
    if (account === $('wallet').value && state.accounts.length > 1) throw new Error('Pick a NEW account, not your own wallet.');
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deployEscrow({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(account), bytecode: state.bytecode, network: net.network,
      onStep: (s) => { step = s; say('deploy-status', { ...STEPS, check: 'Checking the network and the new account…', confirm: 'Checking the escrow on the chain…' }[s] ?? s); },
    });
    $('escrow').value = r.escrow;
    say('deploy-status', `Done: the escrow is at ${r.escrow} (block ${r.blockNumber}). Its address is filled in above.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  fillDefaultEscrow();
  unreviewCreate();
  resetDeals();
});
for (const id of ['escrow', 'custom-url', 'wallet']) $(id).addEventListener('input', resetDeals);
$('check-escrow').addEventListener('click', checkEscrow);
for (const id of ['give-token', 'give-amount', 'get-token', 'get-amount', 'taker', 'days', 'note', 'wallet', 'escrow', 'custom-url', 'unverified-ok']) $(id).addEventListener('input', unreviewCreate);
$('give-token').addEventListener('change', () => showToken('give-token', 'give-token-note'));
$('get-token').addEventListener('change', () => showToken('get-token', 'get-token-note'));
$('fingerprint').textContent = TEMPLATE_SHA256;

// Tabs: Browse deals | Make a deal.
function showTab(name) {
  for (const t of ['browse', 'make']) {
    $(`tab-${t}`).setAttribute('aria-selected', String(t === name));
    $(`panel-${t}`).hidden = t !== name;
  }
}
for (const t of ['browse', 'make']) $(`tab-${t}`).addEventListener('click', () => showTab(t));
$('deal-filter').addEventListener('input', applyFilter);
$('only-open').addEventListener('change', applyFilter);
$('escrow').addEventListener('input', showWhere);

// "1 TKN = 0.24 KOIN" under the swap box, from what is typed (for reading only; the review shows exact amounts).
function showPrice() {
  const box = $('price-line');
  // a decimal comma ("0,5") shows no price rather than a wrong one (AB-037); the review shows exact amounts
  const plain = (v) => (v.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(v.trim()) ? NaN : Number(v.replace(/,/g, '')));
  const give = plain($('give-amount').value);
  const get = plain($('get-amount').value);
  if (!(give > 0) || !(get > 0) || !Number.isFinite(give) || !Number.isFinite(get)) {
    box.textContent = '';
    return;
  }
  let net = null;
  try { net = pickNetwork(); } catch { /* no node yet */ }
  const sym = (id) => (net && state.metas[`${net.rpc}|${$(id).value.trim()}`]?.symbol) || (id === 'give-token' ? 'token you give' : 'token you get');
  box.textContent = `Your price: 1 ${sym('give-token')} = ${Number((get / give).toPrecision(6))} ${sym('get-token')}`;
}
for (const id of ['give-amount', 'get-amount', 'give-token', 'get-token']) {
  $(id).addEventListener('input', showPrice);
  $(id).addEventListener('change', () => setTimeout(showPrice, 800));
}

// ?network=local or ?rpc=http://127.0.0.1:port; ?escrow=1...; ?deal=12 opens a deal.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
fillDefaultEscrow();
if (ADDRESS.test(params.get('escrow') ?? '') && $('network').value !== 'mainnet') $('escrow').value = params.get('escrow'); // mainnet: only the pinned one
showWhere();
loadTokenList();
if (/^\d{1,19}$/.test(params.get('deal') ?? '') && $('escrow').value) {
  $('deal-id').value = params.get('deal');
  // A link to someone else's node is not opened by itself (it would tell that node you visited): press Read.
  let local = $('network').value !== 'custom';
  try {
    local ||= ['127.0.0.1', 'localhost'].includes(new URL($('custom-url').value).hostname);
  } catch {
    local = false;
  }
  if (local) $('read-deal').click();
  else say('deal-status', 'This link uses another node. Check its address under Advanced, then press Open deal.');
} else if ($('escrow').value && $('network').value !== 'custom') {
  $('recent-deals').click(); // open deals show as soon as the page opens
}
