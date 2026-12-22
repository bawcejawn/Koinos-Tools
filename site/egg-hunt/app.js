// Easter egg hunt: the page. Finds and owner actions are built here, signed only in the person's own wallet (Kondor or
// Pocket Signer, through site/assets/wallet.js), after a "Check before you sign" box says in plain words what will
// happen; what the wallet signed is checked against what was built before it is sent (tools/egg-hunt/src/send.js).
// This file never sees a private key. Everything from the chain or the person is shown with textContent.
// Only the ABI built into this repo (tools/egg-hunt/src/abi.js) is given to koilib.

import { createReader, formatUnits } from '../lib/tools/kit/src/chain-read.js';
import { isLocalNode } from '../lib/tools/kit/src/link-node.js';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import {
  BASKETS, TEMPLATE_CODE, TEMPLATE_SHA256, describeEggSave, describeFind, describeMove, describeRule, nextReward, plain, readBasket, readEgg,
  readEggForm, readEggs, readFind, readTokenInfo, readTokenMeta, whyNot,
} from '../lib/tools/egg-hunt/src/egg-hunt.js';
import { ADDRESS, EGG_HUNT_ABI, MAINNET_READY, basketUploadKoin, deployBasket, describeError, sendEggAction, sha256Hex } from '../lib/tools/egg-hunt/src/send.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';
import { mountUpgradePanel } from '../assets/upgrade-panel.js';
import { confetti, sound } from '../assets/play.js';
import './practice.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, pending: null, metas: {}, bytecode: null };
const params = new URLSearchParams(location.search);
const wantedEgg = /^\d{1,10}$/.test(params.get('egg') ?? '') ? params.get('egg') : null;

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const kid of kids) if (kid !== null && kid !== undefined) node.append(kid);
  return node;
}

function say(id, text, kind = '') {
  $(id).textContent = text;
  $(id).className = kind ? `result ${kind}` : 'result';
}

const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
};

const LOCKED = ['connect', 'load', 'sign', 'deploy', 'egg-save', 'move', 'network', 'basket', 'wallet'];
function setBusy(busy) {
  state.busy = busy;
  for (const id of LOCKED) $(id).disabled = busy || (id === 'sign' && !state.pending);
  for (const b of document.querySelectorAll('#eggs button')) b.disabled = busy;
}

// ---------- network and basket ----------

if (params.get('network') === 'local' || params.get('rpc')) {
  $('network').value = 'local';
  $('network').closest('details')?.setAttribute('open', '');
}
if (ADDRESS.test(params.get('basket') ?? '')) $('basket').value = params.get('basket');

function pickNetwork() {
  if ($('network').value === 'mainnet') return { key: 'mainnet', rpc: 'https://api.koinos.io', network: 'mainnet', label: 'Koinos mainnet' };
  let rpc = 'http://127.0.0.1:8280';
  const custom = params.get('rpc');
  if (isLocalNode(custom)) { // a stranger's node named in a link is ignored: it is not a local test chain
    const u = new URL(custom);
    rpc = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  }
  return { key: 'local', rpc, network: 'test', label: 'Local test chain' };
}

function chainOf() {
  const net = pickNetwork();
  return {
    net,
    reader: createReader(net.key === 'mainnet' ? { network: 'mainnet' } : { network: 'local', nodes: [net.rpc] }),
    provider: new TimeoutProvider([net.rpc]),
  };
}

function basketAddress(net) {
  const typed = $('basket').value.trim();
  if (typed) {
    if (!ADDRESS.test(typed)) throw new Error('The basket address is not a Koinos address.');
    if (net.key === 'mainnet' && typed !== BASKETS.mainnet) throw new Error('On mainnet this page uses only this site\'s own egg basket, once its audits are done. Another basket: try it on a local test chain (Advanced).');
    return typed;
  }
  const own = net.key === 'mainnet' ? BASKETS.mainnet : null;
  if (!own) throw new Error(net.key === 'mainnet'
    ? 'No egg basket on mainnet yet: the hunt starts once its contract passes its audits. Try it on a local test chain (Advanced).'
    : 'Type the basket\'s address under Advanced (the local test chain has no basket of this site).');
  return own;
}

