// Pool depth board page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read from the
// chain or from the published data files is checked (parseLatest, parseHistory) and shown with textContent.

import {
  KOIN, MAINNET_CHAIN_ID, VENUE, candidates, changes, describeDrop, findDrops, formatKoin, parseHistory, parseLatest,
  poolName, readChainId, readDepth, short, wholeKoin, sellBeforeDrop, arrangePools,
} from '../lib/tools/pool-depth/src/depth.js';
import { checkAddress } from '../lib/tools/liquidity-positions/src/positions.js';
import { plainError } from '../assets/errors.js';
import { backupFetch } from '../lib/tools/kit/src/node-backup.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const nodeOptions = { fetchFn: backupFetch() }; // a second public node when the first is down or busy
const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const OLD_CHECK_MS = 3 * 3600_000; // an older published check is only shown until the live read is in
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const SWAP = (token) => `https://afewpools.com/swap.html?from=${encodeURIComponent(KOIN)}&to=${encodeURIComponent(token)}&ref=tools`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), poolsRow: $('pools-row'),
  koin: $('koin-token'), afp: $('afp-contract'), afpTokens: $('afp-tokens'), pairs: $('koindx-pairs'),
  check: $('check'), status: $('status'), results: $('results'), drops: $('drops'), summary: $('summary'),
  afpPools: $('afp-pools'), koindxPools: $('koindx-pools'), notes: $('notes'), filter: $('pool-filter'), order: $('pool-order'),
};
let lastShown = null; // the newest render's data, so sorting and filtering redraw without reading again

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

function say(text, kind = '') {
  ui.status.replaceChildren(el('span', { class: kind, text }));
}

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min ago`;
  if (s < 48 * 3600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function nodeUrl(choice) {
  if (choice !== 'custom') return NODES[choice].url;
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}

async function addressList(text, what) {
  const list = [];
  for (const a of text.split(/[\s,;]+/).filter(Boolean).slice(0, 50)) {
    list.push(await checkAddress(a).catch(() => { throw new Error(`"${a.slice(0, 40)}" is not a ${what} address.`); }));
  }
  return list;
}

async function testSetup() {
  const koin = await checkAddress(ui.koin.value).catch(() => { throw new Error('Paste the address of your test KOIN token (under Advanced).'); });
  const afp = ui.afp.value.trim() ? await checkAddress(ui.afp.value).catch(() => { throw new Error('The pool contract is not an address.'); }) : null;
  const afpTokens = afp ? await addressList(ui.afpTokens.value, 'token') : [];
  const koindxPairs = await addressList(ui.pairs.value, 'pair contract');
  if (!afpTokens.length && !koindxPairs.length) throw new Error('Paste a pool contract with its tokens, or a pair contract (under Advanced).');
  return { koin, afp, afpTokens, koindxPairs, symbols: { [koin]: 'KOIN' } };
}

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.poolsRow.hidden = ui.network.value === 'mainnet';
}
ui.network.addEventListener('change', showRows);
ui.check.addEventListener('click', () => checkNow());

let history = parseHistory(null);
let busy = false;

// The newest published check (mainnet). If there is none yet, read the chain now.
async function showPublished() {
  say('Loading the newest check…');
  try {
    const [latest, hist] = await Promise.all([getJson('data/latest.json').then(parseLatest), getJson('data/history.json').then(parseHistory).catch(() => parseHistory(null))]);
    if (!latest) throw new Error('no data');
    history = hist;
    const pools = latest.pools;
    render({ pools, drops: latest.drops, checkedAt: latest.checkedAt, changes: changes(history, pools.map((p) => ({ ...p, koin: BigInt(p.koin) * 100_000_000n })), latest.checkedAt), source: 'published', onMainnet: true });
    say(`Newest check: ${ago(latest.checkedAt)}. Nothing was signed or sent.`, 'ok');
    if (Date.now() - latest.checkedAt > OLD_CHECK_MS) await checkNow();
  } catch {
    history = parseHistory(null);
    await checkNow();
  }
}

async function checkNow() {
  if (busy) return;
  const choice = ui.network.value;
  let url;
  let setup;
  try {
    url = nodeUrl(choice);
    if (choice !== 'mainnet') setup = await testSetup();
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  busy = true;
  ui.check.disabled = true;
  try {
    say('Connecting to the node…');
    const chainId = await readChainId(url, nodeOptions);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    const onMainnet = isMainnetChainId(chainId);
    if (!setup) {
      const list = await getJson('../token-list/mainnet.json');
      const c = candidates(list);
      setup = { koin: KOIN, afp: undefined, afpTokens: c.afpTokens, koindxPairs: c.koindxPairs, symbols: c.symbols };
    }
    const { koin, afp, afpTokens, koindxPairs, symbols } = setup;
    const r = await readDepth({ url, koin, ...(afp !== undefined ? { afp } : {}), afpTokens, koindxPairs, ...nodeOptions, onProgress: ({ done, total }) => say(`Reading the pools… ${done} of ${total}`) });
    const t = Date.now();
    const hist = onMainnet ? history : parseHistory(null);
    const pools = r.pools.map((p) => ({ id: p.id, venue: p.venue, contract: p.contract, token: p.token, symbol: symbols[p.token] ?? null, koin: wholeKoin(p.koin) }));
    render({ pools, drops: findDrops(hist, r.pools, t), checkedAt: t, changes: changes(hist, r.pools, t), source: choice, onMainnet, problems: r.problems });
    say(`Read ${new Date(t).toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    const shown = lastShown ? ` The numbers below are from ${ago(lastShown.checkedAt)}.` : '';
    say(`${plainError(error, 'Could not read the pools: ')}${shown}`, 'bad');
  } finally {
    busy = false;
    ui.check.disabled = false;
  }
}

