// Escrow page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed,
// and sends it. This file never sees a private key. Everything from the chain, a file or the person is
// shown with textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, DEPLOYMENTS, ESCROW_ABI, NETWORKS, TEMPLATE_SHA256, createSummary, deployEscrow, describeDeal, describeError, formatAmount,
  listAccountDeals, listDeals, readCreateForm, readDeal, readEscrow, readTokenMeta, sendEscrowAction, sha256Hex,
} from '../lib/tools/escrow/src/escrow.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, createReviewed: null, armed: null };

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
  for (const id of ['connect', 'create', 'read-deal', 'my-deals', 'recent-deals', 'deploy', 'check-escrow', 'network']) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#deals button')) b.disabled = busy;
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

function escrowAddress() {
  const a = $('escrow').value.trim();
  if (!ADDRESS.test(a)) throw new Error('Paste the escrow address first (section 1).');
  return a;
}

function fillDefaultEscrow() {
  if ($('network').value === 'mainnet') {
    $('escrow').value = DEPLOYMENTS.mainnet ?? '';
    $('escrow-note').textContent = DEPLOYMENTS.mainnet
      ? 'The shared Koinos Tools escrow on mainnet.'
      : 'The escrow is not on mainnet yet. Try it on the local test chain for now.';
  } else {
    $('escrow-note').textContent = 'Paste the escrow address on this test chain, or put one there (see "Put the escrow on a network" below).';
  }
}

async function checkEscrow() {
  try {
    const net = pickNetwork();
    const e = await readEscrow({ nodeUrl: net.rpc, provider: provider(net), address: escrowAddress() });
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

async function tokenMeta(address) {
  const net = pickNetwork();
  const key = `${net.rpc}|${address}`;
  if (!state.metas[key]) state.metas[key] = await readTokenMeta(net.rpc, provider(net), address);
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
      trust = state.verified[address] ? ' On the verified token list.' : ' NOT on the verified token list: check this address with the person you trade with. A fake token can copy a real one\'s name.';
    }
    box.textContent = `${m.name.replace(/[^\x20-\x7e]/g, '?')} (${m.symbol.replace(/[^\x20-\x7e]/g, '?')}), ${m.decimals} decimals.${trust}`;
  } catch {
    box.textContent = 'This address could not be read as a token on this network.';
  }
}

// ---------- Kondor ----------

function kondorSigner(address, escrow) {
  const inner = window.kondor.getSigner(address);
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
  if (!window.kondor) {
    say('setup-status', 'Kondor was not found. Install the Kondor extension (link above), reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('setup-status', 'Waiting for Kondor…');
  try {
    const accounts = await withTimeout(window.kondor.getAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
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
  if (!w || !window.kondor || !state.accounts.some((a) => a.address === w)) throw new Error('Press Connect Kondor and pick your wallet first (section 1).');
  return w;
}

const STEPS = {
  check: 'Checking the network, the escrow and the tokens…',
  estimate: 'Kondor opens for a free test run: the node only tries it, nothing is sent. Accept it to measure the Mana…',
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
    for (const t of [form.giveToken, form.getToken]) if (ADDRESS.test(t)) metas[t] = await tokenMeta(t).catch(() => undefined);
    const { args, problems } = readCreateForm({ ...form, maker }, metas, Date.now());
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, escrow, maker, form });
    if (state.createReviewed !== key) {
      state.createReviewed = key;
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
      action: 'create', form, onStep: (s) => { step = s; say('create-status', STEPS[s] ?? s); },
    });
    unreviewCreate();
    if (r.deal) {
      say('create-status', `Done: deal ${r.deal.id} is open (block ${r.blockNumber}). Send this link to the other person:`, 'ok');
      $('share-link').textContent = shareLink(net, escrow, r.deal.id);
      $('share-box').hidden = false;
      $('deal-id').value = String(r.deal.id);
      await showDeals([r.deal]);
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

async function dealCard(deal, now, viewer) {
  const metas = {};
  for (const t of [deal.giveToken, deal.getToken]) metas[t] = await tokenMeta(t).catch(() => undefined);
  const w = describeDeal(deal, metas, now, viewer);
  const open = deal.state === 'open' && now < deal.deadline;
  const card = el('div', { class: `answer ${deal.state === 'open' ? (open ? 'good' : 'unsure') : ''}` },
    el('p', {}, el('strong', { text: w.status })),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l }))));
  const net = pickNetwork();
  if (net.key === 'mainnet') {
    for (const t of [deal.giveToken, deal.getToken]) {
      if (!state.verified[t]) card.append(el('p', { class: 'hint', text: `Warning: ${t} is not on the verified token list. Make sure it is the token you expect.` }));
    }
  }
  if (w.why) card.append(el('p', { class: 'hint', text: w.why }));
  const row = el('div', { class: 'row' });
  if (w.canTake) {
    const pay = metas[deal.getToken] ? `${formatAmount(deal.getAmount, metas[deal.getToken].decimals)} ${metas[deal.getToken].symbol}` : `${deal.getAmount} base units`;
    const getBack = metas[deal.giveToken] ? `${formatAmount(deal.giveAmount, metas[deal.giveToken].decimals)} ${metas[deal.giveToken].symbol}` : `${deal.giveAmount} base units`;
    row.append(actionButton('Take', 'take', deal, `You pay ${pay} to the maker and get ${getBack}, in one step.`));
  }
  if (w.canCancel) row.append(actionButton('Cancel', 'cancel', deal, `The maker's tokens go back to the maker${now >= deal.deadline ? ' (the deadline has passed, so anyone can do this)' : ''}.`));
  if (row.childNodes.length) card.append(row);
  return card;
}

