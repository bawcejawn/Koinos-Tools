// Mana sponsor (Mana Station): the page. Transactions are signed only in the person's own wallet (Kondor or Pocket
// Signer), after a "Check before you sign" box says in plain words what will happen. Text only: everything from the
// chain or the person is shown with textContent. The station is read with the ABI built into this repo.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { NETWORKS } from '../lib/tools/kit/src/chain-read.js';
import { isLocalNode } from '../lib/tools/kit/src/link-node.js';
import { parseAmount } from '../lib/tools/token-launch/src/settings.js';
import { readToken, sha256Hex } from '../lib/tools/token-lock/src/lock.js';
import {
  ADDRESS, DEFAULT_PRICES, FEE_BPS, FEE_TEMPLATES, KNOWN_STATIONS, MAINNET_KOIN, MAINNET_TOKENS, OPEN_TEMPLATES, PAIR_TEMPLATES, TEMPLATE_SHA256, TERMS, UPGRADE_CODES, buildBuyBigUpload, buildBuyPlan, buildOwnerOperation,
  checkRules, feeFor, listSenders, manaText, manaUnits, quoteBigUpload, quotePlan, readOpen, readOpenWallet, readPairs, readSender, readStation, readTicket, senderStatus, wouldPay,
  sendStationOperations, setupStation,
} from '../lib/tools/mana-sponsor/src/sponsor.js';
import {
  STARTING_RULES, bigReview, giftDays, openGauges, openLines, openWalletLines, isSelling, ownerReview, pairLines, pairsText, parsePairs, parseTargets, planReview, planTotal, priceCard, stationGauges,
  ownerTodo, pausedBridgeNote, stationLines, stationNotices, freePlayStop, stationOffer, targetsText, walletGauge, walletLines, waysToGetMana, appPrompt, appSnippet, manaEasy, parseMethod, payCheckText,
} from '../lib/tools/mana-sponsor/src/mana-sponsor.js';
import { isNetworkError, OFFLINE, plainError } from '../assets/errors.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { mountUpgradePanel } from '../assets/upgrade-panel.js';
import { MANA_SPONSOR_ABI } from '../lib/tools/mana-sponsor/src/abi.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], station: '', read: null, open: null, tokens: new Map(), pending: null, busy: false, bytecode: null, path: '', picked: false, prices: [], readSeq: 0, askSeq: 0, payCheckSeq: 0, exitOnly: false };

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
  $('ms-card').classList.toggle('ms-new', path === 'new' && !ALL_PANELS); // another station's numbers say nothing about a new one
  showOffer();
  // No wallet yet? The next thing to do is the station and wallet row, above the panel.
  if (scroll) (path !== 'new' && !$('wallet').value ? $('station-row').parentElement : $(`panel-${path}`)).scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// The answer first, on "I need Mana": what the open station gives this wallet, in one line.
