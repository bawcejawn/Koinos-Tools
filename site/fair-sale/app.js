// Fair sale page. Builds each action here, has the person's own Kondor wallet sign it, checks what was signed, and
// sends it. This file never sees a private key. Everything from the chain, a file or the person is shown with
// textContent, never as HTML.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  ADDRESS, FAIR_SALE_ABI, NETWORKS, TEMPLATE_SHA256, UNVERIFIED_RISK, checkDecimals, curveSteps, deploySale, describeError, describeSale, formatAmount,
  parseAmount, priceLimit, quoteBuy, quoteSell, readBought, readSale, readSetupForm, readTokenMeta, sendSaleAction, setupSummary, sha256Hex,
  unverifiedTokens,
} from '../lib/tools/fair-sale/src/sale.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, metas: {}, verified: {}, sale: null, armed: null, deployReviewed: null };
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

const LOCKED_WHILE_BUSY = ['connect', 'open-sale', 'buy', 'sell', 'deploy', 'network', 'sale', 'custom-url', 'wallet', 'deploy-account', 'amount'];
function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED_WHILE_BUSY) $(id).disabled = busy;
  for (const b of document.querySelectorAll('#sale-box button')) b.disabled = busy;
}

// ---------- network and sale ----------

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
const verifiedList = () => Object.keys(state.verified);

async function tokenMeta(address, net) {
  const key = `${net.rpc}|${address}`;
  if (!state.metas[key]) {
    const m = await readTokenMeta(net.rpc, provider(net), address);
    state.metas[key] = { ...m, symbol: plain(m.symbol, 12), name: plain(m.name) };
  }
  return state.metas[key];
}

// Everything shown or armed belongs to one network, sale and wallet: when one changes, forget it.
function forgetSale() {
  state.sale = null;
  disarm();
  $('sale-box').replaceChildren();
  $('steps').replaceChildren();
  $('risk-row').hidden = true;
  $('unverified-ok').checked = false;
  $('share-box').hidden = true;
}

function disarm() {
  state.armed = null;
  $('buy').textContent = 'Buy';
  $('sell').textContent = 'Sell back';
}

function shareLink(net, sale) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (net.key === 'local') u.searchParams.set('network', 'local');
  if (net.key === 'custom') u.searchParams.set('rpc', net.rpc);
  u.searchParams.set('sale', sale);
  return u.toString();
}

// Opens the sale at the address: checks it is a Koinos Tools fair sale nobody can change, and shows it.
async function openSale() {
  const net = pickNetwork();
  const address = $('sale').value.trim();
  if (!ADDRESS.test(address)) throw new Error('Paste the sale address first (section 1).');
  const r = await readSale({ nodeUrl: net.rpc, provider: provider(net), address });
  if (!r.ok) throw new Error(`${r.reason} It is not shown.`);
  const viewer = state.accounts.some((x) => x.address === $('wallet').value) ? $('wallet').value : '';
  const bought = viewer ? await readBought({ provider: provider(net), address, account: viewer }).catch(() => 0n) : 0n;
  const metas = {
    sale: await tokenMeta(r.info.saleToken, net).catch(() => undefined),
    pay: await tokenMeta(r.info.payToken, net).catch(() => undefined),
  };
  const head = await provider(net).getHeadInfo().catch(() => null);
  const now = Number(head?.head_block_time ?? Date.now());
  if (metas.sale) checkDecimals(metas.sale, r.info);
  const risky = unverifiedTokens([r.info.saleToken, r.info.payToken], net.network, verifiedList());
  state.sale = { net, address, info: r.info, metas, now, bought, risky: risky.length > 0 };
  showSale(risky);
  return state.sale;
}

