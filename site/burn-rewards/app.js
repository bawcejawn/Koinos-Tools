// Burn and block reward calculator page. Reads supplies, Proof-of-Burn settings and the newest
// blocks from a public mainnet node (read only), then works out what burning would earn. Everything
// from a node is shown as text (textContent), never as HTML. No wallet, nothing is sent.

import { formatAmount, formatWait, parseAmount } from '../lib/tools/mana-calculator/src/mana.js';
import { DEFAULT_NODES, MAINNET_CHAIN_ID, readBalance, readNetwork } from '../lib/tools/burn-rewards/src/chain.js';
import { DAY_MS, PPM, checkBlocks, compoundedPpm, estimate, formatPpm, fundFromBlocks, longTime, networkNumbers } from '../lib/tools/burn-rewards/src/rewards.js';
import { addressBytes } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { plainError } from '../assets/errors.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const $ = (id) => document.getElementById(id);
let data = null; // what readNetwork read
let net = null; // networkNumbers(data)
let readFailed = false; // the last read of the chain gave nothing
let asks = 0; // only the newest ask may fill the answer
let asked = false; // an answer was asked for while the chain was still being read
let failWords = ''; // and why, in plain words
let nodeUrl = DEFAULT_NODES[0];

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

const koin = (v, digits = 2) => `${formatAmount(v, { digits })} KOIN`;
const vhp = (v, digits = 2) => `${formatAmount(v, { digits })} VHP`;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// "2.5" -> 25000n (ppm). Throws a plain-words Error.
function parseFee(text) {
  const clean = String(text ?? '').trim().replace(/%$/, '').trim() || '0';
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(clean)) throw new Error('Type the pool fee as a number from 0 to 100, like 5.');
  const [w, f = ''] = clean.split('.');
  const ppm = BigInt(w) * 10_000n + BigInt(f.padEnd(4, '0'));
  if (ppm > PPM) throw new Error('A fee can be at most 100%.');
  return ppm;
}