function showOffer() {
  const text = state.read ? state.offer : '';
  $('offer').textContent = text;
  $('offer').hidden = !text || (!ALL_PANELS && state.path !== 'get');
  $('ways').hidden = $('offer').hidden;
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

// One way to get Mana, as a small card (text only).
function wayCard(w) {
  const card = document.createElement('div');
  card.className = `ms-way ${w.state}`;
  const head = document.createElement('p');
  head.className = 'ms-way-head';
  const icon = Object.assign(document.createElement('span'), { textContent: w.icon });
  icon.setAttribute('aria-hidden', 'true');
  head.append(icon,
    Object.assign(document.createElement('strong'), { textContent: w.title }),
    Object.assign(document.createElement('span'), { className: 'ms-way-state', textContent: w.state === 'on' ? 'Yes' : w.state === 'off' ? 'Not here' : 'Ask' }));
  card.append(head, Object.assign(document.createElement('p'), { textContent: w.text }));
  return card;
}

// ---------- network ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { label: NETWORKS.mainnet.label, rpc: NETWORKS.mainnet.nodes[0], nodes: [...NETWORKS.mainnet.nodes], network: 'mainnet' };
  let url;
  try {
    url = new URL(choice === 'local' ? NETWORKS.local.nodes[0] : $('custom-url').value.trim());
  } catch {
    throw new Error(`Type the node address, like ${NETWORKS.local.nodes[0]}.`);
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
  $('where').replaceChildren('🔌 Runs on ', strong, '.');
}

// ---------- which station (a pick list of known ones, or any address) ----------

const OTHER = 'other';
const knownStations = () => (pickNetworkSafe() === 'mainnet' ? KNOWN_STATIONS.mainnet : []);
function pickNetworkSafe() { try { return pickNetwork().network; } catch { return 'test'; } }

function fillStationPick(selected = '') {
  const pick = $('station-pick');
  const list = knownStations();
  pick.replaceChildren(option('', list.length ? 'Pick a station' : 'Type a station address'));
  for (const k of list) pick.append(option(k.address, `${k.name} (${k.address.slice(0, 6)}…${k.address.slice(-4)})`));
  pick.append(option(OTHER, 'Another station (type its address)'));
  const known = list.find((k) => k.address === selected);
  pick.value = known ? known.address : (selected || !list.length ? OTHER : '');
  $('station-other').hidden = pick.value !== OTHER;
  if (known || selected) $('station').value = selected;
}

$('station-pick').addEventListener('change', () => {
  const v = $('station-pick').value;
  $('station-other').hidden = v !== OTHER;
  if (v === OTHER) { $('station').value = ''; $('station').focus(); return; }
  $('station').value = v;
  if (v) openStation({ asked: true });
});

if (params.get('network') === 'local' || isLocalNode(params.get('rpc'))) { // a stranger's node is never picked
  const network = $('network');
  network.value = isLocalNode(params.get('rpc')) ? 'custom' : 'local';
  if (network.value === 'custom') $('custom-url').value = params.get('rpc');
  network.closest('details')?.setAttribute('open', '');
}
$('custom-row').hidden = $('network').value !== 'custom';
// Test chains: their KOIN contract is not fixed, so set-up asks for it (a link may give it as ?koin=). On this
// computer's local test chain kit, the kit's helper says it (GET /info; it answers pages on this computer only).
const KIT_INFO = 'http://127.0.0.1:8281/info';
async function showSetupKoin() {
  const test = $('network').value !== 'mainnet';
  $('setup-koin-row').hidden = !test;
  if (!test || $('setup-koin').value.trim()) return;
  if (params.get('koin')) { $('setup-koin').value = params.get('koin'); return; }
  if ($('network').value !== 'local') return;
  try {
    const info = await (await fetch(KIT_INFO)).json();
    const koin = String(info?.koin?.address ?? '');
    if (ADDRESS.test(koin) && !$('setup-koin').value.trim()) $('setup-koin').value = koin;
  } catch { /* not running, or a page not on this computer: the box stays for typing */ }
}
showSetupKoin();
function networkChanged() {
  $('custom-row').hidden = $('network').value !== 'custom';
  $('setup-koin').value = '';
  showSetupKoin();
  showWhere();
  // Another network: the last station is not on it. Forget it and offer that network's stations.
  state.readSeq++;
  state.tokens.clear(); // the same address can be another token there, with other decimals
  forgetStation();
  $('station-card').hidden = true;
  $('station-empty').hidden = false;
  say('look-status', '');
  $('station').value = '';
  fillStationPick();
  if (knownStations().length) { fillStationPick(knownStations()[0].address); openStation(); }
}
$('network').addEventListener('change', networkChanged);
$('custom-url').addEventListener('change', networkChanged);
showWhere();
// A link can open a path: ?path=get, run or new. Otherwise: Get Mana, until the owner connects.
if (PATH_GOAL[params.get('path')]) choosePath(params.get('path'), { picked: true });
else choosePath('get');

async function tokenInfo(address) {
  if (!state.tokens.has(address)) {
    // A failed read is not remembered (a busy node is not a finding): the next call asks again.
    state.tokens.set(address, readToken(conn().provider, address).catch((e) => { state.tokens.delete(address); return { failed: true, error: e }; }));
  }
  const t = await state.tokens.get(address);
  return t?.failed ? null : t;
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
    clearReview();
    fillAccounts();
    say('wallet-status', `Connected: ${state.accounts.length} account(s).`, 'good');
    if (state.station) await openStation();
  } catch (e) {
    say('wallet-status', plainError(e), 'bad');
  }
});
// (Also a station that did not open: a flagged one opens for its owner once the owner's wallet is picked.)
$('wallet').addEventListener('change', () => { clearReview(); forgetWallet(); if (state.station || ADDRESS.test($('station').value.trim())) openStation(); });

// ---------- the station ----------

// Another wallet: what the station gives the last one is not true for this one while its own numbers load.
function forgetWallet() {
  state.offer = '';
  showOffer();
  $('my-gauge').replaceChildren();
  $('me').replaceChildren(li(me() ? 'Reading what the station gives this wallet…' : 'Connect your wallet to see what the station gives it.'));
}

// The owner's forms and wallet list are one station's: gone until the next one is read.
function forgetOwner() {
  $('owner-tools').hidden = true;
  $('owner-only').hidden = false;
  $('accept-row').hidden = true;
  $('senders').replaceChildren();
  $('senders-title').textContent = 'Wallets on the station';
}

// No station on screen (a failed read, another network): nothing of the last one stays to be quoted or bought.
function forgetStation() {
  state.read = null;
  state.station = '';
  state.prices = [];
  state.pairs = null;
  clearReview();
  for (const sel of ['plan-token', 'big-token']) $(sel).replaceChildren(option('', 'Pick a station first'));
  $('prices').replaceChildren();
  $('ways').replaceChildren();
  forgetOwner();
  state.offer = '';
  showStationWait('');
  showOffer();
  fillAppHelp();
  showPricesEmpty(true, 'Pick a station above to see its prices.');
  updateTotal();
}

