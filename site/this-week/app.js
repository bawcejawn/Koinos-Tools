// This week on Koinos: the page. READ ONLY: it reads two files published on this site (data/week.json, made by the
// site job, and New on Koinos' new.json for the new-contract counts). It never reads the chain, signs or sends.
// Everything from the files is shown as text (textContent), never as HTML.

import { PLAN_WORDS, summarizeWeek, validateWeek, verifiedPair, voteUrl } from '../lib/tools/this-week/src/this-week.js';
import { countKinds, foldUpgrades, pickItems } from '../lib/tools/new-on-koinos/src/new-on-koinos.js';
import { ageWords } from '../lib/tools/kit/src/age.js';
import { DOLLARS_OK, NO_DOLLARS_WHY } from '../lib/tools/koin-usd-price/src/dollars.js';
import { afpSwap, report } from '../assets/viewer.js';
import { labelCells } from '../assets/stack-table.js';

const $ = (id) => document.getElementById(id);
const ui = {
  status: $('status'), summary: $('summary'), fund: $('fund').tBodies[0], fundBudget: $('fund-budget'), busy: $('busy').tBodies[0],
  koindx: $('koindx').tBodies[0], koindxSum: $('koindx-sum'), newSum: $('new-sum'), system: $('system'),
};

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((x) => x !== null && x !== undefined && x !== ''));
  return node;
}

const LOST = 'This week\'s numbers are not here right now. Try again later.';
// Says what is wrong, and where a fresh list is meanwhile.
function lost() {
  ui.status.replaceChildren(LOST, ' Until then, see ', el('a', { href: '../new-on-koinos/', text: 'what is new on Koinos' }), '.');
  ui.status.className = 'result bad';
}
const num = (x) => Math.round(Number(x) || 0).toLocaleString('en-US');
const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
const usd = (x) => `$${num(x)}`;
const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const day = (s) => new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dayOf = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const month = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const when = (s) => new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const empty = (cols, text) => el('tr', {}, el('td', { colspan: String(cols), class: 'hint', text }));
const plainName = (label) => label.replace(' (periphery)', ' contract'); // the developers' word for it
const who = (id, label) => el('a', { href: `../chain-memory/?address=${encodeURIComponent(id)}`, 'data-address': id },
  label ? el('strong', { text: plainName(label) }) : null, label ? ' ' : null, el('code', { text: short(id) }));

