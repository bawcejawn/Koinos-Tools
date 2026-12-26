// The swap and quote page. Read only: it never asks for a key or a wallet and never swaps.
// Everything from the chain or the person is shown with textContent, never as HTML.

import {
  DEMO_TOKENS, MAINNET, bestRoute, buildQuote, demoVenues, describeRoutes, findPaths, formatAmount, formatBps,
  headHeight, koindxAmountOut, loadVenues, parseAmount, priceWarning, rpc, sides, validateQuote, venueName,
} from '../lib/tools/swap-quote/src/index.js';
import { isNetworkError, plainError } from '../assets/errors.js';
import { afpUrl } from '../assets/viewer.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const el = {
  demo: $('mode-demo'), live: $('mode-live'), note: $('mode-note'), from: $('from'), to: $('to'), amount: $('amount'),
  slippage: $('slippage'), books: $('books'), go: $('go'), status: $('status'), answer: $('answer'), headline: $('headline'),
  facts: $('facts'), routes: $('routes'), others: $('others'), json: $('json'), market: $('market'), marketNote: $('market-note'),
  venues: $('venues'),
};
const LIVE_TTL_MS = 30_000;
const state = { mode: 'live', live: null, busy: false, shown: 0 }; // shown: number of the quote on screen

function text(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function say(message, kind = '') {
  el.status.replaceChildren(text('span', message, kind));
}

function fillTokens(tokens, toIndex) {
  for (const [select, pick] of [[el.from, 0], [el.to, toIndex]]) {
    select.replaceChildren(...tokens.map((t) => {
      const o = text('option', t.symbol);
      o.value = t.address;
      return o;
    }));
    select.value = tokens[pick].address;
  }
  if (el.from.value === el.to.value) el.to.value = tokens.find((t) => t.address !== el.from.value).address;
}

function setMode(mode) {
  state.mode = mode;
  el.demo.setAttribute('aria-selected', String(mode === 'demo'));
  el.live.setAttribute('aria-selected', String(mode === 'live'));
  el.answer.hidden = true;
  el.market.hidden = true;
  state.shown++;
  say('');
  if (mode === 'demo') {
    el.note.textContent = 'Practice: made-up pools and an order book, so you can see how routing works. These are not real prices. Press Real prices when you want to swap.';
    fillTokens(DEMO_TOKENS, 1); // KOIN to USDT
    showMarket(demoVenues(), Object.fromEntries(DEMO_TOKENS.map((t) => [t.address, t])), 'Made-up numbers for the demo.');
  } else {
    el.note.textContent = 'Real prices on Koinos mainnet: A Few Pools and KoinDX pools. Order books count only if you tick them under More choices.';
    fillTokens(MAINNET.tokens, 2); // KOIN to vUSDT
  }
}

async function liveMarket() {
  if (state.live && Date.now() - state.live.at < LIVE_TTL_MS) return state.live;
  const call = rpc([...MAINNET.nodes]);
  const [loaded, height] = await Promise.all([loadVenues(call, MAINNET, MAINNET.tokens.map((t) => t.address)), headHeight(call)]);
  state.live = { ...loaded, call, height, at: Date.now() };
  return state.live;
}

function showMarket(venues, tokens, note) {
  const sym = (a) => tokens[a]?.symbol || '?';
  const dec = (a) => tokens[a]?.decimals ?? 8;
  el.venues.replaceChildren(...venues.map((v) => {
    const tr = document.createElement('tr');
    if (v.kind === 'orderbook') {
      tr.append(text('td', venueName(v.venue)), text('td', `${sym(v.base)}/${sym(v.quote)}`),
        text('td', `${v.asks.length} sell order(s), ${v.bids.length} buy order(s)`));
    } else {
      tr.append(text('td', `${venueName(v.venue)} (${(v.feeBps / 100).toFixed(2)}% fee)`), text('td', `${sym(v.tokenA)}/${sym(v.tokenB)}`),
        text('td', `${formatAmount(v.reserveA, dec(v.tokenA), 2)} ${sym(v.tokenA)} + ${formatAmount(v.reserveB, dec(v.tokenB), 2)} ${sym(v.tokenB)}`));
    }
    return tr;
  }));
  el.marketNote.textContent = note;
  el.market.hidden = venues.length === 0;
}

async function quote() {
  if (state.busy) return;
  state.busy = true;
  el.go.disabled = true;
  el.answer.hidden = true;
  try {
    let venues;
    let tokens;
    let height = null;
    let live = null;
    if (state.mode === 'live') {
      say('Reading pools and order books from Koinos mainnet…');
      live = await liveMarket();
      ({ venues, tokens, height } = live);
      showMarket(venues, tokens, `Read from Koinos mainnet at block ${height}.${live.problems.length ? ` Could not read: ${live.problems.join('; ')}` : ''}`);
    } else {
      venues = demoVenues();
      tokens = Object.fromEntries(DEMO_TOKENS.map((t) => [t.address, t]));
    }
    const from = el.from.value;
    const to = el.to.value;
    if (from === to) throw new RangeError('pick two different tokens');
    if (!tokens[from] || !tokens[to]) throw new Error('could not read one of these tokens from the chain; try again in a minute');
    const amount = parseAmount(el.amount.value, tokens[from].decimals);
    const includeEstimates = el.books.checked;
    const best = bestRoute(venues, from, to, amount, { includeEstimates });
    // Nothing for this amount, but one whole token would swap: the amount is too small, not the pools empty.
    const one = 10n ** BigInt(tokens[from].decimals);
    if (!best && amount < one && bestRoute(venues, from, to, one, { includeEstimates })) throw new RangeError(`that amount is too small to get any ${tokens[to].symbol} back. Type a bigger one`);
    if (!best) throw new RangeError(`no pool${includeEstimates ? ' or order book' : ''} can swap that right now`);
    const slippageBps = Number(el.slippage.value);
    // Stamped with when the chain was read (live data may be up to 30 seconds old), not with now.
    const readAt = live ? new Date(live.at) : new Date();
    const q = buildQuote(best, { tokenIn: tokens[from], tokenOut: tokens[to], network: state.mode === 'live' ? 'mainnet' : 'demo', slippageBps, blockHeight: height, readAt });
    const problems = validateQuote(q);
    if (problems.length) throw new Error(`the quote failed its own check: ${problems[0]}`);
    const number = ++state.shown;
    render(best, q, venues, tokens, includeEstimates);
    // Next to the answer, never only in the folded list: a pool that did not answer may have paid more.
    $('unread').hidden = !live?.problems.length;
    $('unread').textContent = live?.problems.length ? `Could not read: ${live.problems.join('; ')}. One of these may pay more, so try again in a minute.` : '';
    say(state.mode === 'live' ? 'Done. Prices change all the time: a real wallet gets a fresh quote right before you swap.' : 'Done (demo numbers).', 'ok');
    if (live) checkAgainstKoindx(best, live, number).catch(() => {});
  } catch (e) {
    // A node that answers with an HTTP error is a busy or broken node: same advice as no answer.
    const down = isNetworkError(e) || /HTTP \d{3}/.test(String(e?.message));
    say(down ? 'The Koinos nodes did not answer. Try again in a minute. Your amount is fine.' : plainError(e, 'Could not get a quote: '), 'bad');
  } finally {
    state.busy = false;
    el.go.disabled = false;
  }
}

function render(best, q, venues, tokens, includeEstimates) {
  const out = tokens[best.tokenOut];
  const inn = tokens[best.tokenIn];
  el.headline.classList.add('answer-big');
  el.headline.replaceChildren(text('strong', `You get about ${formatAmount(best.amountOut, out.decimals)} ${out.symbol}`),
    document.createTextNode(` for ${formatAmount(best.amountIn, inn.decimals, inn.decimals)} ${inn.symbol}.`));
  el.facts.replaceChildren(
    text('li', `At least ${formatAmount(BigInt(q.minAmountOut), out.decimals)} ${out.symbol}, or the swap is refused (you allowed ${formatBps(q.slippageBps)}).`),
    impactLine(best.priceImpactBps),
    text('li', best.exact ? 'Exact: worked out with the same math the pools use.' : 'Estimate: it uses an order book, whose exact rounding and fees are not published.'),
  );
  const routes = describeRoutes(best, tokens);
  el.routes.replaceChildren(...routes.map((r, i) => {
    const box = document.createElement('div');
    box.append(text('h3', routes.length > 1 ? `Part ${i + 1}: ${r.share}% of your amount` : 'Steps'));
    const ol = document.createElement('ol');
    ol.append(...r.steps.map((s) => text('li', s)));
    box.append(ol);
    return box;
  }));
  // Each other way on its own: every path, alone and unsplit.
  const usable = venues.filter((v) => includeEstimates || v.kind !== 'orderbook');
  const rows = findPaths(usable, best.tokenIn, best.tokenOut, 3).map((path) => {
    const only = usable.filter((v) => path.some((s) => s.id === v.id));
    const r = bestRoute(only, best.tokenIn, best.tokenOut, best.amountIn, { includeEstimates, maxSplits: 1, maxHops: path.length });
    const label = path.map((s) => `${tokens[s.tokenIn]?.symbol}→${tokens[s.tokenOut]?.symbol} on ${venueName(only.find((v) => v.id === s.id).venue)}`).join(', then ');
    return { label, out: r ? r.amountOut : null };
  }).sort((a, b) => (a.out === null ? 1 : b.out === null ? -1 : a.out > b.out ? -1 : 1)).slice(0, 8);
  el.others.replaceChildren(...rows.map((row) => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.label), text('td', row.out === null ? 'cannot fill it' : `${formatAmount(row.out, out.decimals)} ${out.symbol}`));
    return tr;
  }));
  document.getElementById('swap-now').replaceChildren();
  if (state.mode === 'live') {
    // A Few Pools first: the same swap, filled in, on A Few Pools (a link; nothing is sent from here).
    const link = document.createElement('a');
    link.className = 'button';
    link.rel = 'noopener';
    link.target = '_blank';
    link.href = afpUrl('swap.html', { from: best.tokenIn, to: best.tokenOut, amount: formatAmount(best.amountIn, inn.decimals, inn.decimals).replace(/,/g, '') });
    link.textContent = '🏊 Swap on A Few Pools';
    document.getElementById('swap-now').append(link);
  }
  el.json.textContent = JSON.stringify(q, null, 2);
  el.answer.hidden = false;
}

