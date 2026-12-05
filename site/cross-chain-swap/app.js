// Cross-chain swaps page. Builds each step here; the person's own wallets sign (Kondor for Koinos, MetaMask or
// another EIP-1193 wallet for EVM chains). This file never sees a private key. Everything from a link, the chain or
// the person is shown with textContent, never as HTML. Test networks only.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { describeError, formatAmount } from '../lib/tools/escrow/src/escrow.js';
import { CHAINS, DEPLOYMENTS } from '../lib/tools/cross-chain-swap/src/chains.js';
import {
  NATIVE, buildEvmApprove, deployEvmHtlc, buildEvmClaim, buildEvmLock, buildEvmRefund, checkEvmChain, evmNow, lockIdFromReceipt, readEvmAllowance, readEvmHtlc,
  readEvmLock, readEvmToken, sameAddress, sendEvmTx,
} from '../lib/tools/cross-chain-swap/src/evm.js';
import { TEMPLATE_SHA256, chainNow, deployKoinosHtlc, readKoinosHtlc, readKoinosLock, readTokenMeta, sendKoinosAction } from '../lib/tools/cross-chain-swap/src/koinos.js';
import {
  checkAddressFor, checkMakerLock, checkOffer, checkTakerLock, checkTokenFor, decodeOffer, encodeOffer, hashOf, knownToken, makerDeadlineFrom, newSecret,
  sameTerms, secretFromTakerLock, secretMatches, takerDeadline, timeLeft,
} from '../lib/tools/cross-chain-swap/src/swap.js';

const $ = (id) => document.getElementById(id);
const state = { kondor: [], evm: '', busy: false, armed: null, swap: null };
const plain = (t, max = 40) => String(t ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);
const SECRET_PREFIX = 'koinos-tools:cross-chain-swap:secret:';
const SECRET_KEY = (hashlock) => `${SECRET_PREFIX}${hashlock}`;

// What the maker made, kept only in the maker's browser: the secret and the offer's terms. The maker's page trusts
// these, never the terms in a reply link (the taker writes that link).
function saveMade(hashlock, made) {
  localStorage.setItem(SECRET_KEY(hashlock), JSON.stringify(made));
}
function loadMade(hashlock) {
  try {
    const m = JSON.parse(localStorage.getItem(SECRET_KEY(hashlock)) ?? 'null');
    return m && typeof m.secret === 'string' && m.offer && typeof m.offer === 'object' ? m : null;
  } catch {
    return null;
  }
}

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

const BUSY_IDS = ['connect-kondor', 'connect-evm', 'make', 'open', 'koinos-wallet', 'deploy'];
function setBusy(b) {
  state.busy = b;
  for (const id of BUSY_IDS) $(id).disabled = b;
  for (const btn of document.querySelectorAll('#actions button')) btn.disabled = b;
}

function walletError(e) {
  const msg = String(e?.message ?? e);
  if (e?.code === 4001 || /user (rejected|denied)|rejected the request/i.test(msg)) return 'You said no in your wallet. Nothing was sent.';
  return msg;
}

// ---------- chains, nodes, contracts ----------

function chainView(key) {
  const c = CHAINS[key];
  if (!c) throw new Error('Pick a chain.');
  const custom = (id) => {
    const text = $(id).value.trim();
    if (!text) return '';
    let u;
    try {
      u = new URL(text);
    } catch {
      throw new Error('A node address must look like http://127.0.0.1:8280.');
    }
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('A node address must start with http:// or https://, with no name or password.');
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  };
  if (c.kind === 'koinos') {
    const rpc = custom('koinos-rpc') || c.rpc;
    if (!rpc) throw new Error('Type the Koinos test node address under "Nodes and contracts".');
    return { ...c, rpc };
  }
  if (c.key === 'evm-31337') return { ...c, rpc: custom('evm-rpc') || c.rpc };
  return { ...c };
}

const kProvider = (rpc) => new TimeoutProvider([rpc]);

