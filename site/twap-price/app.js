// The Open Price Feed page: a demo pool that runs in the browser, and a read-only check of a real feed.
// Nothing here signs or sends anything. Everything from the chain or the person is shown with textContent.

import { SimPool, attackStory, seededRandom } from '../lib/tools/twap-price/src/simulate.js';
import { deviationBps, q64ToDecimal, q64ToSignificant, MIN_WINDOW_S } from '../lib/tools/twap-price/src/twap.js';
import { KNOWN_FEEDS, findFeed } from '../lib/tools/twap-price/src/sources.js';
import { isNetworkError, OFFLINE } from '../assets/errors.js';
import { addTokenPicker } from '../assets/token-picker.js';

const $ = (id) => document.getElementById(id);
const E8 = 10n ** 8n;
const WINDOW_S = 1800;
const START = { reserveA: 1_000_000n * E8, reserveB: 100_000n * E8 }; // 1 DEMO = 0.10 USD

// ---------- demo mode ----------

const demo = { pool: null, points: [], rnd: null, got: 0n, note: '' };

const usd = (q) => `$${q64ToDecimal(q, 8, 8, 4)}`;
const pct = (bps) => `${bps >= 0 ? '+' : ''}${(bps / 100).toFixed(1)}%`;
// Within 2% of the average counts as the same price: normal trading moves it that much.
function priceVerdict(gapBps, seconds) {
  if (gapBps === null) return { level: 'unsure', lines: ['There is no price to compare yet.', 'This pool was empty for some or all of the time.'] };
  const off = `${(Math.abs(gapBps) / 100).toFixed(1)}%`;
  const short = seconds < 1800 ? ' This was a short check. Before you act on the price, check again over 30 minutes.' : '';
  // Not green: the average starts when the button is pressed, so a push from before that is in both numbers.
  if (Math.abs(gapBps) <= 200) return { level: '', lines: [`The price held steady while we watched (${off} from its average).`, `A big trade from just before you pressed the button would not show here.${short}`] };
  return { level: 'danger', lines: [`Wait: the price right now is ${off} ${gapBps > 0 ? 'above' : 'below'} its average.`, `Someone may have just made a big trade. It often moves back, so check again in a while.${short}`] };
}
const elapsed = () => Number(demo.pool.nowS - BigInt(demo.pool.history[0].time_s)) - demo.warmS;

function mark() {
  demo.points.push({ t: elapsed(), spot: demo.pool.spot(), twap: demo.pool.twap(WINDOW_S) });
  if (demo.points.length > 400) demo.points.shift();
}

function resetDemo() {
  demo.pool = new SimPool(START);
  demo.warmS = WINDOW_S; // the pool already had a quiet 30 minutes, so the 30-minute average is really that
  demo.pool.wait(WINDOW_S);
  demo.before = null;
  demo.points = [];
  demo.rnd = seededRandom(7);
  demo.got = 0n;
  demo.note = 'Start with "Normal trading", then try a big sell.';
  mark();
  draw();
}

function calm(minutes) {
  for (let i = 0; i < minutes; i++) {
    const sellA = demo.rnd() < 0.5;
    const reserve = sellA ? demo.pool.reserveA : demo.pool.reserveB;
    demo.pool.swap(sellA, (reserve * BigInt(1 + Math.floor(demo.rnd() * 20))) / 10000n);
    demo.pool.wait(60);
    mark();
  }
}

const actions = {
  'demo-calm': () => {
    calm(10);
    demo.note = 'Small trades: both prices move together.';
  },
  'demo-dump': () => {
    demo.before ??= { twap: demo.pool.twap(WINDOW_S), at: elapsed() };
    demo.got += demo.pool.swap(true, demo.pool.reserveA / 2n);
    demo.pool.wait(3); // one block
    mark();
    demo.note = 'Someone sold a huge amount. The price right now crashed; the 30-minute average hardly moved. Now buy it back, or wait to see what holding the price down does.';
  },
  'demo-wait': () => {
    demo.pool.wait(60);
    mark();
    demo.note = demo.got > 0n
      ? 'Holding the price down: every minute pulls the average a little further. Holding it for long costs the attacker real money, because others buy the cheap tokens.'
      : 'Time passes; no trades.';
  },
  'demo-buyback': () => {
    if (demo.got === 0n) {
      demo.note = 'Nothing to buy back yet: press "Big sell" first.';
      return;
    }
    demo.pool.swap(false, demo.got);
    demo.got = 0n;
    demo.pool.wait(3);
    mark();
    const move = deviationBps(demo.pool.twap(WINDOW_S), demo.before.twap);
    const held = Math.max(1, Math.round((elapsed() - demo.before.at) / 60));
    demo.before = null;
    demo.note = Math.abs(move) < 500
      ? `Bought back. The price right now is normal again, and the average only moved ${pct(move)}. A contract that used the average was hardly fooled.`
      : `Bought back. Holding the price down for ${held} minutes moved the average ${pct(move)}. That is why a long average matters: holding a price that long costs the attacker real money.`;
  },
  'demo-story': () => {
    const story = attackStory();
    demo.pool = story.pool;
    demo.points = story.points.slice(-400);
    demo.got = 0n;
    demo.before = null;
    demo.warmS = 0;
    demo.rnd = seededRandom(11);
    const spotMove = deviationBps(story.during.spot, story.before.spot);
    const twapMove = deviationBps(story.during.twap, story.before.twap);
    demo.note = `In the story, a 12-second push moved the price right now ${pct(spotMove)}, but the average only ${pct(twapMove)}.`;
  },
  'demo-reset': resetDemo,
};

