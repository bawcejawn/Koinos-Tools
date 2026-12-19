// Mana sponsor (Mana Station): the page. Transactions are signed only in the person's own wallet (Kondor or Pocket
// Signer), after a "Check before you sign" box says in plain words what will happen. Text only: everything from the
// chain or the person is shown with textContent. The station is read with the ABI built into this repo.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { NETWORKS } from '../lib/tools/kit/src/chain-read.js';
import { parseAmount } from '../lib/tools/token-launch/src/settings.js';
import { readToken, sha256Hex } from '../lib/tools/token-lock/src/lock.js';
import {
  ADDRESS, DEFAULT_PRICES, MAINNET_KOIN, MAINNET_TOKENS, TEMPLATE, TEMPLATE_CODE, TEMPLATE_SHA256, TERMS, buildBuyBigUpload, buildBuyPlan, buildOwnerOperation,
  checkRules, listSenders, manaText, manaUnits, quoteBigUpload, quotePlan, readOpen, readOpenWallet, readSender, readStation, readTicket, senderStatus,
  sendStationOperations, setupStation,
} from '../lib/tools/mana-sponsor/src/sponsor.js';
import {
  STARTING_RULES, bigReview, giftDays, openGauges, openLines, openWalletLines, ownerReview, parseTargets, planReview, priceCard, stationGauges,
  stationLines, targetsText, walletGauge, walletLines,
} from '../lib/tools/mana-sponsor/src/mana-sponsor.js';
import { plainError } from '../assets/errors.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { mountUpgradePanel } from '../assets/upgrade-panel.js';
import { MANA_SPONSOR_ABI } from '../lib/tools/mana-sponsor/src/abi.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], station: '', read: null, open: null, tokens: new Map(), pending: null, busy: false, bytecode: null, path: '', picked: false };

function say(id, text, kind = '') {
  $(id).textContent = text;
  $(id).className = kind ? `result ${kind}` : 'result';
}
const li = (text) => Object.assign(document.createElement('li'), { textContent: text, className: 'finding' });
const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });

// ---------- what the person wants to do (Carl, 2026-12-19: "an actual usable 1 page website") ----------

// One page: the station's dashboard on top, then three tabs. Each tab shows its own panel; this is the field
// in it that a tile press scrolls to.
const PATH_GOAL = Object.freeze({ get: 'plan-mana', run: 'owner-only', new: 'setup-account' });
const params = new URLSearchParams(location.search);
const ALL_PANELS = params.get('steps') === 'all'; // every panel at once (like the other app pages' ?steps=all)