function drawFund(w) {
  const payDay = w.payout ? day(w.payout.at) : '';
  $('fund').tHead.rows[0].cells[3].textContent = payDay ? `Gets on ${payDay}` : 'Next payout';
  ui.fundBudget.textContent = w.payout && Number.isFinite(w.payout.budget)
    ? `The ${payDay} payout can spend about ${num(w.payout.budget)} KOIN (our estimate, from what has come into the fund so far this month).` : '';
  if (!w.fund) { ui.fund.replaceChildren(empty(4, 'The Koinos Fund could not be read this time.')); return; }
  if (!w.fund.length) { ui.fund.replaceChildren(empty(4, 'No open proposals right now.')); return; }
  ui.fund.replaceChildren(...w.fund.map((p, i) => {
    const url = voteUrl(p);
    const gets = !w.payout ? el('span', { class: 'hint', text: '?' })
      : !p.plan ? el('span', { class: 'hint', text: 'Not running then' })
        : el('span', {}, el('strong', { text: num(p.plan.gets) }), el('br'), el('span', { class: 'hint', text: PLAN_WORDS[p.plan.kind] || '' }));
    return el('tr', { 'data-id': String(p.id) },
      el('td', {},
        el('details', {}, el('summary', {}, el('span', { class: 'hint', text: `${i + 1}. ` }), el('strong', { text: p.title || 'Untitled' }),
          p.isNew ? el('span', { class: 'pill', text: ' New' }) : null, p.status === 'upcoming' ? el('span', { class: 'hint', text: ' (starts later)' }) : null),
        el('p', { class: 'hint', text: p.desc || '' }),
        el('p', { class: 'hint', text: `Runs ${p.start ? month(p.start) : '?'} to ${p.end ? month(p.end) : '?'}` })),
        p.replacedBy ? el('p', { class: 'hint', text: `Replaced by proposal #${num(p.replacedBy)}: its author asks voters to move their votes there.` }) : null,
        url ? el('a', { class: 'button secondary', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Vote' }) : null),
      el('td', { text: num(p.votes) }), el('td', { text: num(p.koinMonth) }), el('td', {}, gets));
  }));
}

function drawBusy(w) {
  ui.busy.replaceChildren(...(w.busiest.length ? w.busiest.map((r, i) => el('tr', {}, el('td', { text: String(i + 1) }), el('td', {}, who(r.id, r.label)), el('td', { text: num(r.n) })))
    : [empty(3, 'No calls in this window.')]));
}

function drawKoindx(k, verified, pairs, wait) {
  if (!k) {
    ui.koindxSum.textContent = wait ? wait.text : 'KoinDX needs two daily readings to show a week. Check back tomorrow.';
    ui.koindx.replaceChildren();
    $('koindx').hidden = true;
    return;
  }
  $('koindx').hidden = false;
  // Only a pair whose two tokens we know, held against a list that loaded, can be called "not on the list".
  const checked = (r) => Boolean(verified) && (Object.hasOwn(pairs ?? {}, r.id) || Boolean(r.t0 && r.t1));
  ui.koindxSum.textContent = `${usd(k.vol)} traded on KoinDX by its own count, ${day(k.from)} to ${day(k.to)}.${k.stale ? ' This is more than 3 days old.' : ''} Totals come from KoinDX's own pair list; swap buttons open A Few Pools, only for tokens on our verified list.${DOLLARS_OK ? '' : ` These dollar figures are KoinDX's, so treat them as a rough size. ${NO_DOLLARS_WHY}`}`;
  ui.koindx.replaceChildren(...(k.rows.length ? k.rows.slice(0, 5).map((r, i) => {
    const pair = verifiedPair(r, verified, pairs);
    const href = pair ? afpSwap(pair[0], pair[1]) : '';
    return el('tr', {}, el('td', { text: String(i + 1) }), el('td', {}, el('strong', { text: pair ? pair.join('/') : r.name }), /[?&]from=/.test(href) ? null : el('span', { class: 'hint', text: pair ? ' (not traded on A Few Pools)' : checked(r) ? ' (not on the verified list)' : ' (could not be checked)' })), el('td', { text: usd(r.vol) }),
      el('td', { text: usd(r.usd) }), el('td', {}, /[?&]from=/.test(href) ? el('a', { class: 'button secondary', href, target: '_blank', rel: 'noopener noreferrer', text: 'Swap' }) : null));
  }) : [empty(5, 'No trades in this window.')]));
}

function drawNew(w, list) {
  const items = list && Array.isArray(list.items) && Number.isFinite(list.asOf) ? pickItems(list, { hours: 168 }) : null; // the same 7 days its page shows
  const count = countKinds(foldUpgrades(items ?? [])); // counted like the page it links to: repeats of one day are one
  const n = (k) => count[k];
  ui.newSum.replaceChildren(items
    ? `${plural(n('token'), 'new token')}, ${plural(n('contract'), 'new contract')} and ${plural(n('upgrade'), 'upgrade')} this week. `
    : 'The list of new contracts did not load. ',
  el('a', { href: '../new-on-koinos/?hours=168', text: 'See them on New on Koinos' }), '.');
  ui.system.replaceChildren(...w.system.map((e) => el('li', {},
    el('strong', { text: 'System change: ' }),
    e.op === 'set_system_contract' ? (e.on ? 'made a system contract' : 'no longer a system contract') : 'a system call now points to',
    ' ', e.target ? who(e.target, e.label) : 'the Koinos system', ` (${when(e.at)})`)));
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function load() {
  let data;
  try {
    data = await getJson('data/week.json');
    if (validateWeek(data).length) throw new Error('damaged');
  } catch {
    lost();
    return;
  }
  let w;
  try { w = summarizeWeek(data, Date.now()); } catch { w = undefined; }
  if (w === undefined) {
    lost();
    return;
  }
  if (!w) {
    ui.status.textContent = 'No numbers yet: the first week is still being read. Check back tomorrow.';
    ui.status.className = 'result';
    return;
  }
  const top = w.busiest[0];
  const next = w.fund && w.fund[0];
  report(ui.summary, {
    items: [
      { value: num(w.tx), label: 'transactions' },
      { value: num(w.wallets), label: 'active wallets' },
      { value: w.fund ? String(w.fund.length) : 'Not read yet', label: 'open fund proposals' },
      { value: w.koindx ? usd(w.koindx.vol) : (w.koindxWait ? w.koindxWait.short : 'Soon'), label: DOLLARS_OK ? 'traded on KoinDX' : 'traded, by KoinDX\'s count' },
    ],
    says: [`${num(w.wallets)} wallet${w.wallets === 1 ? '' : 's'} sent ${num(w.tx)} transaction${w.tx === 1 ? '' : 's'}.`, w.peak ? `That is about ${num(w.perDay)} a day; the busiest day was ${dayOf(w.peak.day)}, with ${num(w.peak.tx)}.` : '', top ? `The busiest contract was ${top.label ? plainName(top.label) : short(top.id)}.` : '', next ? `"${next.title || 'Untitled'}" has the most Koinos Fund votes.` : ''].filter(Boolean).join(' '),
    mood: 'info',
  });
  ui.status.textContent = `${dayOf(w.from)} to ${when(w.to)} (up to block ${num(data.cursor)}).${w.stale ? ` These numbers are old: last read ${ageWords(w.to)}.` : ''}`;
  ui.status.className = w.stale ? 'result bad' : 'result';
  $('week').hidden = false;
  drawFund(w);
  drawBusy(w);
  let verified = null;
  let pairs = null;
  try {
    const tl = await getJson('../token-list/mainnet.json');
    verified = new Map((tl.tokens || []).filter((t) => t && typeof t.symbol === 'string' && typeof t.address === 'string').map((t) => [t.address, t.symbol]));
    pairs = (await getJson('../known-contracts/koindx-pairs.json')).pairs;
  } catch { /* no swap buttons */ }
  drawKoindx(w.koindx, verified, pairs, w.koindxWait);
  let list = null;
  try { list = await getJson('../new-on-koinos/new.json'); } catch { /* counts say it did not load */ }
  drawNew(w, list);
  for (const body of [ui.fund]) labelCells(body);
}

load();