function showWhere() {
  const net = pickNetwork();
  const strong = el('strong', { text: net.label });
  $('where').replaceChildren('🔌 Runs on ', strong, net.key === 'mainnet' && !BASKETS.mainnet
    ? '. No eggs on mainnet yet: the hunt starts once the egg contract passes its audits. Want to try it now with test coins? Pick Local test chain in step 1.'
    : '.');
}
// The first thing a visitor wants to know: can I play now?
$('egg-open').textContent = BASKETS.mainnet ? 'Real eggs are hiding right now!' : 'The real hunt is not open yet';
$('egg-open-words').textContent = BASKETS.mainnet
  ? 'Look around the site for a small 🥚, or press Show the eggs in step 2 for the clues.'
  : 'No real eggs are hidden yet. When they are, this is how it goes:';
// The real hunt stays folded while there is nothing to find, unless the link asks for it.
$('real').open = Boolean(BASKETS.mainnet) || ['egg', 'basket', 'network', 'rpc', 'owner', 'step', 'steps'].some((k) => params.has(k));
$('network').addEventListener('change', () => { showWhere(); forget(); });
$('basket').addEventListener('change', forget);
showWhere();

async function tokenMeta(reader, token) {
  const key = `${pickNetwork().rpc}|${token}`;
  if (!state.metas[key]) state.metas[key] = await readTokenMeta(reader, token);
  return state.metas[key];
}

// ---------- wallet ----------

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function signerFor(address, basket) {
  const inner = walletSigner(address);
  const abis = { [basket]: JSON.parse(JSON.stringify(EGG_HUNT_ABI)) };
  return {
    getAddress: () => address,
    async signTransaction(tx) {
      try {
        return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(tx)), abis)));
      } catch (e) {
        throw fromWallet(e);
      }
    },
    async sendTransaction() { throw new Error('not used: the page sends the signed transaction itself'); },
  };
}

function fillAccounts() {
  for (const [id, first] of [['wallet', 'Pick your wallet'], ['deploy-account', 'Pick the NEW basket account'], ['deploy-owner', 'Pick the owner wallet']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
    else if (id === 'wallet' && state.accounts.length) select.value = state.accounts[0].address;
  }
}

// The header's Connect wallet presses this button too (assets/wallet.js). Accounts come from kondorAccounts() only.
$('connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('wallet-status', 'No wallet found. Install Kondor (or use Pocket Signer from the Connect wallet menu), reload this page, and try again.', 'bad');
    return;
  }
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Your wallet did not answer. Unlock it, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : []).filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: plain(a.name, 40) }));
    if (!state.accounts.length) throw new Error('Your wallet shared no account.');
    fillAccounts();
    say('wallet-status', `Connected: ${$('wallet').value}`, 'good');
    if ($('eggs').childElementCount) loadEggs();
  } catch (e) {
    say('wallet-status', describeError(e, 'connect'), 'bad');
  }
});
$('wallet').addEventListener('change', forget);

function me() {
  const w = $('wallet').value;
  if (!w || !state.accounts.some((a) => a.address === w)) throw new Error('Connect your wallet first (step 1).');
  return w;
}

// ---------- the check box ----------

function forget() {
  state.pending = null;
  $('review-box').hidden = true;
  $('sign').disabled = true;
}

// Shows what will be signed; Sign then runs `run`. key: what was reviewed, so a change in between is caught.
function review(lines, run, statusId) {
  state.pending = { run, statusId };
  $('review-lines').replaceChildren(...lines.map((l) => el('li', { text: l })));
  $('review-box').hidden = false;
  $('sign').disabled = false;
  say('status', 'Read every line, then press Sign.');
}

const STEPS = {
  check: 'Checking the network, the basket and the egg…',
  estimate: 'Your wallet opens for a free test run (nothing is sent). Accept it to measure the Mana…',
  sign: 'Your wallet opens again: this is the real one. Accept it…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading it back from the chain…',
};