// picked: the person chose (a tile or a link), so the page stops choosing for them (owner -> Run my station).
function choosePath(path, { picked = false, scroll = false } = {}) {
  if (!PATH_GOAL[path]) return;
  state.path = path;
  if (picked) state.picked = true;
  for (const tile of document.querySelectorAll('.path-tile')) tile.setAttribute('aria-pressed', String(tile.dataset.path === path));
  for (const panel of document.querySelectorAll('.ms-panel')) panel.hidden = !ALL_PANELS && panel.dataset.panel !== path;
  if (scroll) $(`panel-${path}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// A new tab drops a box made on another tab: Sign never sits under a panel it did not come from.
for (const tile of document.querySelectorAll('.path-tile')) {
  tile.addEventListener('click', () => {
    if (tile.dataset.path !== state.path) clearReview();
    choosePath(tile.dataset.path, { picked: true, scroll: true });
  });
}

// ---------- meters ----------

function meter(g) {
  const box = document.createElement('div');
  box.className = 'gauge';
  const label = document.createElement('p');
  label.className = 'gauge-label';
  label.textContent = `${g.icon} ${g.label}`;
  const bar = document.createElement('progress');
  bar.max = 1000;
  bar.value = g.permille;
  bar.setAttribute('aria-label', g.label);
  if (g.permille >= 900) bar.className = 'full';
  const text = document.createElement('p');
  text.className = 'gauge-text';
  text.textContent = g.text;
  box.append(label, bar, text);
  return box;
}

// One token's prices: a title and one tile per plan length (text only).
function priceItem(card) {
  const item = document.createElement('li');
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  item.append(el('p', 'ms-price-title', card.active ? card.title : `${card.title} (not on sale)`));
  const tiles = el('div', 'ms-price-tiles', '');
  for (const t of card.tiles) {
    const tile = el('div', 'ms-price-tile', '');
    tile.append(el('span', 'ms-price-len', t.label), el('strong', '', t.price));
    tiles.append(tile);
  }
  if (!card.tiles.length) tiles.append(el('p', 'small', 'No plans for sale.'));
  item.append(tiles, ...card.notes.map((n) => el('p', 'small', n)));
  return item;
}

// ---------- network ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { label: NETWORKS.mainnet.label, rpc: NETWORKS.mainnet.nodes[0], nodes: [...NETWORKS.mainnet.nodes], network: 'mainnet' };
  let url;
  try {
    url = new URL(choice === 'local' ? 'http://127.0.0.1:8080' : $('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8080.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  const rpc = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  return { label: url.origin, rpc, nodes: [rpc], network: 'test' };
}

function conn() {
  const net = pickNetwork();
  return { net, provider: new TimeoutProvider(net.nodes), nodeUrl: net.rpc };
}

function showWhere() {
  let label = 'Koinos mainnet';
  try { label = pickNetwork().label; } catch { /* shown when used */ }
  const strong = document.createElement('strong');
  strong.textContent = label;
  $('where').replaceChildren('🔌 Runs on ', strong, '. Open any station by its address, or start your own.');
}

if (params.get('network') === 'local' || params.get('rpc')) {
  const network = $('network');
  network.value = params.get('rpc') ? 'custom' : 'local';
  if (params.get('rpc')) $('custom-url').value = params.get('rpc');
  network.closest('details')?.setAttribute('open', '');
}
$('custom-row').hidden = $('network').value !== 'custom';
$('network').addEventListener('change', () => { $('custom-row').hidden = $('network').value !== 'custom'; showWhere(); clearReview(); });
$('custom-url').addEventListener('change', () => { showWhere(); clearReview(); });
showWhere();
// A link can open a path: ?path=get, run or new. Otherwise: Get Mana, until the owner connects.
if (PATH_GOAL[params.get('path')]) choosePath(params.get('path'), { picked: true });
else choosePath('get');

async function tokenInfo(address) {
  if (!state.tokens.has(address)) state.tokens.set(address, readToken(conn().provider, address).catch(() => null));
  return state.tokens.get(address);
}

// ---------- wallet ----------

function signerFor(address) {
  const inner = walletSigner(address);
  return {
    getAddress: () => address,
    signTransaction: async (tx) => JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(tx))))),
  };
}

const me = () => $('wallet').value;

function fillAccounts() {
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['setup-account', 'Pick the NEW account']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(option('', first));
    for (const a of state.accounts) select.append(option(a.address, `${a.name ? `${a.name}: ` : ''}${a.address}`));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
    else if (id === 'wallet' && state.accounts.length >= 1) select.value = state.accounts[0].address;
  }
  if (!$('setup-owner').value && me()) $('setup-owner').value = me();
}

$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('wallet-status', 'Kondor was not found. Install the Kondor extension, reload this page, and try again.', 'bad');
    return;
  }
  say('wallet-status', 'Waiting for your wallet… share your account.');
  try {
    state.accounts = (await kondorAccounts()) ?? [];
    if (!state.accounts.length) throw new Error('Your wallet shared no account.');
    fillAccounts();
    say('wallet-status', `Connected: ${state.accounts.length} account(s).`, 'good');
    if (state.station) await openStation();
  } catch (e) {
    say('wallet-status', plainError(e), 'bad');
  }
});
$('wallet').addEventListener('change', () => { clearReview(); if (state.station) openStation(); });

// ---------- the station ----------

async function openStation() {
  const address = $('station').value.trim();
  // A new address empties the dashboard; reading the same station again keeps it on screen (no flicker).
  // Another station also drops the Check before you sign box: it was made for the last one.
  if (address !== state.station) { clearReview(); $('station-card').hidden = true; $('station-empty').hidden = false; }
  if (!ADDRESS.test(address)) {
    say('look-status', 'Type the station\'s address (it starts with 1).', 'bad');
    return;
  }
  say('look-status', 'Reading the station…');
  try {
    const { provider, nodeUrl } = conn();
    const read = await readStation({ provider, nodeUrl }, address);
    if (!read.isStation || !read.proven) throw new Error(read.reason ?? 'That is not a Mana station.');
    state.station = address;
    state.read = read;
    const rc = BigInt(await provider.getAccountRc(address));
    // Only this template has open mode. A failed read fails the whole card ("try again"), never shows open mode as off.
    const open = read.knownTemplate === TEMPLATE ? await readOpen(provider, address)
      : { on: false, targets: [], walletDay: 0n, walletWeek: 0n, poolDay: 0n, hourPct: 0, old: true };
    $('op-save').disabled = Boolean(open.old);
    state.open = open;
    $('station-facts').replaceChildren(...stationLines(read.info, rc).map(li), ...openLines(open).map(li), ...(read.upgradeText ? [li(`🔧 ${read.upgradeText}`)] : []));
    $('tank-mana').textContent = `${manaText(rc)} Mana`;
    $('tank-state').textContent = read.info.paused ? '⏸ Paused' : '✅ Paying';
    $('tank-state').className = read.info.paused ? 'ms-pill paused' : 'ms-pill';
    $('tank-note').textContent = read.info.paused ? 'Paused: it pays for nothing right now.'
      : `It always keeps ${manaText(read.info.rules.keepMana)} Mana for itself.${open.on ? ' Open mode is on: any wallet can play.' : ''}`;
    $('gauges').replaceChildren(...stationGauges(read.info).map(meter), ...openGauges(open).map(meter));
    setTimeout(() => upgrades.refresh(), 0); // (after the page script has run: the box is drawn further down)
    const priceRows = [];
    for (const sel of ['plan-token', 'big-token']) $(sel).replaceChildren();
    for (const p of read.prices) {
      const t = await tokenInfo(p.token);
      priceRows.push(priceItem(priceCard(p, t)));
      if (p.active) for (const sel of ['plan-token', 'big-token']) $(sel).append(option(p.token, t?.symbol ? `${t.symbol} (${p.token})` : p.token));
    }
    $('prices').replaceChildren(...(priceRows.length ? priceRows : [li('Nothing is for sale yet.')]));
    if (me()) {
      const [plan, ticket] = await Promise.all([readSender(provider, address, me()), readTicket(provider, address, me())]);
      const openMine = open.on && senderStatus(plan) !== 'active' ? openWalletLines(open, await readOpenWallet(provider, address, me())) : [];
      $('me').replaceChildren(...walletLines(plan, ticket).map(li), ...openMine.map(li));
      const mine = walletGauge(plan);
      $('my-gauge').replaceChildren(...(mine ? [meter(mine)] : []));
    } else {
      $('me').replaceChildren(li('Connect your wallet to see what the station gives it.'));
      $('my-gauge').replaceChildren();
    }
    $('station-card').hidden = false;
    $('station-empty').hidden = true;
    await showOwnerTools();
    say('look-status', 'Station read.', 'good');
  } catch (e) {
    state.read = null;
    clearReview();
    $('station-card').hidden = true;
    $('station-empty').hidden = false;
    say('look-status', `${plainError(e)} Check the address and network, then try again.`, 'bad');
  }
}
$('look').addEventListener('click', () => openStation());
$('station').addEventListener('keydown', (e) => { if (e.key === 'Enter') openStation(); });
if (ADDRESS.test(params.get('station') ?? '')) {
  $('station').value = params.get('station');
  openStation();
}

async function showOwnerTools() {
  const owner = state.read?.info.owner;
  const isOwner = Boolean(owner && me() === owner);
  $('owner-tools').hidden = !isOwner;
  $('owner-only').hidden = isOwner;
  $('accept-row').hidden = !(state.read?.info.offeredOwner && me() === state.read.info.offeredOwner);
  // Until the person picks a tab, the owner lands on Run my station and everyone else on Get Mana.
  if (!state.picked) choosePath(isOwner || !$('accept-row').hidden ? 'run' : 'get');
  if (!isOwner) return;
  const r = state.read.info.rules;
  // Always this station's values (never the last station's): Save sends every field, payments address included.
  const fill = (id, v) => { $(id).value = manaText(v); };
  fill('l-maxrc', r.maxRc); fill('l-free', r.freeDayCap); fill('l-gift', r.giftDayCap); fill('l-sell', r.sellCap);
  fill('l-minplan', r.minPlanMana); fill('l-big', r.bigCap); fill('l-keep', r.keepMana);
  $('l-treasury').value = r.treasury || '';
  const o = state.open;
  if (o) {
    $('op-on').checked = o.on;
    $('op-day').value = manaText(o.walletDay); $('op-week').value = manaText(o.walletWeek); $('op-pool').value = manaText(o.poolDay);
    $('op-hour').value = o.hourPct ? String(o.hourPct) : '';
    $('op-targets').value = targetsText(o.targets);
  }
  const list = await listSenders(conn().provider, state.station);
  $('senders').replaceChildren(...(list.length ? list.map((p) => li(`${p.sender}: ${walletLines(p, null)[0]}`)) /* the line already names the wallet's label */ : [li('No wallets yet.')]));
}

// ---------- check before you sign ----------

function clearReview() {
  state.pending = null;
  $('review-box').hidden = true;
  $('sign').disabled = true;
  $('terms').hidden = true;
}

function review(pending) {
  state.pending = pending;
  $('review-lines').replaceChildren(...pending.lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('terms').hidden = !pending.terms;
  $('terms').textContent = pending.terms ? `Terms: ${pending.terms}` : '';
  $('review-box').hidden = false;
  $('sign').disabled = false;
  say('status', 'Read the box, then press Sign.');
  $('review-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function needStation() {
  if (!state.read) throw new Error('Open a station first: type its address at the top and press Open.');
  if (!me()) throw new Error('Connect your wallet first (Connect Kondor, at the top).');
}

async function ownerAction(kind, args, extra = {}) {
  clearReview();
  try {
    needStation();
    if (me() !== state.read.info.owner) throw new Error('Only the station\'s owner can do this.');
    const op = await buildOwnerOperation(state.station, kind, args);
    review({ lines: ownerReview(kind, args, { station: state.station, ...extra }), operations: [op] });
  } catch (e) {
    say('status', plainError(e), 'bad');
  }
}

const optionalMana = (id) => ($(id).value.trim() ? manaUnits($(id).value, $(id).labels?.[0]?.textContent ?? 'Mana') : 0n);
const contractsList = () => $('s-contracts').value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

$('s-save').addEventListener('click', () => {
  try {
    const until = $('s-until').value ? new Date($('s-until').value).getTime() : 0;
    if (Number.isNaN(until)) throw new Error('Ends: pick a date, or leave it empty.');
    ownerAction('set_sender', {
      sender: $('s-address').value.trim(), manaPerDay: manaUnits($('s-mana').value, 'Mana a day'), until,
      contracts: contractsList(), allowTransfers: $('s-transfers').checked, label: $('s-label').value,
    });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('g-save').addEventListener('click', async () => {
  clearReview();
  try {
    needStation();
    const days = giftDays($('g-count').value, $('g-unit').value);
    const sender = $('g-address').value.trim();
    const manaPerDay = days ? manaUnits($('g-mana').value, 'Extra Mana a day') : 0n;
    // Read the wallet first, so the box says when the gift ends and whether it replaces one.
    let currentUnknown = false;
    const current = await readSender(conn().provider, state.station, sender).catch(() => { currentUnknown = true; return null; });
    ownerAction('gift_mana', { sender, manaPerDay, days, current, currentUnknown, giftDayCap: state.read.info.rules.giftDayCap, nowMs: Date.now() });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('r-save').addEventListener('click', () => ownerAction('remove_sender', { sender: $('r-address').value.trim() }));
$('pause').addEventListener('click', () => ownerAction('set_paused', { paused: !state.read?.info.paused }));
$('o-save').addEventListener('click', () => ownerAction('set_owner', { owner: $('o-new').value.trim() }));
$('o-accept').addEventListener('click', () => {
  clearReview();
  try {
    needStation();
    if (me() !== state.read.info.offeredOwner) throw new Error('This station is not offered to your wallet.');
    buildOwnerOperation(state.station, 'accept_owner').then((op) => review({ lines: [`Station: ${state.station}`, ...ownerReview('accept_owner', {}, { station: state.station }).slice(1)], operations: [op] }))
      .catch((e) => say('status', plainError(e), 'bad'));
  } catch (e) { say('status', plainError(e), 'bad'); }
});
$('w-save').addEventListener('click', () => {
  try {
    ownerAction('withdraw', { to: $('w-to').value.trim() || me(), value: parseAmount($('w-amount').value, 8) });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('l-save').addEventListener('click', () => {
  try {
    const rules = checkRules({
      max_rc: optionalMana('l-maxrc'), free_day_cap: optionalMana('l-free'), gift_day_cap: optionalMana('l-gift'), sell_cap: optionalMana('l-sell'),
      min_plan_mana: optionalMana('l-minplan'), big_cap: optionalMana('l-big'), keep_mana: optionalMana('l-keep'), treasury: $('l-treasury').value.trim(),
    }, { station: state.station });
    ownerAction('set_rules', { rules });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('op-save').addEventListener('click', () => {
  try {
    const hour = $('op-hour').value.trim();
    ownerAction('set_open', {
      on: $('op-on').checked, walletDay: optionalMana('op-day'), walletWeek: optionalMana('op-week'), poolDay: optionalMana('op-pool'),
      hourPct: hour ? Number(hour) : 0, targets: parseTargets($('op-targets').value),
    });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('ob-save').addEventListener('click', () => ownerAction('set_open_block', { wallet: $('ob-address').value.trim(), blocked: !$('ob-allow').checked }));

$('p-fill').addEventListener('click', () => {
  const net = $('network').value;
  if (!$('p-token').value.trim() && net === 'mainnet') $('p-token').value = MAINNET_TOKENS.vUSDT;
  const show = (v) => (Number(v) / 1e8).toString();
  $('p-1d').value = show(DEFAULT_PRICES.price_1d); $('p-7d').value = show(DEFAULT_PRICES.price_7d); $('p-30d').value = show(DEFAULT_PRICES.price_30d);
  $('p-big').value = show(DEFAULT_PRICES.big_per_1000); $('p-bigmin').value = manaText(DEFAULT_PRICES.big_min_mana);
  $('p-max').value = $('p-token').value.trim() === MAINNET_TOKENS.vUSDC ? '100' : '500';
});

$('p-save').addEventListener('click', async () => {
  clearReview();
  try {
    const token = $('p-token').value.trim();
    if (!ADDRESS.test(token)) throw new Error('Payment token: its address.');
    const t = await tokenInfo(token);
    if (!t) throw new Error('That address is not a token (it does not answer symbol and decimals).');
    const amount = (id) => ($(id).value.trim() ? parseAmount($(id).value, t.decimals) : 0n);
    await ownerAction('set_price', {
      token, price_1d: amount('p-1d'), price_7d: amount('p-7d'), price_30d: amount('p-30d'), big_per_1000: amount('p-big'),
      big_min_mana: optionalMana('p-bigmin'), max_per_purchase: amount('p-max'), active: $('p-active').checked,
    }, { token: t });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

// ---------- buying ----------

$('plan-quote').addEventListener('click', async () => {
  clearReview();
  say('buy-status', '');
  try {
    needStation();
    const token = $('plan-token').value;
    if (!token) throw new Error('This station sells nothing yet.');
    const manaPerDay = manaUnits($('plan-mana').value, 'Mana a day');
    const days = Number($('plan-days').value);
    const q = await quotePlan(conn().provider, state.station, { sender: me(), manaPerDay, days, token });
    if (!q.ok) throw new Error(`The station says: ${q.reason}.`);
    const t = await tokenInfo(token);
    const operations = await buildBuyPlan({ station: state.station, buyer: me(), sender: me(), manaPerDay, days, token, price: q.price, label: $('plan-label').value });
    review({ lines: planReview({ station: state.station, wallet: me(), manaPerDay, days, price: q.price, until: q.until, token: t }), operations, payment: { token }, terms: q.terms || TERMS });
  } catch (e) {
    say('buy-status', plainError(e), 'bad');
  }
});

$('big-quote').addEventListener('click', async () => {
  clearReview();
  say('buy-status', '');
  try {
    needStation();
    const token = $('big-token').value;
    if (!token) throw new Error('This station sells nothing yet.');
    const manaAmount = manaUnits($('big-mana').value, 'Mana');
    const q = await quoteBigUpload(conn().provider, state.station, { payee: me(), mana: manaAmount, token });
    if (!q.ok) throw new Error(`The station says: ${q.reason}.`);
    const t = await tokenInfo(token);
    const operations = await buildBuyBigUpload({ station: state.station, buyer: me(), payee: me(), mana: manaAmount, token, price: q.price });
    review({ lines: bigReview({ station: state.station, wallet: me(), manaAmount, price: q.price, until: q.until, token: t }), operations, payment: { token }, terms: q.terms || TERMS });
  } catch (e) {
    say('buy-status', plainError(e), 'bad');
  }
});

// ---------- sign ----------

$('sign').addEventListener('click', async () => {
  const pending = state.pending;
  if (!pending || state.busy) return;
  state.busy = true;
  $('sign').disabled = true;
  const steps = { check: 'Checking…', estimate: 'Working out the Mana…', sign: 'Approve in your wallet…', send: 'Sending…', wait: 'Waiting for the next block…' };
  try {
    const { provider, net } = conn();
    const sent = await sendStationOperations({
      provider, signer: signerFor(me()), station: state.station, operations: pending.operations, payment: pending.payment, network: net.network,
      onStep: (s) => say('status', steps[s] ?? s),
    });
    clearReview();
    // Read the station again first, then say Done: the owner's forms are filled from the new values, so
    // nothing is typed into a form that is about to be filled again.
    say('status', 'Sent. Reading the station again…');
    await openStation();
    say('status', `Done. Transaction ${sent.transactionId ?? ''}`.trim(), 'good');
  } catch (e) {
    say('status', `${plainError(e)}`, 'bad');
    $('sign').disabled = false;
  } finally {
    state.busy = false;
  }
});

// ---------- set up ----------

$('fingerprint').textContent = TEMPLATE_SHA256;

async function loadCode() {
  try {
    const res = await fetch('../lib/mana-sponsor/mana-sponsor.wasm');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('its fingerprint does not match');
    state.bytecode = bytes;
    $('setup').disabled = false;
  } catch (e) {
    say('setup-status', `The station code could not be loaded (${e.message}), so setting up is off. Reload the page.`, 'bad');
  }
}
loadCode();

// Who can change the station's code (sealed, or Koinos Tools' own station: openly, after a 2-day notice), and the
// upgrade wallet's buttons.
const upgrades = mountUpgradePanel($('upgrade-panel'), {
  abi: MANA_SPONSOR_ABI, codes: TEMPLATE_CODE, codeUrl: '../lib/mana-sponsor/mana-sponsor.wasm',
  contract: () => (ADDRESS.test($('station').value.trim()) ? $('station').value.trim() : ''),
  provider: () => conn().provider, network: () => conn().net.network,
  accounts: () => state.accounts.map((a) => a.address), signerFor: (a) => signerFor(a),
});
$('upgrade-panel').closest('details').addEventListener('toggle', (e) => { if (e.target.open) upgrades.refresh(); });

$('setup').addEventListener('click', async () => {
  if (state.busy) return;
  const account = $('setup-account').value;
  const owner = $('setup-owner').value.trim();
  try {
    if (!account) throw new Error('Connect, then pick the NEW account that becomes the station.');
    if (account === owner) throw new Error('The owner must be your main wallet, not the new station account.');
    state.busy = true;
    const { provider, nodeUrl, net } = conn();
    const koin = net.network === 'mainnet' ? MAINNET_KOIN : (params.get('koin') ?? '');
    const done = await setupStation({
      provider, nodeUrl, signer: signerFor(account), bytecode: state.bytecode, network: net.network,
      settings: { koin, owner, rules: { ...STARTING_RULES }, upgrader: $('setup-upgrader').value.trim() }, onStep: (s) => say('setup-status', s === 'sign' ? 'Approve in your wallet…' : 'Working…'),
    });
    say('setup-status', `Done: your station is at ${done.wallet}. Send it KOIN for Mana. It is open above.`, 'good');
    $('station').value = done.wallet;
    await openStation();
  } catch (e) {
    say('setup-status', plainError(e), 'bad');
  } finally {
    state.busy = false;
  }
});