// Under the station box while nothing is open: which station is being read, or how to pick one.
function showStationWait(name, failed = false) {
  $('open-again').hidden = !failed;
  $('order').hidden = failed || !name; // a form that cannot work yet is not shown
  $('station-empty').querySelector('p').replaceChildren(...(failed
    ? [Object.assign(document.createElement('strong'), { textContent: `${name} did not open.` }), ' The line above says why.']
    : name ? [Object.assign(document.createElement('strong'), { textContent: `Opening ${name}…` })]
    : [Object.assign(document.createElement('strong'), { textContent: 'No station open yet.' }), ' Pick a station above (or "Another station" to type its address) to see its Mana, its prices and what it gives your wallet.']));
}

const stationName = (address) => KNOWN_STATIONS.mainnet.find((k) => k.address === address && pickNetworkSafe() === 'mainnet')?.name
  ?? `Mana Station ${address.slice(0, 6)}…${address.slice(-4)}`;

function showPricesEmpty(empty, text) {
  $('prices-empty').hidden = !empty;
  $('prices-empty-text').textContent = text;
  $('plan-quote').disabled = empty;
  if (empty) $('plan-token').replaceChildren(option('', state.read ? 'Not for sale yet' : 'Pick a station first'));
}

async function openStation({ asked = false } = {}) {
  const address = $('station').value.trim();
  // A new address empties the dashboard; reading the same station again keeps it on screen (no flicker).
  // Another station also drops the Check before you sign box: it was made for the last one.
  if (address !== state.station) { clearReview(); state.exitOnly = false; $('station-card').hidden = true; $('station-empty').hidden = false; $('offer').hidden = $('ways').hidden = true; }
  if (!ADDRESS.test(address)) {
    // Not an address: nothing is being opened, and nothing of the last station may come back.
    state.readSeq++;
    forgetStation();
    // Only a press of Open says so: an empty box on its own is not a mistake.
    say('look-status', asked ? 'Type the station\'s address (it starts with 1).' : '', asked ? 'bad' : '');
    return;
  }
  // Only the newest read may fill the page: a slow read of the last station must not win over the one picked now.
  const seq = ++state.readSeq;
  const stale = () => seq !== state.readSeq;
  say('look-status', 'Reading the station…');
  if (address !== state.station) { // a picked station is on its way: nobody is told to pick one
    state.read = null;
    state.prices = [];
    $('big-token').replaceChildren(option('', 'Reading the prices…'));
    forgetOwner();
    fillAppHelp();
    updateTotal();
    showOffer();
    showStationWait(stationName(address));
    $('ways').replaceChildren();
    $('prices').replaceChildren();
    showPricesEmpty(true, 'Reading the prices…');
    $('plan-token').replaceChildren(option('', 'Reading the prices…'));
  }
  try {
    const { provider, nodeUrl } = conn();
    // Read everything first; then, if no newer read has started, fill the page in one go.
    // ?legacy=<address>: a local rehearsal's stand-in for Koinos Tools' own fee-free station (readStation ignores it on mainnet).
    const legacy = ADDRESS.test(params.get('legacy') ?? '') ? [params.get('legacy')] : undefined;
    const read = await readStation({ provider, nodeUrl, legacy }, address);
    // A station flagged for an old permission opens only for its owner, and only to take its KOIN out.
    const exitOnly = !read.proven && read.flagged === true && Boolean(me()) && me() === read.info?.owner;
    if (!read.isStation || (!read.proven && !exitOnly)) throw new Error(read.reason ?? 'That is not a Mana station.');
    const rc = BigInt(await provider.getAccountRc(address));
    // Only this template has open mode. A failed read fails the whole card ("try again"), never shows open mode as off.
    const open = OPEN_TEMPLATES.includes(read.knownTemplate) ? await readOpen(provider, address)
      : { on: false, targets: [], walletDay: 0n, walletWeek: 0n, poolDay: 0n, hourPct: 0, old: true };
    // Paired approvals only on the newest code; a failed read fails the card like open mode does.
    const pairs = PAIR_TEMPLATES.includes(read.knownTemplate) ? await readPairs(provider, address) : null;
    const tokens = await Promise.all(read.prices.map((p) => tokenInfo(p.token)));
    let mineRead = null;
    if (me()) {
      const [plan, ticket] = await Promise.all([readSender(provider, address, me()), readTicket(provider, address, me())]);
      const openWallet = open.on && senderStatus(plan) !== 'active' ? await readOpenWallet(provider, address, me()) : null;
      mineRead = { plan, ticket, openWallet };
    }
    if (stale()) return;

    state.station = address;
    state.read = read;
    state.exitOnly = exitOnly;
    state.rc = rc;
    state.open = open;
    state.pairs = pairs;
    state.prices = read.prices;
    if (state.pending && refusal(state.pending)) clearReview(); // this read found something the box was made without
    $('op-save').disabled = Boolean(open.old);
    $('pr-save').disabled = pairs === null;
    // Before anyone buys here or sends it KOIN: at the top of the station, never inside a fold.
    const notices = [...(exitOnly ? [`⛔ ${read.reason} You own it: this page lets you do one thing, Withdraw its KOIN (in "I own this station").`] : []), ...stationNotices(read)];
    $('station-notices').replaceChildren(...notices.map((text) => {
      const p = Object.assign(document.createElement('p'), { className: 'answer unsure' });
      // An address may break across lines on a phone; words never do.
      p.append(...text.split(/(\b1[1-9A-HJ-NP-Za-km-z]{25,34}\b)/).map((part, i) => (i % 2 ? Object.assign(document.createElement('span'), { className: 'addr', textContent: part }) : part)));
      return p;
    }));
    $('station-notices').hidden = !notices.length;
    $('station-facts').replaceChildren(...stationLines(read.info, rc).map(li), ...openLines(open).map(li), ...pairLines(pairs).map(li), ...(read.upgradeText ? [li(`🔧 ${read.upgradeText}`)] : []));
    $('tank-mana').textContent = `${manaEasy(rc)} Mana`;
    $('tank-state').textContent = read.info.paused ? '⏸ Paused' : '✅ Paying';
    $('tank-state').className = read.info.paused ? 'ms-pill paused' : 'ms-pill';
    $('tank-note').textContent = read.info.paused ? 'Paused: it pays for nothing right now.'
      : `It always keeps ${manaText(read.info.rules.keepMana)} Mana for itself.${open.on ? ' Open mode is on: any wallet can play.' : ''}`;
    $('gauges').replaceChildren(...stationGauges(read.info).map(meter), ...openGauges(open).map(meter));
    setTimeout(() => upgrades.refresh(), 0); // (after the page script has run: the box is drawn further down)
    for (const sel of ['plan-token', 'big-token']) $(sel).replaceChildren();
    read.prices.forEach((p, i) => {
      const t = tokens[i];
      if (isSelling(p)) for (const sel of ['plan-token', 'big-token']) $(sel).append(option(p.token, t?.symbol ? `${t.symbol} (${p.token})` : p.token));
    });
    $('prices').replaceChildren(...read.prices.map((p, i) => priceItem(priceCard(p, tokens[i]))));
    $('fee-note').hidden = !FEE_TEMPLATES.includes(read.knownTemplate);
    const selling = read.prices.some(isSelling);
    showPricesEmpty(!selling, 'This station is not selling plans yet: its owner has not set prices. You can still get Mana by free play or a free spot (top of the page).');
    $('station-name').textContent = stationName(address);
    // A flagged station is open to its owner for Withdraw only, and one whose permissions are unchecked sells nothing:
    // neither offers anybody anything.
    state.offer = exitOnly || read.allowanceWarning ? '' : stationOffer({ open, prices: read.prices, info: read.info, rc, plan: mineRead?.plan, openWallet: mineRead?.openWallet });
    showOffer();
    const owner = read.info.owner;
    $('ways').replaceChildren(...waysToGetMana({ open, prices: read.prices, paused: read.info.paused, stop: freePlayStop({ open, info: read.info, rc, plan: mineRead?.plan, openWallet: mineRead?.openWallet }), ownerShort: owner ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : '' }).map(wayCard));
    updateTotal();
    if (mineRead) {
      const { plan, ticket, openWallet } = mineRead;
      $('me').replaceChildren(...walletLines(plan, ticket).map(li), ...(openWallet ? openWalletLines(open, openWallet) : []).map(li));
      const mine = walletGauge(plan);
      $('my-gauge').replaceChildren(...(mine ? [meter(mine)] : []));
    } else {
      $('me').replaceChildren(li('Connect your wallet to see what the station gives it.'));
      $('my-gauge').replaceChildren();
    }
    $('station-card').hidden = false;
    $('order').hidden = false;
    $('station-empty').hidden = true;
    await showOwnerTools(stale);
    if (stale()) return;
    say('look-status', 'Station read.', 'good');
  } catch (e) {
    if (stale()) return;
    forgetStation();
    $('station-card').hidden = true;
    $('station-empty').hidden = false;
    showStationWait(stationName(address), true);
    showPricesEmpty(true, 'The prices show here once the station opens.');
    for (const id of ['plan-token', 'big-token']) $(id).replaceChildren(option('', 'No station open'));
    say('look-status', isNetworkError(e) ? OFFLINE : `${plainError(e)} Check the address and network, then try again.`, 'bad');
  }
}
for (const id of ['look', 'open-again']) $(id).addEventListener('click', () => openStation({ asked: true }));
$('station').addEventListener('keydown', (e) => { if (e.key === 'Enter') openStation({ asked: true }); });
// A link can name a station (?station=1...); on mainnet the page opens the first known station by itself.
if (ADDRESS.test(params.get('station') ?? '')) {
  fillStationPick(params.get('station'));
  // A stranger's node named in the link is never opened by itself: it could describe a real station falsely.
  if (!params.get('rpc') || isLocalNode(params.get('rpc'))) openStation();
  else say('look-status', 'This link names its own node, and that node could show you anything, so it was not opened. Pick Koinos mainnet or your own test chain, then press Open.', 'bad');
} else if (knownStations().length) {
  fillStationPick(knownStations()[0].address);
  openStation();
} else {
  fillStationPick();
}

