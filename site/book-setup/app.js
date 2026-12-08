// Set up the picture book's coins (BUN, FLOUR) and its Mana sponsor. Builds each set-up here, has the owner's
// own Kondor wallet sign it, checks what was signed, sends it and reads it back. This file never sees a private
// key. Everything from the chain or the person is shown with textContent, never as HTML. koilib only gets the
// ABIs built into this repo.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { BOOK_TOKENS, TEMPLATE_SHA256 as TOKEN_SHA256, readRewardToken, setupRewardToken } from '../lib/tools/book-rewards/src/rewards.js';
import { BOOK_FLOUR, MAINNET_BUN, MAINNET_FLOUR, MAINNET_POOL, TEMPLATE_SHA256 as FLOUR_SHA256, readFlour, setupFlour } from '../lib/tools/book-flour/src/flour.js';
import { MAINNET_KOIN, TEMPLATE_SHA256 as SPONSOR_SHA256, readSponsor, setupSponsor, withdrawFromSponsor } from '../lib/tools/book-sponsor/src/sponsor.js';
import { NETWORKS, describeError, formatAmount, parseAmount, sha256Hex } from '../lib/tools/token-lock/src/lock.js';
import { kondorAccounts } from '../assets/wallet.js';

const $ = (id) => document.getElementById(id);
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const state = { accounts: [], busy: false, code: { token: null, flour: null, sponsor: null }, lockedUntil: {}, verified: null };
const SENT_STEPS = new Set(['send', 'wait', 'confirm']);
const STEPS = {
  check: 'Checking the network and the new account…',
  estimate: 'Kondor opens for a free test run. Accept it…',
  sign: 'Kondor opens again: the real one. Check it says Upload contract with the fingerprint under For developers, and accept…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
  confirm: 'Reading it back and checking its set-up on the chain…',
};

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

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

function fromWallet(error) {
  const e = error instanceof Error ? error : new Error(String(error));
  e.fromWallet = true;
  return e;
}

const drops = (t) => t.drops.map((d) => `${d.id} ${formatAmount(d.amount, t.decimals)} ${t.symbol}${d.needs_balance > 0n ? ` (needs ${formatAmount(d.needs_balance, t.decimals)} ${t.symbol})` : ''}`).join(', ');

// ---------- network ----------

function pickNetwork() {
  const choice = $('network').value;
  if (choice === 'mainnet') return { ...NETWORKS.mainnet };
  if (choice === 'local') return { ...NETWORKS.local };
  let url;
  try {
    url = new URL($('custom-url').value.trim());
  } catch {
    throw new Error('Type the node address, like http://127.0.0.1:8280.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with http:// or https://, with no name or password in it.');
  return { label: url.origin, rpc: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), network: 'test' };
}

function conn() {
  const net = pickNetwork();
  return { net, provider: new TimeoutProvider([net.rpc]), nodeUrl: net.rpc };
}

// The KOIN contract: on mainnet the real one; on a test chain, the address typed in (test chains make their own).
function koinAddress(net) {
  if (net.network === 'mainnet') return MAINNET_KOIN;
  const typed = $('koin-address').value.trim();
  if (!ADDRESS.test(typed)) throw new Error('On a test chain, paste its KOIN contract address (the local chain kit prints it).');
  return typed;
}

// ---------- Kondor ----------