function contractFor(key) {
  if (DEPLOYMENTS[key]) return DEPLOYMENTS[key];
  const c = CHAINS[key];
  const typed = $(c.kind === 'koinos' ? 'koinos-contract' : 'evm-contract').value.trim();
  if (!typed) throw new Error(`No swap contract is listed for ${c.label} yet. Type its address under "Nodes and contracts".`);
  return typed;
}

async function checkContract(chain, address) {
  if (chain.kind === 'koinos') {
    const r = await readKoinosHtlc({ nodeUrl: chain.rpc, provider: kProvider(chain.rpc), address });
    if (!r.ok) throw new Error(`${chain.label}: ${r.reason}`);
    return address;
  }
  await checkEvmChain(chain.rpc, chain);
  const r = await readEvmHtlc(chain.rpc, address);
  if (!r.ok) throw new Error(`${chain.label}: ${r.reason}`);
  return r.address;
}

async function tokenMeta(chain, token) {
  if (chain.kind === 'koinos') {
    const m = await readTokenMeta(chain.rpc, kProvider(chain.rpc), token);
    return { symbol: plain(m.symbol, 12) || '?', decimals: m.decimals };
  }
  const m = await readEvmToken(chain.rpc, chain, token);
  return { symbol: plain(m.symbol, 12), decimals: m.decimals, native: m.native };
}

const nowOn = (chain) => (chain.kind === 'koinos' ? chainNow(kProvider(chain.rpc)) : evmNow(chain.rpc));

async function readLock(chain, contract, id) {
  return chain.kind === 'koinos' ? readKoinosLock({ provider: kProvider(chain.rpc), address: contract, id }) : readEvmLock(chain.rpc, contract, id);
}

// "2.5" with `decimals` -> base units (Koinos tokens: at most 2^64 - 1).
function parseUnits(text, decimals, kind) {
  const s = String(text ?? '').trim().replace(/[,_\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('Type amounts as plain numbers, like 10 or 2.5.');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`This token has ${decimals} decimals at most.`);
  const v = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (v === 0n) throw new Error('Amounts must be more than 0.');
  if (kind === 'koinos' && v > 2n ** 64n - 1n) throw new Error('That is more than a Koinos token can hold.');
  return v;
}

const amountText = (v, meta) => `${formatAmount(v, meta.decimals)} ${meta.symbol}`;

// ---------- wallets ----------

function fillKondor() {
  for (const [id, first] of [['koinos-wallet', 'Pick your Koinos wallet'], ['deploy-account', 'Pick the NEW account']]) {
    const sel = $(id);
    const keep = sel.value;
    sel.replaceChildren(el('option', { value: '', text: first }));
    for (const a of state.kondor) sel.append(el('option', { value: a.address, text: `${a.name ? `${a.name} ` : ''}${a.address}` }));
    if (state.kondor.some((a) => a.address === keep)) sel.value = keep;
    else if (id === 'koinos-wallet' && state.kondor.length === 1) sel.value = state.kondor[0].address;
  }
}

$('connect-kondor').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  try {
    if (!window.kondor) throw new Error('Kondor is not installed. Install it, reload this page and try again.');
    const accounts = await window.kondor.getAccounts();
    state.kondor = (Array.isArray(accounts) ? accounts : []).filter((a) => /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(a?.address)))
      .map((a) => ({ address: String(a.address), name: plain(a.name) }));
    if (!state.kondor.length) throw new Error('Kondor did not share an account.');
    fillKondor();
    $('kondor-status').textContent = `${state.kondor.length} account${state.kondor.length === 1 ? '' : 's'} shared.`;
    say('wallet-status', '');
  } catch (e) {
    say('wallet-status', walletError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

$('connect-evm').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  try {
    if (!window.ethereum?.request) throw new Error('No Ethereum wallet found. Install MetaMask (or a similar wallet), reload this page and try again.');
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const a = Array.isArray(accounts) ? String(accounts[0] ?? '') : '';
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error('The wallet did not share an account.');
    state.evm = checkAddressFor('evm-31337', a);
    $('evm-status').textContent = `Connected: ${state.evm}`;
    say('wallet-status', '');
  } catch (e) {
    say('wallet-status', walletError(e), 'bad');
  } finally {
    setBusy(false);
  }
});
if (window.ethereum?.on) {
  window.ethereum.on('accountsChanged', () => { state.evm = ''; $('evm-status').textContent = 'The account changed: connect again.'; disarm(); });
  window.ethereum.on('chainChanged', () => disarm());
}