for (const [id, run] of Object.entries(actions)) {
  $(id).addEventListener('click', () => {
    try {
      run();
    } catch (error) {
      demo.note = `That trade doesn't fit this pool (${error.message}). Press "Start over".`;
    }
    draw();
  });
}

const SVG = 'http://www.w3.org/2000/svg';
function line(points, color) {
  const el = document.createElementNS(SVG, 'polyline');
  el.setAttribute('points', points);
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', color);
  el.setAttribute('stroke-width', '2');
  return el;
}

function draw() {
  const last = demo.points[demo.points.length - 1];
  const spot = demo.pool.spot(), twap = demo.pool.twap(WINDOW_S);
  $('demo-spot').textContent = usd(spot);
  $('demo-twap').textContent = usd(twap);
  $('demo-gap').textContent = twap > 0n ? `right now is ${pct(deviationBps(spot, twap))} from the average` : '–';
  $('demo-clock').textContent = `${Math.floor(elapsed() / 60)} min ${elapsed() % 60} s`;
  $('demo-note').textContent = demo.note;

  const chart = $('demo-chart');
  chart.replaceChildren();
  const nums = demo.points.map((p) => ({ t: p.t, spot: Number(q64ToDecimal(p.spot, 8, 8, 8)), twap: Number(q64ToDecimal(p.twap, 8, 8, 8)) }));
  if (nums.length < 2 || !last) return;
  const t0 = nums[0].t, t1 = Math.max(nums[nums.length - 1].t, t0 + 1);
  const values = nums.flatMap((p) => [p.spot, p.twap]);
  const lo = Math.min(...values) * 0.95, hi = Math.max(...values) * 1.05;
  const x = (t) => (((t - t0) / (t1 - t0)) * 580 + 10).toFixed(1);
  const y = (v) => (190 - ((v - lo) / (hi - lo || 1)) * 180).toFixed(1);
  chart.append(
    line(nums.map((p) => `${x(p.t)},${y(p.spot)}`).join(' '), '#2563eb'),
    line(nums.map((p) => `${x(p.t)},${y(p.twap)}`).join(' '), '#16a34a'),
  );
}

resetDemo();
actions['demo-story'](); // an attack already played, so the picture says something at once
draw();

// ---------- measure a real pool (read only) ----------
// koilib and the readers load on first use, so the demo works even if koilib fails to load.

const OTHER = 'other';
let busy = false;

function say(text, kind = '') {
  const span = document.createElement('span');
  if (kind) span.className = kind;
  span.textContent = text;
  $('status').replaceChildren(span);
}

// The pool list: known pools first, "Another price feed" last. Labels are fixed text from sources.js.
for (const feed of KNOWN_FEEDS) $('source').append(new Option(feed.label, feed.id));
$('source').append(new Option('Another price feed (advanced)…', OTHER));
$('source').value = KNOWN_FEEDS[0].id;

$('source').addEventListener('change', () => {
  if ($('source').value === OTHER) $('advanced').open = true;
});
// Opening "advanced" or typing in it means: measure what is typed there, not a pool from the list.
$('advanced').addEventListener('toggle', () => {
  if ($('advanced').open) $('source').value = OTHER;
});
for (const id of ['token-a', 'token-b']) addTokenPicker($(id));
for (const id of ['feed', 'token-a', 'token-b', 'custom-url']) $(id).addEventListener('input', () => { $('source').value = OTHER; });
$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
});

const short = (address) => `${address.slice(0, 5)}…${address.slice(-4)}`;

// Decimals and symbol from the token contract itself. The symbol is someone else's text: kept short, shown as text.
async function tokenInfo(Contract, utils, provider, address) {
  const token = new Contract({ id: address, abi: utils.tokenAbi, provider }).functions;
  const [d, sym] = await Promise.all([token.decimals().catch(() => null), token.symbol().catch(() => null)]);
  const decimals = Number(d?.result?.value);
  const symbol = String(sym?.result?.value ?? '').replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 12);
  return {
    decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 8,
    known: Number.isInteger(decimals) && decimals >= 0 && decimals <= 36,
    symbol: symbol ? `${symbol} (${short(address)})` : short(address),
  };
}