function actionButton(label, action, deal, words) {
  const b = el('button', { type: 'button', class: action === 'cancel' ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const key = `${action}:${deal.id}`;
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
      const net = pickNetwork();
      const escrow = escrowAddress();
      const me = wallet();
      const r = await sendEscrowAction({
        provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(me, escrow), escrow, network: net.network,
        action, id: deal.id, onStep: (s) => { step = s; say('deal-status', STEPS[s] ?? s); },
      });
      say('deal-status', action === 'take' ? `Done: you took deal ${deal.id} (block ${r.blockNumber}). Both sides have their tokens.` : `Done: deal ${deal.id} is cancelled and the tokens went back to the maker (block ${r.blockNumber}).`, 'ok');
      if (r.deal) await showDeals([r.deal]);
    } catch (e) {
      say('deal-status', describeError(e, step), 'bad');
      b.textContent = label;
    } finally {
      setBusy(false);
    }
  });
  return b;
}

async function showDeals(deals) {
  const net = pickNetwork();
  const head = await provider(net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  const viewer = $('wallet').value;
  const cards = [];
  for (const d of deals) cards.push(await dealCard(d, now, viewer));
  $('deals').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No deals found.' })]));
}

async function run(fn) {
  if (state.busy) return;
  setBusy(true);
  say('deal-status', 'Reading the chain…');
  try {
    await fn();
    say('deal-status', '');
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
  const deal = await readDeal({ provider: provider(net), address: escrowAddress(), id: BigInt(text) });
  await showDeals([deal]);
}));

$('my-deals').addEventListener('click', () => run(async () => {
  const net = pickNetwork();
  const me = wallet();
  await showDeals(await listAccountDeals({ provider: provider(net), address: escrowAddress(), account: me, limit: 20 }));
}));

$('recent-deals').addEventListener('click', () => run(async () => {
  const net = pickNetwork();
  await showDeals(await listDeals({ provider: provider(net), address: escrowAddress(), limit: 20 }));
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
    if (account === $('wallet').value) throw new Error('Pick a NEW account, not your own wallet.');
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
});
$('check-escrow').addEventListener('click', checkEscrow);
for (const id of ['give-token', 'give-amount', 'get-token', 'get-amount', 'taker', 'days', 'note', 'wallet', 'escrow', 'custom-url']) $(id).addEventListener('input', unreviewCreate);
$('give-token').addEventListener('change', () => showToken('give-token', 'give-token-note'));
$('get-token').addEventListener('change', () => showToken('get-token', 'get-token-note'));
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?escrow=1...; ?deal=12 opens a deal.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
fillDefaultEscrow();
if (ADDRESS.test(params.get('escrow') ?? '')) $('escrow').value = params.get('escrow');
loadTokenList();
if (/^\d{1,19}$/.test(params.get('deal') ?? '') && $('escrow').value) {
  $('deal-id').value = params.get('deal');
  $('read-deal').click();
}
