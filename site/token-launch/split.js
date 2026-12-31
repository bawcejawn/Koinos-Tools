// Launch a token page: the "Split the tax automatically" step. Sets up a tax splitter (a NEW Kondor account signs
// the upload, the main wallet pays the Mana), reads one, and runs it. Signed in the person's own Kondor wallet: this
// file never sees a private key. Everything from the chain or the person is shown with textContent, never as HTML.

import { Contract, utils } from 'koilib';
import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { ADDRESS, NETWORKS, describeError } from '../lib/tools/token-launch/src/launch.js';
import { formatAmount } from '../lib/tools/token-launch/src/settings.js';
import {
  SPLITTER_SHA256, TAX_SPLITTER_ABI, buildSplitArgs, describeParts, nextRunMs, percentToBps, readSplitter, runSplitter, setupSplitter, splitterTodo,
} from '../lib/tools/token-launch/src/splitter.js';
import { sha256Hex } from '../lib/tools/token-lock/src/lock.js';
import { kondorAccounts, walletReady, walletSigner } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const state = { accounts: [], busy: false, bytecode: null, reviewed: null, open: null };
// Mainnet set-up stays off until the contract audit is clean (Carl, 2026-12-08: every contract audited before any
// mainnet upload). A PR flips this after the audit. Test chains work now.
const MAINNET_SETUP_READY = false;
const KINDS = [['stake', 'Rewards for a staking pool'], ['send', 'Send to a wallet'], ['burn', 'Burn']];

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

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

// The same network the rest of the page uses (Advanced: network, at the top).
function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet };
  if (choice === 'local') return { ...NETWORKS.local };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address under "Advanced: network" at the top, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test' };
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

function kondorSigner(address, splitter) {
  const inner = walletSigner(address);
  const abis = splitter ? { [splitter]: JSON.parse(JSON.stringify(TAX_SPLITTER_ABI)) } : {};
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), abis)));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['split-connect', 'split-check', 'split-read', 'split-run', 'split-add']) $(id).disabled = busy;
  $('split-setup').disabled = busy || !state.reviewed || !state.bytecode;
}

function unreview() {
  state.reviewed = null;
  $('split-review').replaceChildren();
  setBusy(state.busy);
}

// ---------- the parts ----------

function partRow(values = {}) {
  const row = el('div', { class: 'split-part' });
  const kind = el('select', { 'aria-label': 'What this part does' });
  for (const [v, label] of KINDS) kind.append(el('option', { value: v, text: label }));
  kind.value = values.kind ?? 'send';
  const to = el('input', { type: 'text', placeholder: '1...', autocomplete: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': 'Address' });
  const pool = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '8', placeholder: '1', 'aria-label': 'Staking pool number' });
  const days = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '6', placeholder: '30', 'aria-label': 'Paid out over how many days' });
  const percent = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '6', placeholder: '50', 'aria-label': 'Share in %' });
  const remove = el('button', { type: 'button', class: 'secondary', text: 'Remove' });
  to.value = values.to ?? '';
  pool.value = values.poolId ?? '';
  days.value = values.days ?? '';
  percent.value = values.percent ?? '';
  // Every box has its name above it: a filled-in box alone ("30") says nothing.
  const field = (name, box, size) => el('label', { class: `split-field ${size}` }, el('span', { text: name }), box);
  const toField = field('Wallet', to, 'wide');
  const poolField = field('Pool number', pool, 'narrow');
  const daysField = field('Paid out over (days)', days, 'narrow');
  const show = () => {
    const stake = kind.value === 'stake';
    toField.hidden = kind.value === 'burn';
    toField.firstChild.textContent = stake ? 'Token lock address' : 'Wallet';
    poolField.hidden = !stake;
    daysField.hidden = !stake;
  };
  kind.addEventListener('change', show);
  for (const box of [kind, to, pool, days, percent]) box.addEventListener('input', () => { unreview(); showTotal(); });
  remove.addEventListener('click', () => { row.remove(); unreview(); showTotal(); });
  row.append(field('What this part does', kind, 'wide'), toField, poolField, daysField, field('Share in %', percent, 'narrow'), remove);
  row.read = () => ({ kind: kind.value, to: to.value.trim(), poolId: pool.value.trim(), days: days.value.trim(), percent: percent.value.trim() });
  show();
  return row;
}

const parts = () => [...$('split-parts').children].map((r) => r.read());

function showTotal() {
  let total = 0;
  let ok = true;
  for (const p of parts()) {
    try {
      total += percentToBps(p.percent);
    } catch {
      ok = false;
    }
  }
  $('split-total').textContent = ok ? `Total: ${total / 100}%${total === 10000 ? ' ✓' : ' (must be 100%)'}` : 'Type each share as a percent, like 45.';
  $('split-add').disabled = state.busy || $('split-parts').children.length >= 5;
}