function kondorSigner(address) {
  const inner = window.kondor.getSigner(address);
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      try {
        return JSON.parse(JSON.stringify(await inner.signTransaction(JSON.parse(JSON.stringify(transaction)), {})));
      } catch (error) {
        throw fromWallet(error);
      }
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

function fillAccounts() {
  for (const select of [...document.querySelectorAll('select.account'), $('owner')]) {
    const before = select.value;
    select.replaceChildren(el('option', { value: '', text: select.id === 'owner' ? 'Pick your main wallet' : 'Pick the NEW account' }));
    for (const a of state.accounts) select.append(el('option', { value: a.address, text: `${a.name ? `${a.name}: ` : ''}${a.address}` }));
    if (state.accounts.some((a) => a.address === before)) select.value = before;
  }
}

// After a set-up was sent but not confirmed, its button waits 2 minutes, so a retry can not send it twice.
const locked = (id) => (state.lockedUntil[id] ?? 0) > Date.now();
function lockAfterSend(id, step) {
  if (!SENT_STEPS.has(step)) return;
  state.lockedUntil[id] = Date.now() + 120_000;
  setTimeout(() => setBusy(state.busy), 121_000);
}

function setBusy(busy) {
  state.busy = busy;
  $('connect').disabled = busy;
  $('check').disabled = busy;
  for (const b of document.querySelectorAll('button.setup')) b.disabled = busy || !state.code[b.dataset.token === 'FLOUR' ? 'flour' : 'token'] || locked(b.id);
  $('sponsor-setup').disabled = busy || !state.code.sponsor || locked('sponsor-setup');
  $('wd-send').disabled = busy || locked('wd-send');
}

// The account for one step must be a NEW one: not the owner, not picked in another step, never used to send.
async function checkNewAccount(provider, account, selectId) {
  if (!account) throw new Error('Connect Kondor, share the NEW account, and pick it.');
  if (account === $('owner').value) throw new Error('That is your main wallet. Pick the NEW account made for this step: it becomes a contract forever.');
  for (const other of document.querySelectorAll('select.account')) {
    if (other.id !== selectId && other.value === account) throw new Error('That account is picked in another step. Each step needs its own NEW account.');
  }
  for (const id of ['bun-address', 'flour-address']) {
    if ($(id).value.trim() === account) throw new Error('That account is already set up as a coin. Pick the NEW account made for this step.');
  }
  const nonce = Number(await provider.getNonce(account).catch(() => 0));
  if (nonce > 0) throw new Error('That account has sent transactions before. Use a brand-new account made for this step.');
}

// Tokens to check for allowances besides KOIN, VHP and the account's history: the verified list on mainnet.
async function tokensToCheck() {
  if ($('network').value !== 'mainnet') return [];
  if (!state.verified) {
    state.verified = [];
    try {
      const res = await fetch('../token-list/mainnet.json');
      if (res.ok) {
        const list = await res.json();
        for (const t of Array.isArray(list?.tokens) ? list.tokens : []) {
          if (ADDRESS.test(String(t?.address)) && (!t.tier || t.tier === 'verified')) state.verified.push(t.address);
        }
      }
    } catch { /* KOIN, VHP and the account's history are still checked */ }
  }
  return state.verified.slice(0, 90);
}

$('connect').addEventListener('click', async () => {
  if (!window.kondor) {
    say('status', 'Kondor was not found. Install the Kondor extension, reload this page, and try again.', 'bad');
    return;
  }
  setBusy(true);
  say('status', 'Waiting for Kondor… share the new accounts and your main wallet.');
  try {
    const accounts = await withTimeout(kondorAccounts().catch((e) => { throw fromWallet(e); }), 120_000, 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
    state.accounts = (Array.isArray(accounts) ? accounts : [])
      .filter((a) => ADDRESS.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: String(a.name ?? '').slice(0, 40) }));
    if (!state.accounts.length) throw new Error('Kondor did not share an account.');
    fillAccounts();
    $('connected').textContent = `${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'} shared.`;
    say('status', 'Connected. Go to step 2.', 'ok');
  } catch (e) {
    say('status', describeError(e, 'connect'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- set up ----------

function addDone(label, address) {
  const id = `done-${label.toLowerCase().replace(/\W+/g, '-')}`;
  $(id)?.remove();
  const pre = el('pre', { id: `${id}-addr`, text: address });
  $('done-list').append(el('li', { id, class: 'ok' }, el('strong', { text: `${label}: ` }), el('div', { class: 'code' }, el('button', { type: 'button', class: 'copy', 'data-copy': `${id}-addr`, text: 'Copy' }), pre)));
}

for (const button of document.querySelectorAll('button.setup')) {
  button.addEventListener('click', async () => {
    if (state.busy) return;
    const symbol = button.dataset.token;
    const lower = symbol.toLowerCase();
    const account = $(`${lower}-account`).value;
    let step = 'start';
    setBusy(true);
    try {
      const { provider, nodeUrl, net } = conn();
      await checkNewAccount(provider, account, `${lower}-account`);
      const onStep = (s) => { step = s; say(`${lower}-status`, STEPS[s] ?? s); };
      let done;
      if (symbol === 'FLOUR') {
        // FLOUR is the taxed coin: its owner is your main wallet, its pair is BUN (step 2), its pool A Few Pools'.
        const owner = $('owner').value;
        if (!owner) throw new Error('Pick your main wallet as the owner first (step 4 lists it; Connect Kondor and share it).');
        const pair = $('bun-address').value.trim();
        if (!ADDRESS.test(pair)) throw new Error('Set up BUN first (step 2), or type its address under step 4.');
        const settings = { ...BOOK_FLOUR, owner, pool: $('flour-pool').value.trim(), pair };
        done = await setupFlour({
          provider, nodeUrl, signer: kondorSigner(account), bytecode: state.code.flour, settings, network: net.network,
          extraTokens: await tokensToCheck(), onStep,
        });
      } else {
        done = await setupRewardToken({
          provider, nodeUrl, signer: kondorSigner(account), bytecode: state.code.token, settings: BOOK_TOKENS[symbol], network: net.network,
          extraTokens: await tokensToCheck(), onStep,
        });
      }
      say(`${lower}-status`, `Done: ${symbol} is at ${done.wallet}. Its rules are locked forever.`, 'ok');
      $(`${lower}-address`).value = done.wallet;
      addDone(symbol, done.wallet);
    } catch (e) {
      say(`${lower}-status`, describeError(e, step), 'bad');
      lockAfterSend(button.id, step);
    } finally {
      setBusy(false);
    }
  });
}

$('sponsor-setup').addEventListener('click', async () => {
  if (state.busy) return;
  const account = $('sponsor-account').value;
  let step = 'start';
  setBusy(true);
  try {
    const owner = $('owner').value;
    if (!owner) throw new Error('Pick your main wallet as the owner (Connect Kondor and share it).');
    const tokens = [$('bun-address').value.trim(), $('flour-address').value.trim()].filter(Boolean);
    const minRc = parseAmount($('min-rc').value.trim(), 8);
    const maxRc = parseAmount($('max-rc').value.trim(), 8);
    const { provider, nodeUrl, net } = conn();
    await checkNewAccount(provider, account, 'sponsor-account');
    const koin = koinAddress(net);
    const done = await setupSponsor({
      provider, nodeUrl, signer: kondorSigner(account), bytecode: state.code.sponsor, network: net.network, extraTokens: await tokensToCheck(),
      settings: { koin, owner, tokens, min_rc: minRc, max_rc: maxRc },
      onStep: (s) => { step = s; say('sponsor-status', STEPS[s] ?? s); },
    });
    say('sponsor-status', `Done: the sponsor is at ${done.wallet}. Now send it KOIN from your main wallet: its Mana comes from that KOIN.`, 'ok');
    addDone('Sponsor', done.wallet);
  } catch (e) {
    say('sponsor-status', describeError(e, step), 'bad');
    lockAfterSend('sponsor-setup', step);
  } finally {
    setBusy(false);
  }
});

// ---------- take KOIN out of a sponsor ----------

const WD_STEPS = {
  check: 'Checking the sponsor, its owner and how much KOIN it holds…',
  estimate: 'Kondor opens for a free test run. Accept it…',
  sign: 'Kondor opens again: the real one. Check it calls the sponsor, and accept…',
  send: 'Sending…',
  wait: 'Sent. Waiting for the next block…',
};

$('wd-send').addEventListener('click', async () => {
  if (state.busy) return;
  let step = 'start';
  setBusy(true);
  try {
    const owner = $('owner').value;
    if (!owner) throw new Error('Pick the sponsor\'s owner in step 4 first (Connect Kondor and share it).');
    const sponsor = $('wd-sponsor').value.trim();
    const to = $('wd-to').value.trim() || owner;
    if (!ADDRESS.test(sponsor)) throw new Error('Paste the sponsor\'s address.');
    if (!ADDRESS.test(to)) throw new Error('"Send the KOIN to" is not a Koinos address.');
    const value = parseAmount($('wd-amount').value.trim(), 8);
    const { provider, nodeUrl, net } = conn();
    const done = await withdrawFromSponsor({
      provider, nodeUrl, signer: kondorSigner(owner), sponsor, to, value, network: net.network,
      onStep: (s) => { step = s; say('wd-status', WD_STEPS[s] ?? s); },
    });
    say('wd-status', `Done: ${formatAmount(value, 8)} KOIN went to ${to} (transaction ${done.transactionId}).`, 'ok');
  } catch (e) {
    say('wd-status', describeError(e, step), 'bad');
    lockAfterSend('wd-send', step);
  } finally {
    setBusy(false);
  }
});

// ---------- check ----------

$('check').addEventListener('click', async () => {
  if (state.busy) return;
  const address = $('check-address').value.trim();
  if (!ADDRESS.test(address)) {
    say('check-status', 'Paste a Koinos address first.', 'bad');
    return;
  }
  setBusy(true);
  say('check-status', 'Reading the chain…');
  try {
    const { provider, nodeUrl, net } = conn();
    const on = ` (read from ${net.label})`;
    const token = await readRewardToken({ provider, nodeUrl }, address);
    if (token.isRewardToken) {
      if (!token.proven) throw new Error(token.reason);
      const i = token.info;
      let taxLine = '';
      if (token.codeSha256 === FLOUR_SHA256) {
        const f = await readFlour({ provider, nodeUrl }, address);
        const x = f.tax;
        if (x) {
          taxLine = ` Tax: ${x.buyTaxBps / 100}% buy, ${x.sellTaxBps / 100}% sell, on ${x.marked.length} pool contract(s). Waiting for the next run: ${formatAmount(x.waiting, i.decimals)}. Runs so far: ${x.runs}, pool shares locked in the token: ${x.lpShares}. Owner: ${x.owner || 'nobody'}.`;
        }
      }
      say('check-status', `✅ ${i.name} (${i.symbol}): a proven Koinos Tools reward token. Airdrops: ${i.drops.map((d) => `${d.id} ${formatAmount(d.amount, i.decimals)} (claimed by ${d.claims} wallets)`).join(', ')}.${taxLine}${on}`, 'ok');
      return;
    }
    const sponsor = await readSponsor({ provider, nodeUrl }, address);
    if (sponsor.isSponsor) {
      if (!sponsor.proven) throw new Error(sponsor.reason);
      const i = sponsor.info;
      if (net.network === 'mainnet' && i.koin !== MAINNET_KOIN) throw new Error(`Not OK: this sponsor uses ${i.koin} as KOIN, not the real KOIN contract.`);
      say('check-status', `✅ A proven book sponsor. Pays for claims of ${i.tokens.join(' and ')}, ${formatAmount(i.minRc, 8)} to ${formatAmount(i.maxRc, 8)} KOIN of Mana each. Owner: ${i.owner}. KOIN contract: ${i.koin}.${on}`, 'ok');
      return;
    }
    throw new Error(sponsor.reason ?? token.reason ?? 'This is not a book coin or sponsor.');
  } catch (e) {
    say('check-status', describeError(e, 'read'), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- code ----------

async function loadCode(kind, path, sha) {
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (await sha256Hex(bytes) !== sha) throw new Error('its fingerprint does not match');
    state.code[kind] = bytes;
  } catch (e) {
    state.code[kind] = null;
    say('status', `The ${kind} code could not be loaded (${e.message}), so setting up is off. Reload the page.`, 'bad');
  }
  setBusy(state.busy);
}

function showRows() {
  $('custom-row').hidden = $('network').value !== 'custom';
  $('koin-row').hidden = $('network').value === 'mainnet';
  // On mainnet FLOUR pairs only with the book's BUN on A Few Pools (the set-up refuses anything else).
  const main = $('network').value === 'mainnet';
  $('flour-pool').readOnly = main;
  if (main) {
    $('flour-pool').value = MAINNET_POOL;
    if (!$('bun-address').value.trim()) $('bun-address').value = MAINNET_BUN;
    if (!$('flour-address').value.trim()) $('flour-address').value = MAINNET_FLOUR;
  } else if ($('flour-pool').value === MAINNET_POOL) {
    $('flour-pool').value = '';
  }
}
$('network').addEventListener('change', showRows);
$('fp-token').textContent = TOKEN_SHA256;
$('fp-sponsor').textContent = SPONSOR_SHA256;
$('fp-flour').textContent = FLOUR_SHA256;
$('bun-drops').textContent = drops(BOOK_TOKENS.BUN);
$('flour-drops').textContent = drops(BOOK_FLOUR);

const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') $('network').value = 'local';
if (params.get('rpc')) {
  $('network').value = 'custom';
  $('custom-url').value = params.get('rpc').slice(0, 200);
}
showRows();
setBusy(false);
loadCode('token', '../lib/book-rewards/reward-token.wasm', TOKEN_SHA256);
loadCode('flour', '../lib/book-flour/flour-token.wasm', FLOUR_SHA256);
loadCode('sponsor', '../lib/book-sponsor/book-sponsor.wasm', SPONSOR_SHA256);
