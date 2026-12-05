// The Open Price Feed page: a demo pool that runs in the browser, and a read-only check of a real feed.
// Nothing here signs or sends anything. Everything from the chain or the person is shown with textContent.

import { SimPool, attackStory, seededRandom } from '../lib/tools/twap-price/src/simulate.js';
import { deviationBps, q64ToDecimal, spotQ64, MIN_WINDOW_S } from '../lib/tools/twap-price/src/twap.js';

const $ = (id) => document.getElementById(id);
const E8 = 10n ** 8n;
const WINDOW_S = 1800;
const START = { reserveA: 1_000_000n * E8, reserveB: 100_000n * E8 }; // 1 DEMO = 0.10 USD

// ---------- demo mode ----------

const demo = { pool: null, points: [], rnd: null, got: 0n, note: '' };

const usd = (q) => `$${q64ToDecimal(q, 8, 8, 4)}`;
const pct = (bps) => `${bps >= 0 ? '+' : ''}${(bps / 100).toFixed(1)}%`;
const elapsed = () => Number(demo.pool.nowS - BigInt(demo.pool.history[0].time_s));

function mark() {
  demo.points.push({ t: elapsed(), spot: demo.pool.spot(), twap: demo.pool.twap(WINDOW_S) });
  if (demo.points.length > 400) demo.points.shift();
}

function resetDemo() {
  demo.pool = new SimPool(START);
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
    demo.got += demo.pool.swap(true, demo.pool.reserveA / 2n);
    demo.pool.wait(3); // one block
    mark();
    demo.note = 'Someone sold a huge amount. Spot crashed; the 30-minute average hardly moved. Now buy it back, or wait to see what holding the price down does.';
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
    demo.note = 'Bought back. Spot is normal again, and the average barely noticed. A contract that used the average was never fooled.';
  },
  'demo-story': () => {
    const story = attackStory();
    demo.pool = story.pool;
    demo.points = story.points.slice(-400);
    demo.got = 0n;
    demo.rnd = seededRandom(11);
    const spotMove = deviationBps(story.during.spot, story.before.spot);
    const twapMove = deviationBps(story.during.twap, story.before.twap);
    demo.note = `In the story, a 12-second price push moved spot ${pct(spotMove)} but the average only ${pct(twapMove)}.`;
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
  $('demo-gap').textContent = twap > 0n ? `spot is ${pct(deviationBps(spot, twap))} from the average` : '–';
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

// ---------- check a real feed (read only) ----------
// Loaded on first use, so the demo works even if koilib fails to load.

let busy = false;

function say(text, kind = '') {
  const span = document.createElement('span');
  if (kind) span.className = kind;
  span.textContent = text;
  $('status').replaceChildren(span);
}

$('network').addEventListener('change', () => {
  $('custom-row').hidden = $('network').value !== 'custom';
});

async function decimalsOf(Contract, utils, provider, token) {
  try {
    const { result } = await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.decimals();
    const d = Number(result?.value);
    return Number.isInteger(d) && d >= 0 && d <= 36 ? { decimals: d, known: true } : { decimals: 8, known: false };
  } catch {
    return { decimals: 8, known: false };
  }
}

$('measure').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('measure').disabled = true;
  $('live').hidden = true;
  try {
    const [{ TimeoutProvider }, { parseNodeUrl, NETWORKS }, { assertAddress, measureTwap }, { Contract, utils }] = await Promise.all([
      import('../lib/tools/koilib-fixes/src/index.js'),
      import('../lib/tools/allowances/src/allowances.js'),
      import('../lib/tools/twap-price/src/read.js'),
      import('koilib'),
    ]);
    const choice = $('network').value;
    const url = choice === 'custom' ? parseNodeUrl($('custom-url').value) : NETWORKS[choice]?.rpc[0];
    if (!url) throw new Error('pick a network');
    const feed = assertAddress($('feed').value, 'price feed contract');
    const tokenA = assertAddress($('token-a').value, 'token A');
    const tokenB = assertAddress($('token-b').value, 'token B');
    const windowS = Math.max(MIN_WINDOW_S, Number($('window').value) || MIN_WINDOW_S);
    const provider = new TimeoutProvider([url]);
    say('Reading the feed…');
    const r = await measureTwap(provider, feed, tokenA, tokenB, {
      windowS,
      onWait: (left) => say(`First reading done. Second reading in about ${left} s (by the chain's clock). Keep this page open.`),
    });
    // The answer uses the feed's own token order.
    const [decA, decB] = await Promise.all([
      decimalsOf(Contract, utils, provider, r.end.token_a),
      decimalsOf(Contract, utils, provider, r.end.token_b),
    ]);
    const spot = spotQ64(r.end.reserve_a, r.end.reserve_b);
    $('live-head').textContent = `Price of 1 ${r.end.token_a} in ${r.end.token_b}`;
    $('live-spot').textContent = spot > 0n ? q64ToDecimal(spot, decA.decimals, decB.decimals, 8) : 'no price (a side is empty)';
    $('live-twap').textContent = q64ToDecimal(r.a, decA.decimals, decB.decimals, 8);
    $('live-gap').textContent = r.a > 0n && spot > 0n ? `spot is ${pct(deviationBps(spot, r.a))} from the average` : '–';
    $('live-window').textContent = `${r.seconds} s, ending at block time ${new Date(Number(r.end.time_s) * 1000).toISOString()}`;
    // Named by address: the feed's order may differ from the order typed in.
    $('live-reserves').textContent = `${q64ToDecimal(BigInt(r.end.reserve_a) << 64n, 0, decA.decimals, Math.min(decA.decimals, 8))} of ${r.end.token_a}, `
      + `${q64ToDecimal(BigInt(r.end.reserve_b) << 64n, 0, decB.decimals, Math.min(decB.decimals, 8))} of ${r.end.token_b}`;
    $('live').hidden = false;
    const guessed = !decA.known || !decB.known ? ' A token did not say its decimals, so 8 was assumed.' : '';
    say(`Done.${guessed} A short window or a small pool is easy to push: act only on long windows in deep pools.`, guessed ? '' : 'ok');
  } catch (error) {
    say(`Could not measure: ${error?.message ?? error}. Nothing was sent.`, 'bad');
  } finally {
    busy = false;
    $('measure').disabled = false;
  }
});