$('split-add').addEventListener('click', () => {
  if ($('split-parts').children.length < 5) $('split-parts').append(partRow());
  unreview();
  showTotal();
});

function form() {
  return { name: $('split-name').value, token: $('split-token').value.trim(), parts: parts() };
}

// ---------- connect, review, set up ----------

function fillAccounts() {
  for (const [id, first] of [['split-account', 'Pick the NEW account'], ['split-payer', 'Pick your main wallet']]) {
    const select = $(id);
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
  }
  if (!$('split-payer').value && state.accounts[0]) $('split-payer').value = state.accounts[0].address;
}

$('split-connect').addEventListener('click', async () => {
  if (!walletReady()) {
    say('split-status', 'Kondor was not found. Install the Kondor extension, reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('split-status', 'Waiting for Kondor… share your main wallet AND a new, empty account for the splitter.');
  try {
    const accounts = await kondorAccounts().catch((e) => { throw fromWallet(e); });
    state.accounts = (Array.isArray(accounts) ? accounts : []).filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    $('split-connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('split-status', state.accounts.length < 2 ? 'Share both your main wallet and a NEW account for the splitter (Connect again).' : 'Connected. Pick the accounts, then press Review.', state.accounts.length < 2 ? 'bad' : 'ok');
  } catch (e) {
    say('split-status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

for (const id of ['split-token', 'split-name', 'split-account', 'split-payer', 'network']) $(id).addEventListener('input', unreview);

$('split-check').addEventListener('click', () => {
  unreview();
  try {
    const args = buildSplitArgs(form());
    const account = $('split-account').value;
    const payer = $('split-payer').value;
    if (!ADDRESS.test(account)) throw new Error('Pick the NEW, empty account for the splitter.');
    if (!ADDRESS.test(payer)) throw new Error('Pick the wallet that pays the Mana.');
    if (payer === account) throw new Error('The paying wallet must be another account than the new splitter account (KOIN sent to the splitter would stay there for good).');
    if (args.parts.some((p) => p.to === account)) throw new Error('A part can not send to the splitter itself.');
    const net = pickNetwork();
    if (net.network === 'mainnet' && !MAINNET_SETUP_READY) throw new Error('Setting up a tax splitter on mainnet opens after its contract audit. Pick a test chain under "Advanced: network" at the top to try it now.');
    const lines = describeParts(args.parts.map((p) => ({
      kind: { 1: 'send', 2: 'stake', 3: 'burn' }[p.kind], to: p.to ?? '', poolId: BigInt(p.pool_id), durationMs: BigInt(p.duration_ms), bps: p.bps,
    })), { full: true });
    $('split-review').replaceChildren(el('div', { class: 'review' },
      el('p', {}, el('strong', { text: `Check before you sign (${net.label})` })),
      el('ul', {}, el('li', { text: `Splitter "${args.name}" at ${account}, for token ${args.token}` }), ...lines.map((l) => el('li', { text: l })),
        el('li', { text: `Kondor asks twice: first the new account signs the upload, then ${payer} signs to pay the Mana.` }),
        el('li', { text: 'Sealed for good: nobody can change these shares or take the tax another way.' }))));
    state.reviewed = { args, account, payer, net, form: form() };
    say('split-status', 'Checked. Press "Set up the splitter".', 'ok');
  } catch (e) {
    say('split-status', e.message, 'bad');
  }
  setBusy(false);
});

const STEPS = { check: 'Checking the account and the network…', estimate: 'Working out the Mana…', sign: 'Sign in Kondor (twice: the new account, then your main wallet)…', send: 'Sending…', wait: 'Waiting for a block…', confirm: 'Reading it back…' };

$('split-setup').addEventListener('click', async () => {
  const r = state.reviewed;
  if (!r || !state.bytecode) return;
  setBusy(true);
  let step = 'check';
  try {
    const done = await setupSplitter({
      provider: new TimeoutProvider([r.net.rpc]), nodeUrl: r.net.rpc, network: r.net.network, bytecode: state.bytecode, form: r.form,
      signer: kondorSigner(r.account, r.account), payerSigner: kondorSigner(r.payer, r.account),
      onStep: (s) => { step = s; say('split-status', STEPS[s] ?? s); },
    });
    say('split-status', `Set up at ${done.splitter}. Now do the steps under "After the set-up" below.`, 'ok');
    $('split-address').value = done.splitter;
    unreview();
    await readOne();
  } catch (e) {
    say('split-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- open and run ----------

async function readOne() {
  const address = $('split-address').value.trim();
  $('split-report').replaceChildren();
  $('split-run').hidden = true;
  state.open = null;
  if (!ADDRESS.test(address)) {
    say('split-run-status', 'Paste a splitter address.', 'bad');
    return;
  }
  setBusy(true);
  say('split-run-status', 'Reading…');
  try {
    const net = pickNetwork();
    const provider = new TimeoutProvider([net.rpc]);
    const read = await readSplitter({ provider, nodeUrl: net.rpc, network: net.network }, address);
    if (!read.isSplitter || read.notSetUp || !read.proven) throw new Error(read.reason ?? 'This is not a tax splitter.');
    const info = read.info;
    const token = new Contract({ id: info.token, abi: utils.tokenAbi, provider }).functions;
    const [waiting, decimals, symbol] = await Promise.all([
      token.balanceOf({ owner: address }).then((x) => BigInt(x.result?.value ?? 0)),
      token.decimals().then((x) => Number(x.result?.value ?? 0)),
      token.symbol().then((x) => String(x.result?.value ?? '')),
    ]);
    const { todo, tips } = await splitterTodo({ provider, nodeUrl: net.rpc }, address, info);
    const next = nextRunMs(info);
    const now = BigInt(Date.now());
    const amount = (v) => `${formatAmount(v, decimals)} ${symbol}`;
    $('split-report').replaceChildren(el('div', { class: 'review' },
      el('p', {}, el('strong', { text: `${info.name} ✓ sealed Koinos Tools tax splitter` })),
      el('ul', {}, ...describeParts(info.parts, { full: true }).map((l) => el('li', { text: l })),
        el('li', { text: `Waiting to be split: ${amount(waiting)}` }),
        el('li', { text: `Runs so far: ${info.runs}, ${amount(info.totalSplit)} split in all` }),
        el('li', { text: next > now ? `Next run allowed at ${new Date(Number(next)).toLocaleTimeString()}` : 'It can run now.' }),
        ...todo.map((t) => el('li', { class: 'bad', text: `To do before it can run: ${t}` })),
        ...tips.map((t) => el('li', { text: `Tip: ${t}` })))));
    state.open = { address, net };
    $('split-run').hidden = !(waiting > 0n && next <= now && todo.length === 0);
    say('split-run-status', '');
  } catch (e) {
    say('split-run-status', describeError(e, 'check'), 'bad');
  } finally {
    setBusy(false);
  }
}

$('split-read').addEventListener('click', readOne);

$('split-run').addEventListener('click', async () => {
  const o = state.open;
  if (!o) {
    say('split-run-status', 'Press Read first.', 'bad');
    return;
  }
  setBusy(true);
  say('split-run-status', 'Waiting for Kondor…');
  let step = 'connect';
  try {
    const accounts = await kondorAccounts().catch((e) => { throw fromWallet(e); });
    const wallet = String(accounts?.[0]?.address ?? '');
    if (!ADDRESS.test(wallet)) throw new Error('Kondor did not share an account.');
    await runSplitter({
      provider: new TimeoutProvider([o.net.rpc]), nodeUrl: o.net.rpc, network: o.net.network, signer: kondorSigner(wallet, o.address), splitter: o.address,
      onStep: (s) => { step = s; say('split-run-status', STEPS[s] === STEPS.sign ? 'Sign in Kondor…' : (STEPS[s] ?? s)); },
    });
    await readOne();
    say('split-run-status', 'Done: the tax was shared out.', 'ok');
  } catch (e) {
    say('split-run-status', describeError(e, step), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- start ----------

async function loadCode() {
  try {
    const res = await fetch('../lib/token-launch/tax-splitter.wasm');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== SPLITTER_SHA256) throw new Error('its fingerprint does not match');
    state.bytecode = bytes;
  } catch (e) {
    state.bytecode = null;
    say('split-status', `The splitter code could not be loaded (${e.message}), so set-up is off. Reload the page.`, 'bad');
  }
  setBusy(false);
}

$('split-parts').append(partRow({ kind: 'stake', days: '30' }), partRow({ kind: 'send' }));
$('manage-token').addEventListener('input', () => { if (!$('split-token').value) $('split-token').value = $('manage-token').value.trim(); });
const params = new URLSearchParams(location.search);
if (ADDRESS.test(params.get('token') ?? '')) $('split-token').value = params.get('token');
showTotal();
loadCode();
if (ADDRESS.test(params.get('splitter') ?? '')) {
  $('split-address').value = params.get('splitter');
  readOne();
}