function showSale(risky = []) {
  const { net, address, info, metas, now } = state.sale;
  const viewer = state.accounts.some((a) => a.address === $('wallet').value) ? $('wallet').value : '';
  const w = describeSale(info, metas, now);
  const open = info.state === 'open' && now >= info.start && now < info.end;
  const card = el('div', { class: `answer ${open ? 'good' : ''}` },
    el('p', {}, el('strong', { text: w.status })),
    el('ul', {}, ...w.lines.map((l) => el('li', { text: l })),
      el('li', { text: `Token for sale: ${info.saleToken}. Paid in: ${info.payToken}.` })));
  for (const t of risky) card.append(el('p', { class: 'hint', text: `Warning: ${t} is not on the verified token list. ${UNVERIFIED_RISK}` }));
  if (viewer === info.creator) card.append(el('p', { class: 'hint', text: 'You are the creator of this sale.' }));
  if (viewer && metas.sale) card.append(el('p', { class: 'hint', text: state.sale.bought > 0n ? `This wallet bought ${formatAmount(state.sale.bought, metas.sale.decimals)} ${metas.sale.symbol} here and can sell that back until the end.` : 'This wallet has nothing to sell back here (only tokens bought from this sale can be sold back).' }));
  const row = el('div', { class: 'row' });
  if (info.state === 'waiting' && now < info.end && viewer === info.creator) {
    row.append(saleButton('Put the tokens in', 'fund', `You put ${metas.sale ? `${formatAmount(info.supply, metas.sale.decimals)} ${metas.sale.symbol}` : `${info.supply} base units`} into the sale now.`));
  }
  if (info.state !== 'finished' && now >= info.end && viewer) {
    row.append(saleButton('Finish', 'finish', 'The money raised and the unsold tokens go to the creator.'));
  }
  if (row.childNodes.length) card.append(row);
  $('sale-box').replaceChildren(card);
  $('risk-row').hidden = risky.length === 0;
  // the price steps, with the step on top marked
  if (metas.pay && metas.sale) {
    const step = info.supply / BigInt(info.steps);
    const top = info.sold < info.supply ? Number(info.sold / step) : -1;
    const rows = curveSteps(info).map((s) => el('tr', {},
      el('td', { text: `${s.step}${s.step - 1 === top ? ' (now)' : ''}` }),
      el('td', { text: `${formatAmount(s.from, metas.sale.decimals)} to ${formatAmount(s.to, metas.sale.decimals)}` }),
      el('td', { text: `${formatAmount(s.price, metas.pay.decimals)} ${metas.pay.symbol}` })));
    $('steps').replaceChildren(el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Step' }), el('th', { text: `${metas.sale.symbol} sold` }), el('th', { text: `Price per ${metas.sale.symbol}` }))),
      el('tbody', {}, ...rows)));
  }
  $('share-link').textContent = shareLink(net, address);
  $('share-box').hidden = false;
}

async function loadTokenList() {
  try {
    const res = await fetch('../token-list/mainnet.json');
    if (!res.ok) return;
    const list = await res.json();
    const options = [];
    for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
      if (!ADDRESS.test(String(t?.address)) || (t.tier && t.tier !== 'verified')) continue;
      state.verified[t.address] = plain(t.symbol, 12);
      options.push(el('option', { value: t.address, label: `${state.verified[t.address]} (verified)` }));
    }
    $('known-tokens').replaceChildren(...options);
  } catch {
    // The list only helps people pick: without it they paste addresses.
  }
}

// ---------- Kondor ----------

function kondorSigner(address, sale) {
  const inner = window.kondor.getSigner(address);
  const abis = sale ? { [sale]: JSON.parse(JSON.stringify(FAIR_SALE_ABI)) } : {};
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
    if (state.sale) {
      // Read the sale again, so what this wallet bought here is shown for the wallet now picked.
      const address = state.sale.address;
      forgetSale();
      $('sale').value = address;
      await openSale().catch((e) => say('setup-status', describeError(e, 'check'), 'bad'));
    }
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
  check: 'Checking the network, the sale and its tokens…',
  estimate: 'Kondor opens for a free test run: the node only tries it, nothing is sent. Accept it to measure the Mana…',
  sign: 'Kondor opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading the sale back from the chain…',
};

async function currentSale() {
  const net = pickNetwork();
  const address = $('sale').value.trim();
  if (state.sale && state.sale.net.rpc === net.rpc && state.sale.address === address) return state.sale;
  return openSale();
}

// One send, after the person pressed twice. ctx: the sale as it was shown (never whatever the fields say now).
async function send(ctx, action, extra, done) {
  let step = 'start';
  setBusy(true);
  try {
    const me = wallet();
    if (me !== ctx.viewer) throw new Error('The wallet changed since you pressed the first time. Press again.');
    const r = await sendSaleAction({
      provider: provider(ctx.net), nodeUrl: ctx.net.rpc, signer: kondorSigner(me, ctx.address), sale: ctx.address, network: ctx.net.network,
      action, ...extra, expect: { sale: ctx.address, saleToken: ctx.info.saleToken, payToken: ctx.info.payToken },
      verified: verifiedList(), allowUnverified: $('unverified-ok').checked,
      onStep: (s) => { step = s; say('trade-status', STEPS[s] ?? s); },
    });
    forgetSale();
    $('sale').value = ctx.address;
    say('trade-status', done(r), 'ok');
    // The trade went through: a problem reading the sale again is said after "Done", never instead of it.
    try {
      await openSale();
      say('trade-status', done(r), 'ok');
    } catch (e) {
      say('trade-status', `${done(r)} But reading the sale again failed: ${describeError(e, 'check')}`, 'bad');
    }
    return;
  } catch (e) {
    say('trade-status', describeError(e, step), 'bad');
  } finally {
    disarm();
    setBusy(false);
  }
}