/** Price impact in plain words (item 94, priceWarning): 5% or more is shown red, with what to do (UX fix 11). */
function impactLine(bps) {
  const w = priceWarning(bps);
  return text('li', w.text, w.level === 'stop' ? 'bad' : w.level === 'ok' ? undefined : 'warn');
}

// Live mode: ask KoinDX's own contract what the first KoinDX step pays, and say whether it agrees.
async function checkAgainstKoindx(best, live, number) {
  const leg = best.routes[0].legs[0];
  if (leg.venue.venue !== 'koindx') return;
  const { reserveIn, reserveOut } = sides(leg.venue, leg.tokenIn);
  const theirs = await koindxAmountOut(live.call, MAINNET.koindx.periphery, leg.amountIn, reserveIn, reserveOut);
  if (number !== state.shown) return; // a newer quote is on screen now
  const li = theirs === leg.amountOut
    ? text('li', 'Checked: KoinDX\'s own contract gives the same amount for the first step (only the first step is checked).', 'ok')
    : text('li', 'Warning: KoinDX\'s own contract gives a different amount for the first step. Do not rely on this quote.', 'bad');
  el.facts.append(li);
}

for (const [tab, mode] of [[el.demo, 'demo'], [el.live, 'live']]) {
  tab.addEventListener('click', () => { setMode(mode); keepInAddress({ mode: mode === 'demo' ? 'demo' : '' }); });
}
el.go.addEventListener('click', quote);
// Upgrade pass: swap what you give and what you get, and quote again if a quote is showing.
$('flip').addEventListener('click', () => {
  const give = el.from.value;
  el.from.value = el.to.value;
  el.to.value = give;
  if (!el.answer.hidden) quote();
});
el.amount.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') quote();
});
setMode(new URLSearchParams(location.search).get('mode') === 'demo' ? 'demo' : 'live');