// A size bar (width set through the style object: the page's CSP allows no style attributes).
function bar(koin, biggest, bad) {
  const fill = el('span');
  fill.style.width = `${Math.max(2, Math.round((koin / Math.max(1, biggest)) * 100))}%`;
  return el('div', { class: `depth-bar${bad ? ' depth-bar-bad' : ''}`, 'aria-hidden': 'true' }, fill);
}

// How long ago the first number is really from: the history can be younger than a day.
function sinceWords(ms) {
  if (ms >= 23 * 3600_000) return 'A day ago';
  if (ms >= 90 * 60_000) return `${Math.round(ms / 3600_000)} hours ago`;
  return `${Math.max(1, Math.round(ms / 60_000))} minutes ago`;
}

function card(p, change, dropped, onMainnet, biggest = p.koin) {
  const name = poolName(p);
  const where = onMainnet
    ? el('a', { href: EXPLORER(p.contract), target: '_blank', rel: 'noopener noreferrer', text: short(p.contract) })
    : el('span', { text: short(p.contract) });
  let changeText = 'No change known yet (the history fills in over a day).';
  if (change) {
    const pct = change.from > 0 ? Math.round(((change.to - change.from) / change.from) * 100) : 0;
    changeText = `${sinceWords(change.ms)}: ${formatKoin(change.from)} (${pct > 0 ? '+' : ''}${pct}%).`;
  }
  return el('div', { class: 'card' },
    el('h3', { text: name }),
    el('p', {}, el('strong', { text: `${formatKoin(p.koin)} in the pool` })),
    bar(p.koin, biggest, Boolean(dropped)),
    p.koin > 0 ? el('p', { class: 'hint', text: `Selling about ${formatKoin(sellBeforeDrop(p.koin, 5))} worth moves its price down 5%.` }) : null,
    el('p', { class: 'hint', text: changeText }),
    el('p', { class: 'hint' }, p.venue === 'afp' ? 'Pool contract ' : 'Pair contract ', where),
    dropped ? el('p', {}, el('span', { class: 'pill pill-danger', text: `Lost ${dropped.pct}% in a day` })) : null,
    p.venue === 'afp' && onMainnet ? el('p', {}, el('a', { href: SWAP(p.token), target: '_blank', rel: 'noopener noreferrer', text: 'Swap on A Few Pools' })) : null);
}

