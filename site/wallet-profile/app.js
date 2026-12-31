// Wallet profile: the page. READ ONLY: it never signs or sends anything and never sees a key. The buttons open
// the tool page where a person signs in their own wallet. Everything from the chain or the person is shown as text
// (textContent), never as HTML. Chain reads go through the starter kit's read-only client and the other tools'
// read code (portfolio, liquidity positions, names, wallet history).

import { NETWORKS, createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { KOIN, VHP, profileActions, profileSentence, readProfile } from '../lib/tools/wallet-profile/src/wallet-profile.js';
import { readHistoryPage } from '../lib/tools/wallet-history/src/history.js';
import { readPortfolio, formatKoin, formatUsd } from '../lib/tools/portfolio/src/portfolio.js';
import { splitSpam } from '../lib/tools/portfolio/src/spam.js';
import { loadSiteFiles, reachableNode, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { readPositions } from '../lib/tools/liquidity-positions/src/positions.js';
import { namesOf } from '../lib/tools/names/src/names.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { plainError } from '../assets/errors.js';
import { actions, nice, stats, afpUrl } from '../assets/viewer.js';
import { copyButton } from '../assets/copy.js';
import { remembered } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const ui = { address: $('address'), check: $('check'), network: $('network'), status: $('status'), result: $('result') };
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', '');
}
if (params.get('address')) ui.address.value = params.get('address').slice(0, 40);

let current = null; // { profile, named, positions }
let viewer = remembered('koinos');

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.filter((x) => x !== null && x !== undefined));
  return node;
}
const li = (text) => el('li', { text });
const coins = (raw) => (raw === null || raw === undefined ? '–' : nice(formatUnits(raw, 8)));

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

async function producerNames() {
  try {
    const r = await fetch('../health-board/producers.json', { cache: 'no-cache' });
    const j = await r.json();
    return Array.isArray(j?.producers) ? j.producers.filter((x) => ADDRESS.test(String(x?.address ?? ''))) : [];
  } catch { return []; }
}

// The buttons on each card. Your own wallet gets the ones that act; others get read-only links.
function drawActions() {
  if (!current) return;
  const mine = Boolean(viewer && viewer === current.profile.address);
  $('viewer-line').textContent = mine
    ? 'This is your connected wallet: the buttons below act for it (you sign in your own wallet).'
    : viewer ? 'Read only: this is not your connected wallet.' : 'Read only. Connect this wallet to get buttons that act for it.';
  const list = profileActions(current.profile, { viewer }).map((a) => ({ ...a, href: `../${a.href}` }));
  if (mine && current.positions?.length) list.push({ section: 'pools', label: 'Add or take out on A Few Pools', href: afpUrl('pools.html'), owner: true });
  for (const box of document.querySelectorAll('.profile-actions')) {
    const here = list.filter((a) => a.section === box.dataset.section);
    box.replaceChildren(here.length ? actions(here.map((a) => ({ label: a.label, href: a.href, primary: a.owner }))) : '');
  }
}

function drawHead() {
  const { profile: p, named } = current;
  $('headline').textContent = profileSentence(p, { holds: p.koin === null || p.koin === undefined ? null : coins(p.koin), producer: Boolean(named) });
  $('who').replaceChildren(el('span', { class: 'addr', text: p.address }), ' ', copyButton(p.address, 'Copy', 'copy'));
  const badges = [];
  if (viewer && viewer === p.address) badges.push(el('span', { class: 'pill pill-ok', text: 'You' }));
  badges.push(el('span', { class: 'pill', text: p.isContract ? (p.template ? `Contract: ${p.template.name}` : 'Contract') : 'Wallet' }));
  if (named || p.activity.blocks > 0) badges.push(el('span', { class: 'pill pill-live', text: named?.kind === 'pool' ? 'Block producer (pool)' : 'Block producer' }));
  if (p.owned.length) badges.push(el('span', { class: 'pill', text: `Runs ${p.owned.length} contract${p.owned.length === 1 ? '' : 's'}` }));
  $('badges').replaceChildren(...badges);
  // The link opens this same page: only the public address is in it.
  const link = new URL('./', location.href);
  link.searchParams.set('address', p.address);
  if (ui.network.value === 'local') link.searchParams.set('network', 'local');
  $('share-row').replaceChildren(copyButton(link.href, 'Copy a link to this profile', 'secondary'));
}