function saleButton(label, action, words) {
  const b = el('button', { type: 'button', class: action === 'finish' ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy || !state.sale) return;
    const ctx = { ...state.sale, viewer: $('wallet').value };
    if (action !== 'finish' && ctx.risky && !$('unverified-ok').checked) {
      say('trade-status', `Tick "I understand the risk" under the sale first. ${UNVERIFIED_RISK}`, 'bad');
      return;
    }
    const key = JSON.stringify([ctx.net.rpc, ctx.address, ctx.viewer, action]);
    if (state.armed !== key) {
      state.armed = key;
      b.textContent = `${label}: press again to send`;
      say('trade-status', `${words} Press "${label}" again to open Kondor.`, 'ok');
      return;
    }
    await send(ctx, action, {}, (r) => (action === 'fund' ? `Done: the tokens are in (block ${r.blockNumber}). The sale opens at its start time.` : `Done: the sale is finished (block ${r.blockNumber}).`));
  });
  return b;
}

// Buy or sell back: the first press reads the price now and shows the limit; the second sends with that limit.
async function trade(action) {
  if (state.busy) return;
  const label = action === 'buy' ? 'Buy' : 'Sell back';
  setBusy(true);
  let ctx;
  let units;
  let limit;
  let key;
  try {
    const sale = await currentSale();
    ctx = { ...sale, viewer: wallet() };
    if (ctx.risky && !$('unverified-ok').checked) throw new Error(`Tick "I understand the risk" under the sale first. ${UNVERIFIED_RISK}`);
    if (!ctx.metas.sale || !ctx.metas.pay) throw new Error('The sale\'s tokens could not be read on this network.');
    units = parseAmount($('amount').value, ctx.metas.sale.decimals);
    key = JSON.stringify([ctx.net.rpc, ctx.address, ctx.viewer, action, String(units)]);
    if (state.armed?.key !== key) {
      const quote = action === 'buy'
        ? await quoteBuy({ provider: provider(ctx.net), address: ctx.address, amount: units })
        : await quoteSell({ provider: provider(ctx.net), address: ctx.address, amount: units });
      if (quote === 0n) throw new Error(`That amount is too small to have a price: ${action === 'buy' ? 'buy' : 'sell'} more.`);
      limit = priceLimit(quote, action);
      const pay = (v) => `${formatAmount(v, ctx.metas.pay.decimals)} ${ctx.metas.pay.symbol}`;
      const amountText = `${formatAmount(units, ctx.metas.sale.decimals)} ${ctx.metas.sale.symbol}`;
      disarm();
      state.armed = { key, limit };
      $(action).textContent = `${label}: press again to send`;
      say('trade-status', action === 'buy'
        ? `${amountText} costs ${pay(quote)} now. You pay at most ${pay(limit)} (1% room in case someone buys first). Press "${label}" again to open Kondor.`
        : `Selling ${amountText} back pays ${pay(quote)} now. You get at least ${pay(limit)} (1% room in case someone sells first). Press "${label}" again to open Kondor.`, 'ok');
      return;
    }
    limit = state.armed.limit;
  } catch (e) {
    disarm();
    say('trade-status', describeError(e, 'check'), 'bad');
    return;
  } finally {
    setBusy(false);
  }
  const amountText = `${formatAmount(units, ctx.metas.sale.decimals)} ${ctx.metas.sale.symbol}`;
  await send(ctx, action, { amount: $('amount').value, limit }, (r) => (action === 'buy' ? `Done: you bought ${amountText} (block ${r.blockNumber}).` : `Done: you sold ${amountText} back (block ${r.blockNumber}).`));
}

$('buy').addEventListener('click', () => trade('buy'));
$('sell').addEventListener('click', () => trade('sell'));