function koinosWallet() {
  const w = $('koinos-wallet').value;
  if (!w || !state.kondor.some((a) => a.address === w) || !window.kondor) throw new Error('Connect Kondor and pick your Koinos wallet first (section 1).');
  return w;
}
function evmWallet() {
  if (!state.evm || !window.ethereum) throw new Error('Connect MetaMask first (section 1).');
  return state.evm;
}
const walletOn = (chain) => (chain.kind === 'koinos' ? koinosWallet() : evmWallet());

// Locks `amount` of `token` on `chain`. Returns the lock as read back.
async function lockOn(chain, contract, { sender, receiver, token, amount, hashlock, deadline }, onStep) {
  if (chain.kind === 'koinos') {
    const r = await sendKoinosAction({
      provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: window.kondor.getSigner(sender), htlc: contract, action: 'lock',
      args: { sender, receiver, token, amount, hashlock, deadline }, onStep,
    });
    if (!r.lock) throw new Error('Locked, but the lock could not be read back yet. Reload in a minute.');
    return r.lock;
  }
  if (!sameAddress(token, NATIVE)) {
    const allowed = await readEvmAllowance(chain.rpc, token, sender, contract);
    if (allowed < amount) await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from: sender, tx: buildEvmApprove(token, contract, amount), onStep });
  }
  const r = await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from: sender, tx: buildEvmLock(contract, { receiver, token, amount, hashlock, deadlineMs: deadline }), onStep });
  return readEvmLock(chain.rpc, contract, lockIdFromReceipt(r.receipt, contract));
}

async function claimOrRefund(chain, contract, id, secret, onStep) {
  const action = secret ? 'claim' : 'refund';
  if (chain.kind === 'koinos') {
    const payer = koinosWallet();
    await sendKoinosAction({
      provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: window.kondor.getSigner(payer), htlc: contract, action, id, secret,
      check: (l, now) => {
        if (l.state !== 1) throw new Error('This lock is already closed. Nothing was sent.');
        if (action === 'claim' && now >= l.deadline) throw new Error('Its deadline has passed. Nothing was sent.');
        if (action === 'refund' && now < l.deadline) throw new Error('Refunds open at the deadline. Nothing was sent.');
      },
      onStep,
    });
    return;
  }
  const from = evmWallet();
  await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from, tx: secret ? buildEvmClaim(contract, id, secret) : buildEvmRefund(contract, id), onStep });
}

const STEPS = {
  check: 'Checking the network and the contract…', estimate: 'Kondor opens for a free test run: accept it to measure the Mana…',
  sign: 'Your wallet opens: check and accept…', switch: 'Your wallet asks to switch network…', send: 'Sending…', wait: 'Sent. Waiting for the next block…', confirm: 'Reading it back…',
};
const stepper = (id) => (s) => say(id, STEPS[s] ?? s);

function disarm() {
  state.armed = null;
}

// ---------- make an offer ----------

function fillChains() {
  for (const id of ['give-chain', 'want-chain']) {
    const sel = $(id);
    for (const c of Object.values(CHAINS)) sel.append(el('option', { value: c.key, text: c.label }));
  }
  const dsel = $('deploy-chain');
  for (const c of Object.values(CHAINS)) if (!DEPLOYMENTS[c.key]) dsel.append(el('option', { value: c.key, text: c.label }));
  $('give-chain').value = 'koinos-local';
  $('want-chain').value = 'evm-11155111';
  fillTokens();
}