function drawBalance(p) {
  $('balance').replaceChildren(stats([
    { value: coins(p.koin), label: 'KOIN', tone: 'info' },
    { value: coins(p.vhp), label: 'VHP (makes blocks)', tone: 'info' },
    { value: coins(p.mana), label: 'Mana to spend now', tone: p.mana > 0n ? 'good' : 'warn' },
  ]));
}

function drawContracts(p) {
  const rows = p.owned.map((o) => li(`${o.template.name}: ${o.contract}${o.self ? ' (this address itself)' : ''}${o.owners.length > 1 ? ` (shared with ${o.owners.length - 1} more)` : ''}`));
  if (p.template && !p.owned.some((o) => o.self)) rows.push(li(`This address is a ${p.template.name}: its owner is another wallet.`));
  $('contracts').replaceChildren(...(rows.length ? rows : [li('No Koinos Tools contracts found for this wallet.')]));
}

function drawProducer(p, named) {
  const shown = Boolean(named || p.activity.blocks > 0);
  $('producer-card').hidden = !shown;
  if (!shown) return;
  const parts = [];
  if (named) parts.push(`${named.name}${named.project ? ` (${named.project})` : ''}.`);
  if (p.activity.blocks > 0) parts.push(`Made ${p.activity.blocks} of the blocks in its newest history${p.activity.lastBlockTime ? `, the last on ${new Date(p.activity.lastBlockTime).toLocaleString()}` : ''}.`);
  $('producer').textContent = parts.join(' ');
}

async function drawTokens(url, chainId, address) {
  $('tokens').replaceChildren();
  $('tokens-status').textContent = 'Finding other tokens and prices…';
  try {
    const { files, notes } = await loadSiteFiles(new URL('../', location.href).href);
    const pf = await readPortfolio({ url, chainId, owners: [address], files, notes });
    // KOIN and VHP have their own numbers above; junk and copies are counted, not shown as if they were real.
    const { shown, hidden } = splitSpam((pf.rows ?? []).filter((r) => r.address !== KOIN && r.address !== VHP), { reports: pf.reports });
    const rows = shown.slice(0, 8);
    $('tokens').replaceChildren(...rows.map((r) => li(tokenLine(r))),
      ...(shown.length > rows.length ? [li(`and ${shown.length - rows.length} more`)] : []),
      ...(hidden.length ? [li(`🚫 ${hidden.length} junk or copied token${hidden.length === 1 ? '' : 's'} hidden: never trade or approve ${hidden.length === 1 ? 'it' : 'them'}.`)] : []));
    const usd = pf.totals?.usd;
    $('tokens-status').textContent = typeof usd === 'number' && usd > 0 ? `Everything together: about ${formatUsd(usd)}.`
      : pf.noDollars && pf.totals.koin > 0n ? `Everything together: about ${formatKoin(pf.totals.koin)}. ${pf.noDollars}` : shown.length || hidden.length ? '' : 'No other tokens found.';
  } catch (e) {
    $('tokens-status').textContent = plainError(e, 'Other tokens did not load: ');
  }
}

function tokenLine(r) {
  const name = r.symbol ?? r.name ?? r.address ?? '?';
  const amount = typeof r.total === 'bigint' && Number.isInteger(r.decimals) ? nice(formatUnits(r.total, r.decimals)) : '';
  const usd = typeof r.usd === 'number' && r.usd > 0 ? ` (about ${formatUsd(r.usd)})` : '';
  const koin = !usd && r.counted && r.koinValue > 0n ? ` (about ${formatKoin(r.koinValue)})` : '';
  return `${name}: ${amount}${usd || koin}`;
}