async function showOwnerTools(stale) {
  const owner = state.read?.info.owner;
  const isOwner = Boolean(owner && me() === owner);
  $('owner-tools').hidden = !isOwner;
  $('owner-only').hidden = isOwner;
  $('accept-row').hidden = !(state.read?.info.offeredOwner && me() === state.read.info.offeredOwner);
  // Until the person picks a tab, the owner lands on Run my station and everyone else on Get Mana.
  if (!state.picked) choosePath(isOwner || !$('accept-row').hidden ? 'run' : 'get');
  $('go-prices').hidden = !isOwner;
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
  $('pr-list').value = state.pairs ? pairsText(state.pairs) : '';
  fillAppHelp();
  $('owner-todo').replaceChildren(...ownerTodo({ rc: state.rc ?? 0n, rules: r, prices: state.read.prices, open: state.open }).map((t) => {
    const item = document.createElement('li');
    item.className = t.done ? 'done' : 'todo';
    item.append(Object.assign(document.createElement('span'), { textContent: `${t.done ? '✅' : '⬜'} ${t.text}` }));
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary' });
    if (t.job === 'koin') {
      button.textContent = 'Copy the station address';
      button.addEventListener('click', () => navigator.clipboard?.writeText(state.station).then(() => { button.textContent = 'Copied: send KOIN to it'; }, () => {}));
    } else {
      button.textContent = t.job === 'prices' ? (t.done ? 'Change prices' : 'Set prices') : (t.done ? 'Change open mode' : 'Set up open mode');
      button.addEventListener('click', () => openJob(t.job === 'prices' ? 'p-token' : 'op-on'));
    }
    item.append(button);
    return item;
  }));
  const list = await listSenders(conn().provider, state.station);
  if (stale()) return; // another station's list now
  $('senders-title').textContent = `Wallets on the station (${list.length})`;
  $('senders').replaceChildren(...(list.length ? list.map((p) => li(`${p.sender}: ${walletLines(p, null)[0]}`)) /* the line already names the wallet's label */ : [li('No wallets yet.')]));
}