$('open-sale').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  say('setup-status', 'Reading the chain…');
  try {
    forgetSale();
    await openSale();
    say('setup-status', '');
  } catch (e) {
    say('setup-status', describeError(e, 'check'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- start a sale ----------

function setupForm() {
  return {
    name: $('new-name').value, creator: $('wallet').value, saleToken: $('new-token').value.trim(), payToken: $('new-pay').value.trim(),
    amount: $('new-amount').value, steps: $('new-steps').value, startPrice: $('new-start-price').value, endPrice: $('new-end-price').value,
    days: $('new-days').value, startDelayHours: $('new-delay').value,
  };
}

function unreviewDeploy() {
  state.deployReviewed = null;
  $('deploy-review').replaceChildren();
  $('deploy-review').className = '';
  $('deploy').textContent = 'Review';
}

async function loadCode() {
  const res = await fetch('../lib/fair-sale/fair-sale.wasm');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
  return bytes;
}

for (const [input, note] of [['new-token', 'new-token-note'], ['new-pay', 'new-pay-note']]) {
  $(input).addEventListener('change', async () => {
    const box = $(note);
    const address = $(input).value.trim();
    box.textContent = '';
    if (!address) return;
    if (!ADDRESS.test(address)) {
      box.textContent = 'That is not a Koinos address. Paste the token\'s contract address (it starts with 1).';
      return;
    }
    try {
      const net = pickNetwork();
      const m = await tokenMeta(address, net);
      const trust = net.key === 'mainnet' ? (state.verified[address] ? ' On the verified token list.' : ` NOT on the verified token list. ${UNVERIFIED_RISK}`) : '';
      box.textContent = `${m.name} (${m.symbol}), ${m.decimals} decimals.${trust}`;
    } catch {
      box.textContent = 'This address could not be read as a token on this network.';
    }
  });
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
    wallet();
    if (account === $('wallet').value) throw new Error('Pick a NEW account below, and your own wallet in section 1.');
    const form = setupForm();
    const metaOf = async (t) => (ADDRESS.test(t) ? tokenMeta(t, net).catch(() => undefined) : undefined);
    const metas = { sale: await metaOf(form.saleToken), pay: await metaOf(form.payToken) };
    const { args, problems } = readSetupForm(form, metas);
    if (unverifiedTokens([form.saleToken, form.payToken], net.network, verifiedList()).length && !$('deploy-unverified-ok').checked) {
      problems.push(`A token is not on the verified list. ${UNVERIFIED_RISK} Tick the box above the button if you are sure.`);
    }
    if (problems.length) throw new Error(problems.join(' '));
    const key = JSON.stringify({ net: net.rpc, account, form });
    if (state.deployReviewed !== key) {
      state.deployReviewed = key;
      const box = $('deploy-review');
      box.className = 'answer good';
      box.replaceChildren(el('p', {}, el('strong', { text: `You are about to make this sale at ${account}. Read the rules:` })),
        el('ul', {}, ...setupSummary(args, metas).map((l) => el('li', { text: l }))));
      $('deploy').textContent = 'Make the sale';
      say('deploy-status', 'Read the rules, then press Make the sale. Kondor opens twice.', 'ok');
      return;
    }
    if (!state.bytecode) state.bytecode = await loadCode();
    const r = await deploySale({
      provider: provider(net), nodeUrl: net.rpc, signer: kondorSigner(account, account), bytecode: state.bytecode, network: net.network, form,
      verified: verifiedList(), allowUnverified: $('deploy-unverified-ok').checked,
      onStep: (s) => { step = s; say('deploy-status', { ...STEPS, check: 'Checking the network, the new account and the tokens…', confirm: 'Checking the sale on the chain…' }[s] ?? s); },
    });
    unreviewDeploy();
    forgetSale();
    $('sale').value = r.sale;
    await openSale();
    say('deploy-status', `Done: the sale is at ${r.sale} (block ${r.blockNumber}). Next, press "Put the tokens in" on the sale above. Share the link under section 2.`, 'ok');
  } catch (e) {
    say('deploy-status', describeError(e, step), 'bad');
    unreviewDeploy();
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
  forgetSale();
  unreviewDeploy();
});
for (const id of ['sale', 'custom-url', 'wallet']) $(id).addEventListener('input', forgetSale);
$('wallet').addEventListener('input', () => { if ($('sale').value.trim()) $('open-sale').click(); });
for (const id of ['amount', 'unverified-ok']) $(id).addEventListener('input', disarm);
for (const id of ['new-name', 'new-token', 'new-pay', 'new-amount', 'new-steps', 'new-start-price', 'new-end-price', 'new-days', 'new-delay', 'deploy-account', 'deploy-confirm', 'deploy-unverified-ok', 'wallet']) {
  $(id).addEventListener('input', unreviewDeploy);
}
$('fingerprint').textContent = TEMPLATE_SHA256;

// ?network=local or ?rpc=http://127.0.0.1:port; ?sale=1... opens a sale.
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
$('custom-row').hidden = $('network').value !== 'custom';
if (ADDRESS.test(params.get('sale') ?? '')) $('sale').value = params.get('sale');
loadTokenList();
if ($('sale').value) {
  // A link to someone else's node is not opened by itself (it would tell that node you visited): press Open.
  let local = $('network').value !== 'custom';
  try {
    local ||= ['127.0.0.1', 'localhost'].includes(new URL($('custom-url').value).hostname);
  } catch {
    local = false;
  }
  if (local) $('open-sale').click();
  else say('setup-status', 'This link uses another node. Check its address in section 1, then press Open.');
}