async function drawPools(url, onMainnet, address) {
  $('pools').replaceChildren();
  if (!onMainnet) { $('pools-status').textContent = 'Pools are read on Koinos mainnet only.'; return []; }
  $('pools-status').textContent = 'Reading pool shares…';
  try {
    const v = await readPositions({ url, owner: address });
    $('pools').replaceChildren(...v.positions.map((p) => li(`${p.words.title}${p.words.lines?.[0] ? `: ${p.words.lines[0]}` : ''}`)));
    $('pools-status').textContent = v.positions.length ? '' : 'No pool shares found.';
    return v.positions;
  } catch (e) {
    $('pools-status').textContent = plainError(e, 'Pools did not load: ');
    return [];
  }
}

async function drawNames(url, onMainnet, address) {
  $('names').replaceChildren();
  if (!onMainnet) { $('names-status').textContent = '@names are read on Koinos mainnet only.'; return; }
  $('names-status').textContent = 'Reading @names…';
  try {
    const n = await namesOf(url, address);
    const all = [...new Set([...(n.main ? [n.main] : []), ...n.names])];
    $('names').replaceChildren(...all.map((name) => li(`@${name}${name === n.main ? ' (main)' : ''}`)));
    $('names-status').textContent = all.length ? '' : 'No @name yet.';
  } catch (e) {
    $('names-status').textContent = plainError(e, '@names did not load: ');
  }
}

let busy = false;
async function check() {
  const address = ui.address.value.trim();
  if (busy) return;
  ui.result.hidden = true;
  if (!address) return say('Paste a Koinos address first, or press Connect wallet.', 'bad');
  if (!ADDRESS.test(address)) return say('That is not a Koinos address. It starts with 1 and has about 34 letters and numbers.', 'bad');
  busy = true;
  ui.check.disabled = true;
  say('Reading the chain…');
  try {
    const network = ui.network.value === 'local' ? 'local' : 'mainnet';
    // One node for everything here: the first that answers.
    const nodes = NETWORKS[network].nodes;
    const url = nodes.length > 1 ? (await reachableNode(nodes)).url : nodes[0];
    // On a local test chain KOIN lives at a new address each start: ?koin= names it.
    const koinParam = params.get('koin');
    const reader = createReader({ network, koin: network === 'local' && ADDRESS.test(koinParam ?? '') ? koinParam : undefined });
    const chainId = await readChainId(url);
    const onMainnet = isMainnetChainId(chainId);
    const [profile, producers] = await Promise.all([
      readProfile(reader, address, { history: (before) => readHistoryPage(url, address, { before, limit: 100 }) }),
      producerNames(),
    ]);
    const named = producers.find((x) => x.address === address) ?? null;
    profile.producer = Boolean(named);
    current = { profile, named, positions: [] };
    drawHead();
    drawBalance(profile);
    drawContracts(profile);
    drawProducer(profile, named);
    $('notes').replaceChildren(...profile.notes.map(li));
    drawActions();
    ui.result.hidden = false;
    say('Loading tokens, pools and @names…');
    const [, positions] = await Promise.all([drawTokens(url, chainId, address), drawPools(url, onMainnet, address), drawNames(url, onMainnet, address)]);
    current.positions = positions;
    drawActions();
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not show the profile: '), 'bad');
  } finally {
    busy = false;
    ui.check.disabled = false;
  }
}

// A wallet connected or switched on this page: the buttons follow it.
document.addEventListener('koinos-tools:wallet', (e) => {
  if (e.detail?.chain !== 'koinos') return;
  viewer = ADDRESS.test(String(e.detail.address ?? '')) ? e.detail.address : remembered('koinos');
  if (current) { drawHead(); drawActions(); }
});

ui.check.addEventListener('click', check);
ui.address.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
if (params.get('address')) check();
else if (viewer) { ui.address.value = viewer; check(); }