// ---------- check before you sign ----------

// Every new question, and every change of station, wallet, network or job, empties the box and makes answers still on
// their way worthless: a price asked at one station must never be shown, or signed, after another one was opened.
// Returns the new question's number, for current().
function clearReview() {
  state.pending = null;
  $('review-box').hidden = true;
  $('sign').disabled = true;
  $('terms').hidden = true;
  return ++state.askSeq;
}
const current = (ask) => ask === state.askSeq;

const WITHDRAW_ENTRY = MANA_SPONSOR_ABI.methods.withdraw.entry_point;
// A flagged station (exitOnly): the only thing the page will sign for it is its owner's Withdraw.
function onlyWithdraw(operations) {
  return operations.length > 0 && operations.every((o) => o?.call_contract?.contract_id === state.station && o.call_contract.entry_point === WITHDRAW_ENTRY);
}
const EXIT_ONLY = 'This station is flagged: someone else can move its tokens. The only thing this page does for it is Withdraw its KOIN.';

// Why the station on screen, as it was read last, takes no such transaction from this page ('' when it does).
// Asked again when the box fills and when Sign is pressed: the station may have been read again since the price came.
function refusal(pending) {
  if (state.exitOnly && !onlyWithdraw(pending.operations)) return EXIT_ONLY;
  if (pending.payment && state.read?.allowanceWarning) return state.read.allowanceWarning;
  return '';
}

function review(ask, pending) {
  if (!current(ask)) return;
  const no = refusal(pending);
  if (no) { clearReview(); say('status', no, 'bad'); return; }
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
  const ask = clearReview();
  try {
    needStation();
    if (me() !== state.read.info.owner) throw new Error('Only the station\'s owner can do this.');
    const op = await buildOwnerOperation(state.station, kind, args);
    review(ask, { lines: ownerReview(kind, args, { station: state.station, ...extra }), operations: [op] });
  } catch (e) {
    if (current(ask)) say('status', plainError(e), 'bad');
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
  const ask = clearReview();
  try {
    needStation();
    const days = giftDays($('g-count').value, $('g-unit').value);
    const sender = $('g-address').value.trim();
    const manaPerDay = days ? manaUnits($('g-mana').value, 'Extra Mana a day') : 0n;
    // Read the wallet first, so the box says when the gift ends and whether it replaces one.
    let currentUnknown = false;
    const before = await readSender(conn().provider, state.station, sender).catch(() => { currentUnknown = true; return null; });
    if (!current(ask)) return;
    ownerAction('gift_mana', { sender, manaPerDay, days, current: before, currentUnknown, giftDayCap: state.read.info.rules.giftDayCap, nowMs: Date.now() });
  } catch (e) { if (current(ask)) say('status', plainError(e), 'bad'); }
});