$('sign').addEventListener('click', async () => {
  const p = state.pending;
  if (!p || state.busy) return;
  state.pending = null;
  let step = 'start';
  setBusy(true);
  try {
    const text = await p.run((s) => { step = s; say('status', STEPS[s] ?? s); });
    say('status', text, 'good');
    if (p.statusId) say(p.statusId, text, 'good');
    $('review-box').hidden = true;
    $('review-lines').replaceChildren();
    await loadEggs();
  } catch (e) {
    say('status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- finding ----------

async function eggCard(egg, ctx) {
  // AB-134: if the token can't be read, show the exact smallest units, never a guessed 8 decimals.
  const meta = await tokenMeta(ctx.reader, egg.token).catch(() => ({ symbol: 'smallest units (token could not be read)', decimals: 0 }));
  const reward = nextReward(egg, ctx.now);
  const why = whyNot(egg, ctx.now);
  const find = ctx.viewer ? await readFind(ctx.reader, ctx.basket, egg.id, ctx.viewer).catch(() => null) : null;
  const card = el('div', { class: `answer ${why || find?.found ? 'unsure' : 'good'}`, 'data-egg': String(egg.id) },
    el('p', {}, el('strong', { text: `🥚 #${egg.id} ${plain(egg.title, 40)}` })),
    el('ul', {},
      el('li', { text: reward ? `A find now gets ${formatUnits(reward, meta.decimals)} ${meta.symbol}.` : (why || 'Nothing to find now.') }),
      el('li', { text: describeRule(egg, meta) }),
      egg.clue ? el('li', { text: `Clue: ${plain(egg.clue, 120)}` }) : null,
      el('li', { text: `Holds ${formatUnits(egg.budget, meta.decimals)} ${meta.symbol} · token ${egg.token}` })));
  if (find?.found) {
    card.append(el('p', { class: 'hint', text: `You found this egg and got ${formatUnits(find.got, meta.decimals)} ${meta.symbol}.` }));
    return card;
  }
  if (why) return card;
  const here = wantedEgg === String(egg.id);
  if (egg.page && !here) {
    card.append(el('p', { class: 'hint', text: 'It hides on a page of this site. Find the 🥚 first, then tap it.' }));
    return card;
  }
  const word = egg.codeHash ? el('input', { type: 'text', maxlength: '64', autocomplete: 'off', spellcheck: 'false', placeholder: 'Magic word', 'aria-label': `Magic word for egg ${egg.id}` }) : null;
  const button = el('button', { type: 'button', text: here ? 'You found it! Find' : 'Find' });
  button.addEventListener('click', () => {
    try {
      const finder = me();
      const w = word ? word.value.trim().toLowerCase() : '';
      if (egg.codeHash && !w) throw new Error('Type the magic word first.');
      const { net, reader, provider, basket } = ctx;
      review(describeFind({ basket, egg, finder, reward, meta, word: w }), async (onStep) => {
        const r = await sendEggAction({ provider, reader, signer: signerFor(finder, basket), basket, network: net.network, action: 'find', args: { id: egg.id, word: w, minAmount: reward }, onStep });
        confetti(90);
        sound('win');
        return `Found! ${formatUnits(r.result.got, meta.decimals)} ${meta.symbol} sent to your wallet (block ${r.blockNumber}).`;
      });
    } catch (e) {
      say('eggs-status', e.message, 'bad');
    }
  });
  card.append(el('div', { class: 'row' }, word, button));
  return card;
}

async function loadEggs() {
  forget();
  say('eggs-status', 'Reading the eggs…');
  try {
    const { net, reader, provider } = chainOf();
    const basket = basketAddress(net);
    const b = await readBasket(reader, basket);
    if (!b.ok) throw new Error(b.reason);
    const now = Number((await reader.headInfo()).time || Date.now());
    let eggs = await readEggs(reader, basket);
    if (wantedEgg) eggs = [...eggs.filter((e) => String(e.id) === wantedEgg), ...eggs.filter((e) => String(e.id) !== wantedEgg)];
    const viewer = state.accounts.some((a) => a.address === $('wallet').value) ? $('wallet').value : '';
    const ctx = { net, reader, provider, basket, now, viewer, settings: b.settings };
    const cards = [];
    for (const egg of eggs) cards.push(await eggCard(egg, ctx));
    $('eggs').replaceChildren(...(cards.length ? cards : [el('p', { text: 'No eggs in this basket yet.' })]));
    say('eggs-status', `${plain(b.settings.name, 40)}: ${eggs.length} egg${eggs.length === 1 ? '' : 's'}. Owner ${b.settings.owner}.`, 'good');
    $('upgrade-note').textContent = b.upgradeText ? `🔧 ${b.upgradeText}` : '';
  } catch (e) {
    $('eggs').replaceChildren();
    say('eggs-status', describeError(e, 'check'), 'bad');
  }
}
$('load').addEventListener('click', () => { if (!state.busy) loadEggs(); });
if (wantedEgg || params.get('basket')) loadEggs();

// ---------- the owner ----------

async function loadCode() {
  const res = await fetch('../lib/egg-hunt/egg-hunt.wasm');
  if (!res.ok) throw new Error('The basket code is not on this site yet. Nothing was sent.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (await sha256Hex(bytes) !== TEMPLATE_SHA256) throw new Error('The basket code on this site is not the published build. Nothing was sent.');
  return bytes;
}

// The set-up box says, from the chain's live prices, how much KOIN the new basket account needs (like gift links).
let costRead = 0; // review 2026-12-22: a slow answer for a network no longer picked must not land last
async function showDeployCost() {
  const net = pickNetwork();
  const mine = ++costRead;
  $('deploy-cost').textContent = '⚡ Mana: reading the upload price…';
  try {
    if (!state.bytecode) state.bytecode = await loadCode();
    const need = await basketUploadKoin(net.rpc, state.bytecode);
    if (mine !== costRead) return;
    $('deploy-cost').textContent = `⚡ Mana: the upload needs about ${formatUnits(need, 8)} KOIN on the NEW basket account (from ${net.label}'s prices right now). `
      + 'Send that, plus a little if you like: what is left after the set-up stays on the basket as its free KOIN. If Kondor says there is not enough Mana, add 1 KOIN and press again: a refused try costs nothing.';
  } catch (e) {
    if (mine !== costRead) return;
    $('deploy-cost').textContent = `⚡ Mana: could not read the price right now (${describeError(e)}). Close and open this section to try again.`;
  }
}
const deployBox = $('deploy').closest('details');
deployBox?.addEventListener('toggle', () => { if (deployBox.open) showDeployCost(); });
$('network').addEventListener('change', () => { if (deployBox?.open) showDeployCost(); });

$('deploy').addEventListener('click', async () => {
  try {
    const { net, reader, provider } = chainOf();
    if (net.key === 'mainnet' && !MAINNET_READY) throw new Error('The egg hunt is not cleared for mainnet yet: it waits for its audits. Use a local test chain (Advanced in step 1).');
    const account = $('deploy-account').value;
    const owner = $('deploy-owner').value;
    const name = $('deploy-name').value.trim();
    const upgrader = $('deploy-upgrader').value.trim();
    if (!account || !owner) throw new Error('Connect your wallet, then pick the new basket account and the owner.');
    if (account === owner) throw new Error('The basket needs its own NEW account, not the owner\'s wallet.');
    if (!/^[\x20-\x7e]{1,40}$/.test(name)) throw new Error('Name: 1 to 40 plain letters, numbers, spaces or signs.');
    review([
      upgrader
        ? `New basket account: ${account} (it signs and pays the set-up Mana; afterwards its key can do nothing)`
        : `New basket account: ${account} (it signs and pays the set-up Mana; afterwards it is sealed for good)`,
      `Name: ${name}. Owner: ${owner}.`,
      upgrader
        ? `Upgrade wallet: ${upgrader}. It can change the basket's code, but only openly: it announces the new code on chain, and it can land 2 days later. Only for this site's own basket.`
        : 'Nobody, the owner included, can ever change its code or move its tokens except by finds, or back to the owner.',
      'Any KOIN left on the account counts as the basket\'s free KOIN.',
    ], async (onStep) => {
      if (!state.bytecode) state.bytecode = await loadCode();
      const r = await deployBasket({ provider, reader, signer: signerFor(account, account), bytecode: state.bytecode, network: net.network, form: { name, owner, upgrader }, onStep });
      $('basket').value = r.basket;
      return `Basket made at ${r.basket} (block ${r.blockNumber}). Its address is filled in under Advanced.`;
    }, 'owner-status');
  } catch (e) {
    say('owner-status', e.message, 'bad');
  }
});

// Who can change the basket's code (sealed, or the site's own basket: openly, after a 2-day notice), and the upgrade
// wallet's buttons.
const upgrades = mountUpgradePanel($('upgrade-panel'), {
  abi: EGG_HUNT_ABI, codes: TEMPLATE_CODE, codeUrl: '../lib/egg-hunt/egg-hunt.wasm',
  contract: () => {
    try {
      return basketAddress(pickNetwork());
    } catch {
      return '';
    }
  },
  provider: () => chainOf().provider, network: () => pickNetwork().network,
  accounts: () => state.accounts.map((a) => a.address),
  signerFor: (a) => signerFor(a, basketAddress(pickNetwork())),
});
$('upgrade-panel').closest('details').addEventListener('toggle', (e) => { if (e.target.open) upgrades.refresh(); });
for (const id of ['network', 'basket']) $(id).addEventListener('change', () => upgrades.refresh());

$('egg-save').addEventListener('click', async () => {
  say('owner-status', 'Checking…');
  try {
    const owner = me();
    const { net, reader, provider } = chainOf();
    const basket = basketAddress(net);
    const idText = $('egg-id').value.trim();
    if (idText && !/^\d{1,10}$/.test(idText)) throw new Error('Egg number: a whole number, or empty for a new egg.');
    const egg = idText ? await readEgg(reader, basket, BigInt(idText)) : null;
    const token = egg ? egg.token : $('egg-token').value.trim();
    if (!ADDRESS.test(token)) throw new Error('Token: paste the token\'s address.');
    const meta = await tokenMeta(reader, token);
    const endsText = $('egg-ends').value;
    const form = {
      token, title: $('egg-title').value, clue: $('egg-clue').value, page: $('egg-page').value, mode: $('egg-mode').value,
      amount: $('egg-amount').value, step: $('egg-step').value, floor: $('egg-floor').value, sharePercent: $('egg-share').value,
      maxFinds: $('egg-max').value, endsAt: endsText ? new Date(endsText).getTime() : '', paused: $('egg-paused').checked,
      word: $('egg-word').value, keepWord: $('egg-keep-word').checked,
    };
    const { args, word, keepWord, problems } = readEggForm(form, meta.decimals);
    if (problems.length) throw new Error(problems.join(' '));
    review(describeEggSave({ basket, owner, egg, args, meta, word, keepWord }), async (onStep) => {
      const r = await sendEggAction({ provider, reader, signer: signerFor(owner, basket), basket, network: net.network, action: egg ? 'set_egg' : 'add_egg', args: { id: egg?.id, form, decimals: meta.decimals }, onStep });
      return `Egg #${r.result.id} saved (block ${r.blockNumber}).${egg ? '' : ' Refill it next.'}`;
    }, 'owner-status');
    say('owner-status', 'Check the box in step 3, then press Sign.');
  } catch (e) {
    say('owner-status', describeError(e, 'check'), 'bad');
  }
});

$('move').addEventListener('click', async () => {
  say('owner-status', 'Checking…');
  try {
    const owner = me();
    const { net, reader, provider } = chainOf();
    const basket = basketAddress(net);
    const kind = $('move-kind').value;
    let egg = null;
    let token = $('move-token').value.trim();
    if (kind !== 'withdraw') {
      const idText = $('move-id').value.trim();
      if (!/^\d{1,10}$/.test(idText)) throw new Error('Egg number: a whole number.');
      egg = await readEgg(reader, basket, BigInt(idText));
      token = egg.token;
    }
    if (!ADDRESS.test(token)) throw new Error('Token: paste the token\'s address.');
    const meta = await tokenMeta(reader, token);
    const text = $('move-amount').value.trim();
    const m = /^(\d{1,20})(?:\.(\d+))?$/.exec(text);
    if (!m || (m[2] && m[2].length > meta.decimals)) throw new Error(`Amount: a number with at most ${meta.decimals} digits after the dot.`);
    const amount = BigInt(m[1] + (m[2] ?? '').padEnd(meta.decimals, '0'));
    if (amount <= 0n) throw new Error('Amount: more than 0.');
    const lines = describeMove({ kind, basket, owner, egg, token, amount, meta });
    if (kind === 'withdraw' || kind === 'fund') {
      const ti = await readTokenInfo(reader, basket, token);
      lines.push(`The basket's free ${meta.symbol} now: ${formatUnits(ti.free, meta.decimals)}.`);
    }
    review(lines, async (onStep) => {
      const args = kind === 'withdraw' ? { token, amount } : { id: egg.id, amount };
      const r = await sendEggAction({ provider, reader, signer: signerFor(owner, basket), basket, network: net.network, action: kind, args, onStep });
      return `Done (block ${r.blockNumber}).`;
    }, 'owner-status');
    say('owner-status', 'Check the box in step 3, then press Sign.');
  } catch (e) {
    say('owner-status', describeError(e, 'check'), 'bad');
  }
});