function render(data) {
  lastShown = data;
  const { pools: all, drops, checkedAt, changes: ch, source, onMainnet, problems = [] } = data;
  const pools = all;
  const shown = arrangePools(all, { filter: ui.filter?.value ?? '', order: ui.order?.value ?? 'koin' });
  const biggest = Math.max(1, ...all.map((p) => p.koin));
  const byId = Object.fromEntries(pools.map((p) => [p.id, p]));
  ui.drops.replaceChildren();
  if (drops.length) {
    ui.drops.append(el('div', { class: 'answer danger' },
      el('p', {}, el('strong', { text: `Warning: ${drops.length} pool${drops.length === 1 ? '' : 's'} lost a big part of ${drops.length === 1 ? 'its' : 'their'} KOIN` })),
      el('ul', {}, ...drops.map((d) => el('li', { text: describeDrop(d, byId[d.id]) }))),
      el('p', { class: 'hint', text: 'Prices in a drained pool can jump. Check before you swap there.' })));
  }
  const total = pools.reduce((s, p) => s + p.koin, 0);
  const afp = pools.filter((p) => p.venue === 'afp');
  const kdx = pools.filter((p) => p.venue === 'koindx');
    // "No pool was drained" is only said when the day before is known for most pools; a missing history is never good news.
  const known = pools.filter((p) => ch[p.id] && ch[p.id].ms >= 20 * 3600_000).length;
  const verdict = drops.length ? 'Look before you swap: a pool lost a lot of KOIN.'
    : known >= pools.length / 2 && !problems.length ? 'No pool lost a big part of its KOIN in the last day.'
      : 'Here is what the pools hold now. There is not enough history yet to say what changed in a day.';
  ui.summary.replaceChildren(
    el('p', { class: 'answer-big' }, el('strong', { text: verdict })),
    el('p', {}, el('strong', { text: `${pools.length} KOIN pool${pools.length === 1 ? '' : 's'} hold ${formatKoin(total)}.` })),
    el('p', { text: `${VENUE.afp}: ${afp.length} pool${afp.length === 1 ? '' : 's'}, ${formatKoin(afp.reduce((s, p) => s + p.koin, 0))}. ${VENUE.koindx}: ${kdx.length}, ${formatKoin(kdx.reduce((s, p) => s + p.koin, 0))}.` }),
    el('p', { class: 'hint', text: `Checked ${ago(checkedAt)}.` }));
  ui.summary.className = `answer ${drops.length ? 'unsure' : known >= pools.length / 2 && !problems.length ? 'good' : ''}`.trim();
  const dropOf = (id) => drops.find((d) => d.id === id);
  const afpShown = shown.filter((p) => p.venue === 'afp');
  const kdxShown = shown.filter((p) => p.venue === 'koindx');
  const none = el('p', { class: 'hint', text: (ui.filter?.value ?? '').trim() ? 'No pool matches.' : 'No KOIN pools found.' });
  ui.afpPools.replaceChildren(...(afpShown.length ? afpShown.map((p) => card(p, ch[p.id], dropOf(p.id), onMainnet, biggest)) : [none]));
  ui.koindxPools.replaceChildren(...(kdxShown.length ? kdxShown.map((p) => card(p, ch[p.id], dropOf(p.id), onMainnet, biggest)) : [none.cloneNode(true)]));
  ui.notes.replaceChildren(
    el('li', { text: source === 'published' ? 'From the check published with this site. Check now reads the chain directly.' : `Node: ${source === 'custom' ? 'your node' : NODES[source].label}.` }),
    problems.length ? el('li', { text: `${problems.length} pool${problems.length === 1 ? '' : 's'} could not be read and ${problems.length === 1 ? 'is' : 'are'} left out.` }) : null,
    el('li', { text: 'A warning needs a pool that held at least 1,000 KOIN and now holds 30% less than its highest in the last 24 hours.' }));
  ui.results.hidden = false;
}

if (new URLSearchParams(location.search).get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
ui.filter?.addEventListener('input', () => { if (lastShown) render(lastShown); });
ui.order?.addEventListener('change', () => { if (lastShown) render(lastShown); });
showRows();
if (ui.network.value === 'mainnet') showPublished();