// ---------- use this station in your app ----------

// The prompt, the code and the contract list of "Will the station pay?", for the open station (empty without one).
function fillAppHelp() {
  const station = state.read ? state.station : '';
  const targets = station ? (state.open?.targets ?? []) : [];
  const maxRc = station ? state.read.info.rules.maxRc : 0n;
  const network = $('network').value === 'mainnet' ? 'mainnet' : 'a test network, not mainnet';
  const openOn = Boolean(state.open?.on);
  $('app-prompt').textContent = station ? appPrompt(station, { targets, maxRc, network, openOn, pairs: state.pairs }) : 'Open a station first.';
  $('app-snippet').textContent = station ? appSnippet(station, { maxRc }) : 'Open a station first.';
  $('pc-target').replaceChildren(...(targets.length
    ? targets.map((t, k) => option(String(k), `${t.contract}${t.entryPoint ? ` (method 0x${t.entryPoint.toString(16).padStart(8, '0')})` : ' (any method)'}`))
    : [option('', 'No covered contracts: type one below')]));
  if (!$('pc-wallet').value && me()) $('pc-wallet').value = me();
  $('pc-result').textContent = '';
}

$('pc-check').addEventListener('click', async () => {
  const station = state.station;
  const seq = state.readSeq;
  const ask = ++state.payCheckSeq; // only the newest question's answer is shown
  const latest = () => ask === state.payCheckSeq && seq === state.readSeq && station === state.station;
  try {
    if (!state.read || !station) throw new Error('Open a station first.');
    const sender = $('pc-wallet').value.trim();
    if (!ADDRESS.test(sender)) throw new Error('Wallet: type a Koinos address (1...).');
    const typed = $('pc-contract').value.trim();
    const picked = (state.open?.targets ?? [])[Number($('pc-target').value)];
    const contract = typed || picked?.contract || '';
    if (!ADDRESS.test(contract)) throw new Error('Contract: pick one, or type a contract address (1...).');
    const method = parseMethod($('pc-method').value);
    const entryPoint = method || (!typed && picked ? picked.entryPoint : 0);
    const rc = manaUnits($('pc-mana').value, 'Mana for the transaction');
    say('pc-result', 'Asking the station…');
    const r = await wouldPay(conn().provider, station, { sender, rc, contract, entryPoint });
    if (!latest()) return; // another question, or another station, came meanwhile
    say('pc-result', payCheckText(r, { noMethod: entryPoint === 0 }), r.ok ? 'good' : 'bad');
  } catch (e) {
    if (latest()) say('pc-result', plainError(e), 'bad');
  }
});