function fillTokens() {
  for (const side of ['give', 'want']) {
    const c = CHAINS[$(`${side}-chain`).value];
    const list = $(`${side}-tokens`);
    list.replaceChildren();
    for (const [sym, addr] of Object.entries(c?.tokens ?? {})) list.append(el('option', { value: addr, text: sym }));
  }
}

async function readMakeForm() {
  const give = chainView($('give-chain').value);
  const want = chainView($('want-chain').value);
  if (give.key === want.key) throw new Error('Pick two different chains (for a swap on one chain, use the escrow).');
  if (give.kind === want.kind && give.kind === 'koinos') throw new Error('One side must be on another chain.');
  const giveToken = checkTokenFor(give.key, $('give-token').value);
  const wantToken = checkTokenFor(want.key, $('want-token').value);
  const [giveContract, wantContract] = [await checkContract(give, contractFor(give.key)), await checkContract(want, contractFor(want.key))];
  const giveMeta = await tokenMeta(give, giveToken);
  const wantMeta = await tokenMeta(want, wantToken);
  const giveAmount = parseUnits($('give-amount').value, giveMeta.decimals, give.kind);
  const wantAmount = parseUnits($('want-amount').value, wantMeta.decimals, want.kind);
  const makerReceive = checkAddressFor(want.key, $('maker-receive').value, 'your receiving address');
  const takerReceive = checkAddressFor(give.key, $('taker-receive').value, 'their receiving address');
  const sender = walletOn(give);
  if (give.kind === 'koinos' ? sender === takerReceive : sameAddress(sender, takerReceive)) throw new Error('Their receiving address is your own wallet.');
  return { give, want, giveToken, wantToken, giveContract, wantContract, giveMeta, wantMeta, giveAmount, wantAmount, makerReceive, takerReceive, sender };
}

const makeKey = (f) => JSON.stringify([f.give.key, f.give.rpc, f.giveContract, f.giveToken, String(f.giveAmount), f.want.key, f.want.rpc, f.wantContract, f.wantToken, String(f.wantAmount), f.makerReceive, f.takerReceive, f.sender]);