// What to measure: a known pool, or the typed-in feed under "advanced".
async function pickSource(lib) {
  const known = findFeed($('source').value);
  if (known) {
    return {
      url: lib.NETWORKS[known.network].rpc[0], kind: known.kind, contract: known.contract,
      base: { address: known.base.address, symbol: known.base.symbol, decimals: known.base.decimals, known: true },
      quote: { address: known.quote.address, symbol: known.quote.symbol, decimals: known.quote.decimals, known: true },
    };
  }
  const choice = $('network').value;
  const url = choice === 'custom' ? lib.parseNodeUrl($('custom-url').value) : lib.NETWORKS[choice]?.rpc[0];
  if (!url) throw new Error('pick a network');
  return {
    url,
    kind: $('kind').value === 'a-few-pools' ? 'a-few-pools' : 'standard',
    contract: lib.assertAddress($('feed').value, 'contract address'),
    base: { address: lib.assertAddress($('token-a').value, 'token to price') },
    quote: { address: lib.assertAddress($('token-b').value, '"priced in" token') },
  };
}

const amount = (raw, decimals) => q64ToDecimal(BigInt(raw) << 64n, 0, decimals, Math.min(decimals, 4));

$('measure').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('measure').disabled = true;
  $('live').hidden = $('live-verdict').hidden = true;
  try {
    const [{ TimeoutProvider }, { parseNodeUrl, NETWORKS }, { assertAddress, measureTwap, priceOf }, { Contract, utils }] = await Promise.all([
      import('../lib/tools/koilib-fixes/src/index.js'),
      import('../lib/tools/allowances/src/allowances.js'),
      import('../lib/tools/twap-price/src/read.js'),
      import('koilib'),
    ]);
    const src = await pickSource({ parseNodeUrl, NETWORKS, assertAddress });
    const windowS = Math.max(MIN_WINDOW_S, Number($('window').value) || MIN_WINDOW_S);
    const provider = new TimeoutProvider([src.url]);
    say('Reading the pool…');
    const r = await measureTwap(provider, src.contract, src.base.address, src.quote.address, {
      windowS,
      kind: src.kind,
      onWait: (left) => say(`First reading done. Second reading in about ${left} seconds. Keep this page open.`),
    });
    for (const t of [src.base, src.quote]) {
      if (!t.known) Object.assign(t, await tokenInfo(Contract, utils, provider, t.address));
    }
    const p = priceOf(r, src.base.address);
    const show = (q) => `${q64ToSignificant(q, src.base.decimals, src.quote.decimals, 6)} ${src.quote.symbol}`;
    $('live-head').textContent = `Price of 1 ${src.base.symbol}`;
    $('live-spot').textContent = p.spot > 0n ? show(p.spot) : 'no price (the pool is empty)';
    $('live-twap').textContent = p.average > 0n ? show(p.average) : 'none yet (the pool was empty for this whole time)';
    $('live-gap').textContent = p.average > 0n && p.spot > 0n ? `right now is ${pct(deviationBps(p.spot, p.average))} from the average` : '–';
    $('live-window').textContent = `${Math.round(r.seconds / 60) || 1} min (${r.seconds} s, by the chain's clock)`;
    $('live-reserves').textContent = `${amount(p.baseReserve, src.base.decimals)} ${src.base.symbol} and ${amount(p.quoteReserve, src.quote.decimals)} ${src.quote.symbol}`;
    const gap = p.average > 0n && p.spot > 0n ? deviationBps(p.spot, p.average) : null;
    const verdict = priceVerdict(gap, r.seconds);
    $('live-verdict').className = `answer ${verdict.level}`.trim();
    $('live-verdict').replaceChildren(...verdict.lines.map((text, i) => {
      const line = document.createElement(i ? 'p' : 'strong');
      line.textContent = text;
      if (i) return line;
      const big = document.createElement('p');
      big.className = 'answer-big';
      big.append(line);
      return big;
    }));
    $('live-verdict').hidden = false;
    $('live').hidden = false;
    const guessed = src.base.known === false || src.quote.known === false ? ' A token did not say its decimals, so 8 was assumed.' : '';
    say(`Done.${guessed} A short wait or a small pool is easy to push: trust long averages in pools with plenty of money.`, guessed ? '' : 'ok');
  } catch (error) {
    if (isNetworkError(error)) { say(OFFLINE, 'bad'); return; } // (finally still runs)
    const plain = error?.code === 'not-started'
      ? 'this pool has had no trade or deposit yet, so it has no average price yet'
      : error?.message ?? error;
    say(`Could not measure: ${plain}. Nothing was sent.`, 'bad');
  } finally {
    busy = false;
    $('measure').disabled = false;
  }
});