// Opens the owner job that holds the element, on the owner's tab, and scrolls to it.
function openJob(id) {
  choosePath('run', { picked: true });
  const job = $(id).closest('details');
  job.open = true;
  job.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// The owner of a station that sells nothing yet: straight to the Prices job, starting prices filled in.
$('go-prices').addEventListener('click', () => {
  if (!$('p-1d').value) $('p-fill').click();
  openJob('p-token');
});

$('r-save').addEventListener('click', () => ownerAction('remove_sender', { sender: $('r-address').value.trim() }));
$('pause').addEventListener('click', () => ownerAction('set_paused', { paused: !state.read?.info.paused }));
$('o-save').addEventListener('click', () => ownerAction('set_owner', { owner: $('o-new').value.trim() }));
$('o-accept').addEventListener('click', () => {
  const ask = clearReview();
  try {
    needStation();
    if (me() !== state.read.info.offeredOwner) throw new Error('This station is not offered to your wallet.');
    buildOwnerOperation(state.station, 'accept_owner').then((op) => review(ask, { lines: [`Station: ${state.station}`, ...ownerReview('accept_owner', {}, { station: state.station }).slice(1)], operations: [op] }))
      .catch((e) => say('status', plainError(e), 'bad'));
  } catch (e) { if (current(ask)) say('status', plainError(e), 'bad'); }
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
      hourPct: hour ? Number(hour) : 0, targets: parseTargets($('op-targets').value), pairsOn: Boolean(state.pairs?.length),
    });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('pr-save').addEventListener('click', () => {
  try {
    needStation();
    if (!state.pairs) throw new Error('This station runs older code without free stakes: upgrade it first.');
    ownerAction('set_pairs', { pairs: parsePairs($('pr-list').value), current: state.pairs.length });
  } catch (e) { say('status', plainError(e), 'bad'); }
});

$('ob-save').addEventListener('click', () => ownerAction('set_open_block', { wallet: $('ob-address').value.trim(), blocked: !$('ob-allow').checked }));

// The payment token in plain words as the owner pastes it: its symbol on every price label, so "1 day, in UP".
async function showPayToken() {
  const token = $('p-token').value.trim();
  const units = document.querySelectorAll('.p-unit');
  const setUnits = (text) => units.forEach((u) => { u.textContent = text; });
  const note = $('p-token-name');
  note.classList.remove('bad');
  if (!token) { setUnits('the token'); note.textContent = 'Paste the address of the token buyers pay with (for example UP).'; return; }
  if (!ADDRESS.test(token)) { setUnits('the token'); note.textContent = 'That is not a Koinos address yet.'; note.classList.add('bad'); return; }
  note.textContent = 'Reading the token…';
  const t = await tokenInfo(token);
  if ($('p-token').value.trim() !== token) return; // the box changed meanwhile
  // A busy node and a wrong address look the same here, so say both; the next try reads again (failures aren't kept).
  if (!t || !t.symbol) { setUnits('the token'); note.textContent = 'Could not read a token at this address. Check the address, or try again in a minute (the node may be busy).'; note.classList.add('bad'); return; }
  setUnits(t.symbol);
  const paused = $('network').value === 'mainnet' ? pausedBridgeNote(token) : '';
  if (paused) { note.textContent = `⚠️ ${paused} Pick another token.`; note.classList.add('bad'); return; }
  note.textContent = `✅ Buyers pay in ${t.symbol} (${t.decimals} decimals). Type every price below in ${t.symbol}.`;
}
$('p-token').addEventListener('input', () => { showPayToken().catch(() => {}); });

$('p-fill').addEventListener('click', () => {
  // No token is filled in for the owner (it used to be vUSDT, whose bridge is paused): they paste their own.
  if (!$('p-token').value.trim()) { say('status', 'Paste the payment token first: the starting prices are typed in that token.', 'bad'); return; }
  const show = (v) => (Number(v) / 1e8).toString();
  $('p-1d').value = show(DEFAULT_PRICES.price_1d); $('p-7d').value = show(DEFAULT_PRICES.price_7d); $('p-30d').value = show(DEFAULT_PRICES.price_30d);
  $('p-big').value = show(DEFAULT_PRICES.big_per_1000); $('p-bigmin').value = manaText(DEFAULT_PRICES.big_min_mana);
  $('p-max').value = $('p-token').value.trim() === MAINNET_TOKENS.vUSDC ? '100' : '500';
  showPayToken().catch(() => {});
});

$('p-save').addEventListener('click', async () => {
  const ask = clearReview();
  try {
    const token = $('p-token').value.trim();
    if (!ADDRESS.test(token)) throw new Error('Payment token: its address.');
    const t = await tokenInfo(token);
    if (!current(ask)) return;
    if (!t) throw new Error('Could not read a token at this address. Check the address, or try again in a minute (the node may be busy).');
    const amount = (id) => ($(id).value.trim() ? parseAmount($(id).value, t.decimals) : 0n);
    await ownerAction('set_price', {
      token, price_1d: amount('p-1d'), price_7d: amount('p-7d'), price_30d: amount('p-30d'), big_per_1000: amount('p-big'),
      big_min_mana: optionalMana('p-bigmin'), max_per_purchase: amount('p-max'), active: $('p-active').checked,
    }, { token: t });
  } catch (e) { if (current(ask)) say('status', plainError(e), 'bad'); }
});

// ---------- buying ----------

// Koinos Tools' share of a sale on this station (template /4; 0 on older stations), worked out like the contract.
const hasFee = () => FEE_TEMPLATES.includes(state.read?.knownTemplate);
function stationFee(amount) {
  if (!hasFee()) return 0n;
  const info = state.read.info;
  return feeFor(amount, { buyer: me(), treasury: info.rules.treasury || info.owner });
}
const FEE_PCT = `${Number(FEE_BPS) / 100}%`;

// The plan's price as the person types (from the prices already read; the station quotes it again before Sign).
async function updateTotal() {
  try { await showTotal(); } catch { $('plan-total').textContent = '-'; $('plan-total-detail').textContent = ''; }
}
let totalSeq = 0;
async function showTotal() {
  const seq = ++totalSeq;
  const row = (state.prices ?? []).find((p) => p.token === $('plan-token').value && isSelling(p)) ?? null;
  let manaPerDay = 0n;
  try { manaPerDay = $('plan-mana').value.trim() ? manaUnits($('plan-mana').value, 'Mana a day') : 0n; } catch { manaPerDay = -1n; }
  const t = row ? await tokenInfo(row.token) : null;
  if (seq !== totalSeq) return; // typed again, or another station, meanwhile
  // A token that did not answer has no known decimals: no total rather than a number with no unit.
  const total = manaPerDay < 0n ? { ok: false, text: 'Mana a day: a number, like 10.' }
    : row && !t ? { ok: false, text: 'The token did not load: the station will quote the price before you sign.' }
      : planTotal(row, manaPerDay, $('plan-days').value, t);
  $('plan-total').textContent = total.ok ? total.text : '-';
  const fee = total.ok ? stationFee(total.price) : 0n;
  $('plan-total-detail').textContent = total.ok ? `${total.detail}${fee ? `. ${FEE_PCT} of it goes to Koinos Tools, the rest to the owner.` : ''}`
    : (state.prices?.some(isSelling) ? total.text : '');
}
for (const id of ['plan-mana', 'plan-days', 'plan-token']) $(id).addEventListener(id === 'plan-mana' ? 'input' : 'change', () => { updateTotal(); });
for (const chip of document.querySelectorAll('.ms-chips [data-mana]')) {
  chip.addEventListener('click', () => { $('plan-mana').value = chip.dataset.mana; updateTotal(); });
}

$('plan-quote').addEventListener('click', async () => {
  const ask = clearReview();
  say('buy-status', '');
  try {
    needStation();
    if (state.exitOnly) throw new Error(EXIT_ONLY);
    if (state.read?.allowanceWarning) throw new Error(state.read.allowanceWarning);
    const token = $('plan-token').value;
    if (!token) throw new Error('This station sells nothing yet.');
    const manaPerDay = manaUnits($('plan-mana').value, 'Mana a day');
    const days = Number($('plan-days').value);
    const q = await quotePlan(conn().provider, state.station, { sender: me(), manaPerDay, days, token });
    if (!q.ok) throw new Error(`The station says: ${q.reason}.`);
    const t = await tokenInfo(token);
    const operations = await buildBuyPlan({ station: state.station, buyer: me(), sender: me(), manaPerDay, days, token, price: q.price, label: $('plan-label').value });
    if (!current(ask)) return; // before the fee is worked out: it belongs to the station the price came from
    review(ask, { lines: planReview({ station: state.station, wallet: me(), manaPerDay, days, price: q.price, until: q.until, token: t, fee: stationFee(q.price) }), operations, payment: { token }, terms: q.terms || TERMS });
  } catch (e) {
    if (current(ask)) say('buy-status', plainError(e), 'bad');
  }
});

$('big-quote').addEventListener('click', async () => {
  const ask = clearReview();
  say('buy-status', '');
  try {
    needStation();
    if (state.exitOnly) throw new Error(EXIT_ONLY);
    if (state.read?.allowanceWarning) throw new Error(state.read.allowanceWarning);
    const token = $('big-token').value;
    if (!token) throw new Error('This station sells nothing yet.');
    const manaAmount = manaUnits($('big-mana').value, 'Mana');
    const q = await quoteBigUpload(conn().provider, state.station, { payee: me(), mana: manaAmount, token });
    if (!q.ok) throw new Error(`The station says: ${q.reason}.`);
    const t = await tokenInfo(token);
    const operations = await buildBuyBigUpload({ station: state.station, buyer: me(), payee: me(), mana: manaAmount, token, price: q.price });
    if (!current(ask)) return;
    review(ask, { lines: bigReview({ station: state.station, wallet: me(), manaAmount, price: q.price, until: q.until, token: t, fee: stationFee(q.price) }), operations, payment: { token }, terms: q.terms || TERMS });
  } catch (e) {
    if (current(ask)) say('buy-status', plainError(e), 'bad');
  }
});

// ---------- sign ----------

$('sign').addEventListener('click', async () => {
  const pending = state.pending;
  if (!pending || state.busy) return;
  const no = refusal(pending);
  if (no) { clearReview(); say('status', no, 'bad'); return; }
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
    if (e?.unconfirmed || e?.revertedInBlock) {
      // It left this page: the box goes, so a second press can never pay twice. The words come from the sender itself.
      clearReview();
      say('status', e.message, 'bad');
    } else {
      say('status', plainError(e), 'bad');
      $('sign').disabled = false;
    }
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
  abi: MANA_SPONSOR_ABI, codes: UPGRADE_CODES, codeUrl: '../lib/mana-sponsor/mana-sponsor.wasm',
  contract: () => state.station, // the open one, never an address that is only typed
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
    const koin = net.network === 'mainnet' ? MAINNET_KOIN : $('setup-koin').value.trim();
    if (net.network !== 'mainnet' && !ADDRESS.test(koin)) throw new Error('Test chain: type its KOIN contract address in the box above Set up ("npm run chain" prints it as "Test KOIN").');
    const done = await setupStation({
      provider, nodeUrl, signer: signerFor(account), bytecode: state.bytecode, network: net.network,
      settings: { koin, owner, rules: { ...STARTING_RULES }, upgrader: $('setup-upgrader').value.trim() }, onStep: (s) => say('setup-status', s === 'sign' ? 'Approve in your wallet…' : 'Working…'),
    });
    $('ms-card').classList.remove('ms-new');
    say('setup-status', `Done: your station is at ${done.wallet}. Send it KOIN for Mana. It is open above.`, 'good');
    $('station').value = done.wallet;
    await openStation();
  } catch (e) {
    say('setup-status', plainError(e), 'bad');
  } finally {
    state.busy = false;
  }
});