async function readFromNodes() {
  let last;
  for (const url of DEFAULT_NODES) {
    try {
      const d = await readNetwork(url);
      if (!isMainnetChainId(d.chainId)) throw Object.assign(new Error('that node is not Koinos mainnet'), { kind: 'chain' });
      nodeUrl = url;
      return d;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

function showNetwork() {
  const box = $('network');
  box.replaceChildren();
  const body = $('producers');
  body.replaceChildren();
  if (!net) return;
  const above = net.burnedPpm > net.targetBurnPpm;
  box.className = 'answer good';
  box.append(
    el('p', {}, el('strong', { text: `Producers earn about ${formatPpm(net.yieldPpm)} a year on their VHP right now.` })),
    el('p', { text: `Every block (one every ${Number(data.params.blockIntervalMs) / 1000} seconds) makes ${koin(net.newPerBlock, 4)} of new KOIN: `
      + (net.fund ? `${koin(net.producerPerBlock, 4)} to its producer and ${koin(net.fundPerBlock, 4)} to the Koinos Fund.` : 'all of it to its producer.') }),
    el('p', { text: `The producer also gets ${vhp(net.vhpBackPerBlock, 4)} of its VHP turned back into KOIN with every block it makes.` }),
    el('p', { text: `${formatPpm(net.burnedPpm)} of all KOIN is burned as VHP (the target is ${formatPpm(net.targetBurnPpm)}). `
      + (above ? 'That is above the target, so each VHP earns a little less.' : 'That is below the target, so each VHP earns a little more.') }),
    el('p', { class: 'hint', text: `New KOIN a year: about ${formatPpm(compoundedPpm(data.params.inflationRate, net.blocksPerYear))} of all KOIN and VHP. `
      + `Producing VHP: ${vhp(net.producingVhp, 0)} held by the ${data.producers.length} producers of the newest ${data.blocks.length} blocks `
      + `(block ${data.headHeight.toLocaleString()}). All VHP: ${vhp(data.vhpSupply, 0)}.` }),
  );
  for (const p of data.producers) {
    body.append(el('tr', {}, el('td', { text: short(p.address), title: p.address }), el('td', { text: p.blocks.toLocaleString() }), el('td', { text: formatAmount(p.vhp, { digits: 0 }) })));
  }
  const check = checkBlocks(net, data.blocks);
  const ok = check.checked > 0 && check.matched >= Math.ceil(check.checked * 0.9);
  $('check').className = ok ? 'hint' : 'answer unsure'; // a warning about every number above is never folded away
  $('check').textContent = check.checked
    ? `${ok ? 'Checked' : 'Warning'}: ${check.matched} of ${check.checked} of the newest blocks paid their producer what this math says (within 1%).`
      + (ok ? '' : ' The chain may have changed its rules: treat these numbers as rough.')
    : 'Could not check the math: none of the newest blocks minted KOIN.';
}

async function load() {
  const button = $('refresh');
  button.disabled = $('again').disabled = true;
  $('network').replaceChildren(el('p', { class: 'hint', text: 'Reading the chain...' }));
  readFailed = false;
  $('status').className = 'result';
  $('status').textContent = '';
  try {
    data = await readFromNodes();
    net = networkNumbers({ ...data, fund: fundFromBlocks(data.blocks) ?? data.fund });
    showNetwork();
    if (asked || (!$('mine').childElementCount && ($('burn').value.trim() || $('who').value.trim()))) await work(); // the answer for the amount in the box, unasked
  } catch (e) {
    data = null;
    net = null;
    readFailed = true;
    asks++; // an answer still on its way has no numbers to stand on
    $('check').className = 'hint';
    $('check').textContent = '';
    // What went wrong shows under the button people press, with the button that fixes it; an example stands in for the answer.
    $('mine').replaceChildren();
    $('mine').className = '';
    failWords = plainError(e, 'Could not read the chain: ');
    $('status').className = 'result bad';
    $('status').textContent = failWords;
    $('network').className = '';
    $('network').replaceChildren(el('p', { class: 'hint', text: 'These numbers show once the chain has been read.' }));
  } finally {
    button.disabled = $('again').disabled = false;
    $('again-row').hidden = $('example').hidden = !readFailed;
  }
}

async function work() {
  const ask = ++asks;
  asked = !net && !readFailed;
  const status = $('status');
  const box = $('mine');
  status.className = 'result';
  box.replaceChildren();
  box.className = '';
  if (!net) {
    if (readFailed) status.className = 'result bad';
    status.textContent = readFailed ? failWords : 'Still reading the chain: the answer shows here in a moment.';
    return;
  }
  try {
    const burnText = $('burn').value.trim();
    const burn = burnText ? parseAmount(burnText) : 0n;
    const feePpm = $('how').value === 'pool' ? parseFee($('fee').value) : 0n;
    const address = $('who').value.trim();
    let held = 0n;
    let counted = false;
    if (address) {
      try {
        await addressBytes(address);
      } catch {
        throw new Error('That address has a typo, or is not a Koinos address (they start with 1).');
      }
      status.textContent = 'Reading your VHP...';
      held = await readBalance(nodeUrl, data.addresses.vhp, address);
      if (ask !== asks) return;
      counted = data.producers.some((p) => p.address === address);
      $('mana-link').setAttribute('href', `../mana-calculator/?address=${encodeURIComponent(address)}`);
    }
    if (burn === 0n && held === 0n) throw new Error(address ? 'This address holds no VHP. Type how much KOIN you would burn.' : 'Type how much KOIN you would burn, or paste your address.');
    const e = estimate(net, { vhp: held, burn, counted, feePpm });
    status.textContent = '';
    box.className = 'answer good';
    // (el() leaves out what is null; append() would write the word)
    box.append(...[
      el('p', { class: 'answer-big' }, el('strong', { text: `About ${koin(e.rewardPerDay)} a day at first.` })),
      el('p', { text: `Over a year: about ${koin(e.rewardFirstYear)} if you never burn again, or ${koin(e.rewardPerYear)} (${formatPpm(e.yieldPpm)}) if you keep burning what turns back.` }),
      el('p', { text: `Your burned KOIN comes back slowly: half of it is KOIN again after about ${e.msToHalfBack > 2 * Number(DAY_MS) ? longTime(e.msToHalfBack) : formatWait(e.msToHalfBack)}, unless you burn again. Burned KOIN (called VHP) that makes no blocks never turns back.` }),
      burn ? el('p', { text: `Burning ${koin(burn)} lowers your most Mana by ${formatAmount(burn, { digits: 2 })} Mana. Mana is what pays for sending things.` }) : null,
      $('how').value === 'pool' ? el('p', { text: `This is after the pool's ${formatPpm(feePpm)} fee. Pools may also pay out on their own schedule.` })
        : el('p', { text: 'Your own node also needs a computer running all the time, and some KOIN left unburned for Mana.' }),
      e.blocksPerDay < 1 ? el('p', { text: 'Blocks come at random, so some waits are much longer.' }) : null,
      el('details', {}, el('summary', { text: 'How this is worked out' }),
      el('p', { text: `With ${vhp(e.mine)}${held ? ` (${vhp(held)} you hold${burn ? ` + ${koin(burn)} burned` : ''})` : ''} you would hold ${formatPpm(e.sharePpm, 4)} of the VHP making blocks.` }),
      el('p', { text: e.blocksPerDay >= 1
        ? `You would make about ${e.blocksPerDay.toFixed(1)} blocks a day: one every ${formatWait(e.msBetweenBlocks)} on average.`
        : `You would make a block about every ${formatWait(e.msBetweenBlocks)} on average.` }),
      el('p', { text: 'VHP is what KOIN becomes when you burn it. Each block you make turns some of it back into KOIN.' })),
      el('p', { class: 'hint', text: 'An estimate from today\'s numbers. It changes as others burn, and when the chain\'s settings change.' }),
    ].filter(Boolean));
  } catch (err) {
    if (ask !== asks) return;
    box.className = '';
    status.className = 'result bad';
    status.textContent = err.kind ? `Could not read the chain: ${err.message}. Try again in a minute.` : err.message;
  }
}

$('calc').addEventListener('submit', (e) => {
  e.preventDefault();
  work();
});
// A connected wallet fills the address in the folded part: open it, so nobody wonders why VHP was added.
for (const type of ['input', 'change']) $('who').addEventListener(type, () => { if ($('who').value.trim()) $('more-choices').open = true; });
for (const id of ['refresh', 'again']) $(id).addEventListener('click', () => load());
// Quick amounts: fill the box and work it out at once.
for (const b of document.querySelectorAll('[data-burn]')) {
  b.addEventListener('click', () => { $('burn').value = b.dataset.burn; work(); });
}
load();