$('make').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  let f;
  try {
    say('make-status', 'Checking…');
    f = await readMakeForm();
  } catch (e) {
    say('make-status', e.message, 'bad');
    setBusy(false);
    return;
  }
  const key = makeKey(f);
  if (state.armed?.what !== 'make' || state.armed.key !== key) {
    $('make-review').replaceChildren(el('ul', {},
      el('li', { text: `You lock ${amountText(f.giveAmount, f.giveMeta)} on ${f.give.label} now, for ${f.takerReceive}, for 48 hours.` }),
      el('li', { text: `You get ${amountText(f.wantAmount, f.wantMeta)} on ${f.want.label}, at ${f.makerReceive}, once they lock it and you claim it.` }),
      el('li', { text: 'If they never lock, you get your coins back after 48 hours (press Refund).' })));
    state.armed = { what: 'make', key };
    say('make-status', 'Read the summary. Press "Lock and make the offer" again to open your wallet.');
    setBusy(false);
    return;
  }
  disarm();
  try {
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const terms = {
      v: 1, give: { chain: f.give.key, contract: f.giveContract, token: f.giveToken, amount: String(f.giveAmount) },
      want: { chain: f.want.key, contract: f.wantContract, token: f.wantToken, amount: String(f.wantAmount) },
      makerReceive: f.makerReceive, takerReceive: f.takerReceive, hashlock,
    };
    saveMade(hashlock, { secret, offer: terms });
    $('secret').textContent = secret;
    $('secret-box').hidden = false;
    const deadline = makerDeadlineFrom(await nowOn(f.give));
    const lock = await lockOn(f.give, f.giveContract, { sender: f.sender, receiver: f.takerReceive, token: f.giveToken, amount: f.giveAmount, hashlock, deadline }, stepper('make-status'));
    const offer = checkOffer({ ...terms, makerLock: String(lock.id), makerDeadline: lock.deadline });
    saveMade(hashlock, { secret, offer });
    showMyOffers();
    const link = linkFor(offer);
    $('link').value = link;
    share('Send this offer link to the other person:', link);
    await openSwap(link).catch(() => {});
    say('make-status', `Done: your coins are locked (lock ${lock.id}). Send the offer link below to the other person.`, 'ok');
  } catch (e) {
    say('make-status', f.give.kind === 'koinos' ? describeError(e, 'sign') : walletError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

for (const id of ['give-chain', 'want-chain']) $(id).addEventListener('change', () => { fillTokens(); disarm(); });
for (const id of ['give-token', 'give-amount', 'want-token', 'want-amount', 'maker-receive', 'taker-receive', 'koinos-rpc', 'koinos-contract', 'evm-rpc', 'evm-contract', 'koinos-wallet']) {
  $(id).addEventListener('input', disarm);
}

// ---------- open an offer ----------

function linkFor(offer, takerLock = null) {
  const u = new URL(window.location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('offer', encodeOffer(offer));
  if (takerLock) u.searchParams.set('taker', String(takerLock));
  return u.toString();
}

function share(what, link) {
  $('share-what').textContent = what;
  $('share-link').textContent = link;
  $('share-box').hidden = false;
}

function parseLink(text) {
  let u;
  try {
    u = new URL(String(text).trim(), window.location.href);
  } catch {
    throw new Error('Paste the whole link.');
  }
  const offer = decodeOffer(u.searchParams.get('offer') ?? '');
  const t = u.searchParams.get('taker');
  if (t !== null && !/^\d{1,20}$/.test(t)) throw new Error('This reply link is broken.');
  return { offer, takerLock: t ? BigInt(t) : null };
}

async function openSwap(text) {
  const { offer, takerLock } = parseLink(text);
  const give = chainView(offer.give.chain);
  const want = chainView(offer.want.chain);
  // the contracts named in a link must run the code published here, on the chains the page reaches
  await checkContract(give, offer.give.contract);
  await checkContract(want, offer.want.contract);
  const makerLock = await readLock(give, offer.give.contract, offer.makerLock);
  const takerLockRead = takerLock ? await readLock(want, offer.want.contract, takerLock) : null;
  const made = loadMade(offer.hashlock);
  const isMaker = Boolean(made) && await secretMatches(made.secret, offer.hashlock);
  if (isMaker && !sameTerms(made.offer, offer)) {
    throw new Error('This link changes the offer you made (amount, token, contract or an address). Don\'t claim with it: the other '
      + 'person may be trying to get your secret without paying. Open your own offer from "Your offers in this browser" instead.');
  }
  const secret = isMaker ? made.secret : '';
  state.swap = {
    offer, give, want, makerLock, takerLock: takerLockRead, role: isMaker ? 'maker' : 'taker', secret: isMaker ? secret : '', claimTried: isMaker && made.claimTried === true,
    giveMeta: await tokenMeta(give, offer.give.token), wantMeta: await tokenMeta(want, offer.want.token),
    giveNow: await nowOn(give), wantNow: await nowOn(want),
  };
  showSwap();
  return state.swap;
}

const STATE_WORDS = { 1: 'locked', 2: 'claimed', 3: 'refunded' };

function tokenText(chain, token) {
  if (chain.kind === 'evm' && sameAddress(token, NATIVE)) return `${chain.symbol} (the chain's own coin)`;
  return `${token}${knownToken(chain.key, token) ? '' : ' (not a token this page knows)'}`;
}

function unknownTokens(s) {
  const out = [];
  if (!knownToken(s.give.key, s.offer.give.token)) out.push(`The maker's token ${s.offer.give.token}`);
  if (!knownToken(s.want.key, s.offer.want.token)) out.push(`the taker's token ${s.offer.want.token}`);
  return out;
}

// One of the person's connected wallets on that chain?
function isMine(chain, address) {
  if (chain.kind === 'koinos') return state.kondor.some((a) => a.address === address);
  return Boolean(state.evm) && sameAddress(state.evm, address);
}

// The taker, before locking: the maker's lock matches the offer, AND it pays one of the taker's own wallets (a
// link can be forwarded, or made to pay someone else, so the person who locks must be the one who gets paid).
function takerProblems(s, lock = s.makerLock, now = s.giveNow) {
  const p = checkMakerLock(s.offer, lock, now);
  if (!isMine(s.give, s.offer.takerReceive)) {
    p.push(`The maker's coins go to ${s.offer.takerReceive}, which is not one of your connected wallets. Connect the wallet that `
      + `receives on ${s.give.label}, then open the link again. If it is not your address, this offer is not for you.`);
  }
  return p;
}

function riskAccepted() {
  if (!$('risk-box').hidden && !$('risk-ok').checked) throw new Error('Read the warning about the token and tick the box first. Nothing was sent.');
}

function showSwap() {
  const s = state.swap;
  const { offer } = s;
  const box = $('swap-box');
  const lines = [
    `You are the ${s.role === 'maker' ? 'maker (you made this offer)' : 'taker (someone sent you this offer)'}.`,
    `Maker gives ${amountText(BigInt(offer.give.amount), s.giveMeta)} on ${s.give.label}, to ${offer.takerReceive}.`,
    `Token: ${tokenText(s.give, offer.give.token)}`,
    `Taker gives ${amountText(BigInt(offer.want.amount), s.wantMeta)} on ${s.want.label}, to ${offer.makerReceive}.`,
    `Token: ${tokenText(s.want, offer.want.token)}`,
    `1. Maker's lock ${offer.makerLock}: ${STATE_WORDS[s.makerLock.state] ?? 'not found'}; deadline in ${timeLeft(s.makerLock.deadline - s.giveNow)}.`,
    s.takerLock
      ? `2. Taker's lock ${s.takerLock.id}: ${STATE_WORDS[s.takerLock.state] ?? 'not found'}; deadline in ${timeLeft(s.takerLock.deadline - s.wantNow)}.`
      : '2. Taker\'s lock: not made yet (or this is not the reply link).',
  ];
  box.replaceChildren(el('ul', {}, ...lines.map((t) => el('li', { text: t }))));
  const problems = s.role === 'taker' && !s.takerLock ? takerProblems(s) : [];
  if (problems.length) box.append(el('p', { class: 'warn', text: `Don't lock: ${problems.join(' ')}` }));
  const unknown = unknownTokens(s);
  $('risk-box').hidden = !unknown.length;
  $('risk-ok').checked = false;
  if (unknown.length) {
    box.append(el('p', { class: 'warn', text: `${unknown.join(' and ')} ${unknown.length > 1 ? 'are' : 'is'} not a token this page knows. Anyone can make a token `
      + 'with any name, like USDC or KOIN, that is worth nothing, and a fake token runs its own code in your transaction. Check the token '
      + 'address with someone you trust before you go on.' }));
  }
  showActions();
}

function actionButton(label, what, run, secondary = false) {
  const b = el('button', { type: 'button', class: secondary ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const key = JSON.stringify([what, $('link').value, $('koinos-wallet').value, state.evm]);
    if (state.armed?.what !== what || state.armed.key !== key) {
      state.armed = { what, key };
      say('action-status', `Press "${label}" again to open your wallet.`);
      return;
    }
    disarm();
    setBusy(true);
    try {
      const done = await run();
      showMyOffers();
      await openSwap($('link').value).catch(() => {});
      say('action-status', done, 'ok');
    } catch (e) {
      say('action-status', walletError(e), 'bad');
    } finally {
      setBusy(false);
    }
  });
  return b;
}

function showActions() {
  const s = state.swap;
  const { offer } = s;
  const out = [];
  const makerOpen = s.makerLock.state === 1;
  const takerOpen = s.takerLock?.state === 1;
  if (s.role === 'taker') {
    if (!s.takerLock && !takerProblems(s).length) {
      out.push(actionButton('Lock my side', 'take', async () => {
        riskAccepted();
        const fresh = await readLock(s.give, offer.give.contract, offer.makerLock);
        const p = takerProblems(s, fresh, await nowOn(s.give));
        if (p.length) throw new Error(`${p.join(' ')} Nothing was sent.`);
        const deadline = takerDeadline(fresh.deadline, await nowOn(s.want));
        const sender = walletOn(s.want);
        const lock = await lockOn(s.want, offer.want.contract, { sender, receiver: offer.makerReceive, token: offer.want.token, amount: BigInt(offer.want.amount), hashlock: offer.hashlock, deadline }, stepper('action-status'));
        const reply = linkFor(offer, lock.id);
        $('link').value = reply;
        share('Send this reply link back to the maker. Then come back here: once the maker claims, press Claim.', reply);
        return `Done: your coins are locked (lock ${lock.id}). Send the reply link below to the maker.`;
      }));
    }
    if (s.takerLock?.state === 2 && makerOpen) {
      out.push(actionButton('Claim', 'claim-give', async () => {
        const fresh = await readLock(s.want, offer.want.contract, s.takerLock.id);
        const secret = await secretFromTakerLock(offer, fresh);
        if (!secret) throw new Error('The secret is not public yet. Nothing was sent.');
        await claimOrRefund(s.give, offer.give.contract, offer.makerLock, secret, stepper('action-status'));
        return `Done: the maker's coins went to ${offer.takerReceive}.`;
      }));
    }
    if (takerOpen && s.wantNow >= s.takerLock.deadline) {
      out.push(actionButton('Refund my lock', 'refund-want', async () => {
        await claimOrRefund(s.want, offer.want.contract, s.takerLock.id, '', stepper('action-status'));
        return 'Done: your coins came back.';
      }, true));
    }
  } else {
    if (s.takerLock && takerOpen) {
      const p = checkTakerLock(offer, s.takerLock, s.wantNow, { retry: s.claimTried });
      if (p.length) $('swap-box').append(el('p', { class: 'warn', text: `Don't claim: ${p.join(' ')}` }));
      else {
        out.push(actionButton('Claim', 'claim-want', async () => {
          riskAccepted();
          const fresh = await readLock(s.want, offer.want.contract, s.takerLock.id);
          const q = checkTakerLock(offer, fresh, await nowOn(s.want), { retry: s.claimTried });
          if (q.length) throw new Error(`${q.join(' ')} Nothing was sent.`);
          // From here the secret may become public even if the claim fails, so a retry is allowed until the deadline.
          const saved = loadMade(offer.hashlock);
          if (saved) saveMade(offer.hashlock, { ...saved, claimTried: true });
          s.claimTried = true;
          try {
            await claimOrRefund(s.want, offer.want.contract, s.takerLock.id, s.secret, stepper('action-status'));
          } catch (e) {
            throw new Error(`${walletError(e)} If your claim reached the chain and failed there, your secret is public now: press Claim again `
              + `right away while the taker's lock is still open (${timeLeft(fresh.deadline - await nowOn(s.want))} left).`);
          }
          return `Done: you got the coins at ${offer.makerReceive}. The taker can now claim theirs.`;
        }));
      }
    }
    if (makerOpen && s.giveNow >= s.makerLock.deadline) {
      out.push(actionButton('Refund my lock', 'refund-give', async () => {
        await claimOrRefund(s.give, offer.give.contract, offer.makerLock, '', stepper('action-status'));
        return 'Done: your coins came back.';
      }, true));
    }
  }
  $('actions').replaceChildren(...out);
  if (!out.length) {
    let next = 'Nothing to do right now.';
    if (s.role === 'maker' && !s.takerLock) next = 'Waiting for the taker to lock and send you the reply link. Open it above.';
    if (s.role === 'taker' && takerOpen) next = 'Waiting for the maker to claim. Then open this link again and press Claim.';
    if (s.makerLock.state === 2 && s.takerLock?.state === 2) next = 'The swap is complete: both sides were paid.';
    say('action-status', next);
  }
}

$('open').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  say('swap-status', 'Reading both chains…');
  try {
    disarm();
    await openSwap($('link').value);
    say('swap-status', '');
  } catch (e) {
    $('swap-box').replaceChildren();
    $('actions').replaceChildren();
    say('swap-status', e.message, 'bad');
  } finally {
    setBusy(false);
  }
});
$('link').addEventListener('input', disarm);

// ---------- put the contract on a chain ----------

// The published builds, from this site. Koinos: checked against the pinned fingerprint before use. EVM: the new
// contract's code is checked against RUNTIME_CODE once it is on the chain (deployEvmHtlc).
async function loadBuild(chain) {
  if (chain.kind === 'koinos') {
    const res = await fetch('../lib/cross-chain-swap/htlc.wasm');
    if (!res.ok) throw new Error(`The contract build did not load (HTTP ${res.status}). Nothing was sent.`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
    if (sha !== TEMPLATE_SHA256) throw new Error('The contract build does not match its fingerprint. Nothing was sent.');
    return bytes;
  }
  const res = await fetch('../lib/cross-chain-swap/HtlcSwap.json');
  if (!res.ok) throw new Error(`The contract build did not load (HTTP ${res.status}). Nothing was sent.`);
  const build = await res.json();
  if (typeof build?.bytecode !== 'string') throw new Error('The contract build did not load. Nothing was sent.');
  return build.bytecode;
}

$('deploy').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  try {
    const chain = chainView($('deploy-chain').value);
    const onStep = stepper('deploy-status');
    if (chain.kind === 'koinos') {
      const account = $('deploy-account').value;
      if (!window.kondor || !account || !state.kondor.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
      if (!$('deploy-confirm').checked) throw new Error('Tick "I understand…" first.');
      if (account === $('koinos-wallet').value) throw new Error('Pick a NEW account, not your own wallet.');
      const r = await deployKoinosHtlc({ provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: window.kondor.getSigner(account), bytecode: await loadBuild(chain), onStep });
      $('koinos-contract').value = r.htlc;
      say('deploy-status', `Done: the swap contract on ${chain.label} is ${r.htlc}. Its address is filled in under "Nodes and contracts".`, 'ok');
    } else {
      if (!state.evm || !window.ethereum) throw new Error('Connect MetaMask first (section 1).');
      const r = await deployEvmHtlc({ wallet: window.ethereum, url: chain.rpc, chain, from: state.evm, bytecode: await loadBuild(chain), onStep });
      $('evm-contract').value = r.address;
      say('deploy-status', `Done: the swap contract on ${chain.label} is ${r.address}. Its address is filled in under "Nodes and contracts".`, 'ok');
    }
  } catch (e) {
    say('deploy-status', walletError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- the maker's own offers ----------

function showMyOffers() {
  const items = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(SECRET_PREFIX)) continue;
    const made = loadMade(key.slice(SECRET_PREFIX.length));
    let offer;
    try {
      offer = checkOffer(made?.offer);
    } catch {
      continue; // saved before its lock was read back: there is no lock number to open
    }
    const b = el('button', { type: 'button', class: 'secondary', text: 'Open' });
    b.addEventListener('click', () => {
      $('link').value = linkFor(offer);
      $('open').click();
    });
    items.push(el('li', {}, `${CHAINS[offer.give.chain].label} lock ${offer.makerLock} for ${CHAINS[offer.want.chain].label}, ends ${new Date(offer.makerDeadline).toLocaleString()} `, b));
  }
  $('my-offers').replaceChildren(...(items.length ? [el('p', { text: 'Your offers in this browser (to claim, or to refund after the deadline):' }), el('ul', {}, ...items)] : []));
}

// ---------- start ----------

fillChains();
showMyOffers();
const params = new URLSearchParams(window.location.search);
// Links never set nodes: a node chosen by someone else could show a lock that does not exist.
if (params.get('offer')) {
  $('link').value = window.location.href;
  say('swap-status', 'Press Open to read this offer from both chains.');
}
