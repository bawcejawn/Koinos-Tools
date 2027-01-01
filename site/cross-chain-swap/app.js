// Cross-chain swaps page. Builds each step here; the person's own wallets sign (Kondor for Koinos, MetaMask or
// another EIP-1193 wallet for EVM chains). This file never sees a private key. Everything from a link, the chain or
// the person is shown with textContent, never as HTML. Test networks, and mainnets only when the MAINNET switch in
// tools/cross-chain-swap/src/chains.js is on AND the person picks "Real money" (off by default, each visit).
// The swap secret is NEVER put in the browser's storage: it lives in this page's memory and in the swap backup the
// maker saves (a file or a copied line) before locking, and loads again to claim.

import { TimeoutProvider } from '../lib/tools/koilib-fixes/src/index.js';
import { describeError, formatAmount } from '../lib/tools/escrow/src/escrow.js';
import { CHAINS, DEPLOYMENTS, MAINNET, assertCanLock, assertListedContract, chainsFor, isMainnet } from '../lib/tools/cross-chain-swap/src/chains.js';
import {
  NATIVE, buildEvmApprove, canReceive, deployEvmHtlc, buildEvmLock, buildEvmRefund, checkEvmChain, evmFinalNow, evmNow, evmReceipt, evmRefundProblem, findEvmLock, lockIdFromReceipt, readEvmAllowance, readEvmHtlc,
  readEvmLock, readEvmToken, readHashlockUsed, sameAddress, sendEvmTx,
} from '../lib/tools/cross-chain-swap/src/evm.js';
import { SECOND_RPC, confirmLockOnSecondNode } from '../lib/tools/cross-chain-swap/src/second-node.js';
import * as koinos from '../lib/tools/cross-chain-swap/src/koinos.js';
import { claimSwap, payOutSwap } from '../lib/tools/cross-chain-swap/src/claim.js';
import {
  backupFileName, checkAddressFor, checkMakerLock, checkOffer, checkTokenFor, decodeBackup, decodeOffer, encodeBackup, encodeOffer, hashOf, knownToken,
  makerDeadlineFrom, newSecret, planActions, sameTerms, secretFromTakerLock, secretMayBePublic, takerDeadline, timeLeft,
} from '../lib/tools/cross-chain-swap/src/swap.js';
import { evmAccounts, kondorAccounts, usingPocket, walletReady, walletSigner } from '../assets/wallet.js';
import { el } from '../assets/dom.js';

const { TEMPLATE_SHA256, bothFinal, chainNow, deployKoinosHtlc, finalityProblem, koinosFinalNow, findKoinosLock, readKoinosHtlc, readKoinosLock, readTokenMeta, sendKoinosAction } = koinos;
const $ = (id) => document.getElementById(id);
// backups: hashlock -> { secret, offer }, in this page's memory only (gone when the tab closes, by design).
// found: hashlocks whose lock was seen on the chain, so a new offer is no longer held back for them.
// unread: offers whose lock left the wallet but whose lock number is not known yet (hashlock -> terms, no secret).
// claimsSent: hashlocks whose claim this page's wallet sent (or the person ticked that one was sent), in memory only.
const state = { kondor: [], evm: '', busy: false, armed: null, swap: null, backups: new Map(), claimsSent: new Set(), unread: new Map(), found: new Set(), noted: true, network: 'test' };
const plain = (t, max = 40) => String(t ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, max);

// What the maker made, WITHOUT the secret, so "Your offers in this browser" can list them. Never trusted for a
// claim: the terms come from the swap backup (the taker writes reply links, and other pages on this site share
// this storage). Whether a claim was tried is kept in memory only, for the same reason.
const NOTE_PREFIX = 'koinos-tools:cross-chain-swap:offer:';
const OLD_SECRET_PREFIX = 'koinos-tools:cross-chain-swap:secret:';
function saveNote(hashlock, note) {
  try {
    localStorage.setItem(`${NOTE_PREFIX}${hashlock}`, JSON.stringify({ offer: note.offer, sent: note.sent === true }));
    return true;
  } catch {
    return false; // blocked or full: the offer goes on, only "My offers" can't list it later
  }
}
const forgetNote = (hashlock) => { try { localStorage.removeItem(`${NOTE_PREFIX}${hashlock}`); } catch {} };
function loadNote(hashlock) {
  try {
    const n = JSON.parse(localStorage.getItem(`${NOTE_PREFIX}${hashlock}`) ?? 'null');
    return n && n.offer && typeof n.offer === 'object' ? n : null;
  } catch {
    return null;
  }
}
// Version 1 of this page kept secrets in localStorage (test networks only). They are removed on sight.
// Every key this browser keeps for this site (none when the browser blocks storage).
function storedKeys() {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k) => typeof k === 'string');
  } catch {
    return [];
  }
}
function forgetOldSecrets() {
  const old = storedKeys().filter((k) => k.startsWith(OLD_SECRET_PREFIX));
  for (const k of old) localStorage.removeItem(k);
  return old.length;
}

function say(id, text, kind = '') {
  const box = $(id);
  box.className = `result${kind ? ` ${kind}` : ''}`;
  box.textContent = text;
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
  if (isMainnet(c)) return { ...c };
  if (c.kind === 'koinos') {
    const rpc = custom('koinos-rpc') || c.rpc;
    if (!rpc) throw new Error('Type the Koinos test node address under "Nodes and contracts".');
    return { ...c, rpc };
  }
  if (c.key === 'evm-31337') return { ...c, rpc: custom('evm-rpc') || c.rpc };
  return { ...c };
}

const kProvider = (rpc) => new TimeoutProvider([rpc]);

// side: 'give' or 'want' (each side has its own field, so both sides can be EVM chains)
function contractFor(key, side) {
  if (DEPLOYMENTS[key]) return DEPLOYMENTS[key];
  const c = CHAINS[key];
  if (isMainnet(c)) throw new Error(`No swap contract is listed for ${c.label} yet.`);
  const typed = $(`${side}-contract`).value.trim();
  if (!typed) throw new Error(`No swap contract is listed for ${c.label} yet. Type its address under "Nodes and contracts".`);
  return typed;
}

async function checkContract(chain, address) {
  // on a mainnet only the listed contract, never an address from a link, even with the same code (audit AFP-O01)
  try {
    assertListedContract(chain, address);
  } catch (e) {
    throw new Error(`${chain.label}: ${e.message}`);
  }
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

// AB-110: the time of the chain's newest final block (EVM: 'finalized'; Koinos: last irreversible block), and with a
// second node the earlier of the two, so a lock counts as final only when both nodes say so.
const finalOn = (chain) => (chain.kind === 'koinos' ? koinosFinalNow(kProvider(chain.rpc)) : evmFinalNow(chain.rpc));
async function finalOnBoth(chain) {
  const second = secondRpc(chain);
  return bothFinal(await finalOn(chain), second ? await finalOn({ ...chain, rpc: second }) : undefined);
}

async function readLock(chain, contract, id) {
  return chain.kind === 'koinos' ? readKoinosLock({ provider: kProvider(chain.rpc), address: contract, id }) : readEvmLock(chain.rpc, contract, id);
}

// AB-148: the second node of a chain (another operator; required on a mainnet, none on test networks).
const secondRpc = (chain) => SECOND_RPC[chain.key] ?? '';

// AB-148: reads `lock` again on the chain's second node and stops on any difference, before a step that gives value
// away. Returns the later of the two nodes' times.
async function confirmOnSecondNode(chain, contract, id, lock, now) {
  const second = secondRpc(chain);
  if (second) {
    if (chain.kind === 'evm') await checkEvmChain(second, chain);
    else if (String(await kProvider(second).getChainId()) !== String(await kProvider(chain.rpc).getChainId())) throw new Error('The second node is on another chain. Nothing was sent.');
  }
  const other = { ...chain, rpc: second };
  return confirmLockOnSecondNode({ chain, firstUrl: chain.rpc, secondUrl: second, lock, now, readSecond: () => readLock(other, contract, id), nowSecond: () => nowOn(other) });
}

// AB-149: a note that this browser sent a taker lock for a hashlock (no secret in it), kept BEFORE waiting for the
// chain, so a failed wait or a reopened link never offers a second lock.
const SENT_PREFIX = 'koinos-tools:cross-chain-swap:taker-sent:';
const SENT_DAYS = 3;
const forgetLockSent = (hashlock) => { try { localStorage.removeItem(`${SENT_PREFIX}${hashlock}`); } catch {} };
function noteLockSent(hashlock, hash = '') {
  const sent = { at: Date.now(), hash: /^0x[0-9a-f]{64}$/i.test(hash) ? hash : '' };
  try { localStorage.setItem(`${SENT_PREFIX}${hashlock}`, JSON.stringify(sent)); } catch {}
}
// The note, or null. A note whose EVM lock failed on chain, or that is older than NOTE_STALE_MS while no lock showed up
// (the caller looked first), is dropped, so a refused or never-mined lock never blocks the taker for days.
const NOTE_STALE_MS = 15 * 60_000;
async function lockSentNote(hashlock, chain) {
  const key = `${SENT_PREFIX}${hashlock}`;
  let n;
  try { n = JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { n = null; }
  if (!n || !(Date.now() - Number(n.at) < SENT_DAYS * 86_400_000)) return null;
  const hash = /^0x[0-9a-f]{64}$/i.test(String(n.hash)) ? n.hash : '';
  let failed = false;
  if (hash && chain?.kind === 'evm') {
    const r = await evmReceipt(chain.rpc, hash).catch(() => undefined);
    failed = r?.status === '0x0' || (r === null && Date.now() - Number(n.at) > NOTE_STALE_MS);
  } else failed = Date.now() - Number(n.at) > NOTE_STALE_MS;
  if (failed) {
    try { localStorage.removeItem(key); } catch {}
    return null;
  }
  return `sent ${new Date(Number(n.at)).toLocaleString()}${hash ? `, transaction ${hash}` : ''}`;
}

// AB-149: this taker's own lock for the offer, if one is on the chain already: { lock } or { used: true } (the EVM
// contract says the hashlock was used, but the lock is not among the newest) or {} (none). Sender: the connected
// wallet on the want side; none connected: {}.
async function findMyLock(chain, contract, hashlock) {
  let sender;
  try { sender = walletOn(chain); } catch { return {}; }
  if (chain.kind === 'koinos') {
    const lock = await findKoinosLock({ provider: kProvider(chain.rpc), address: contract, sender, hashlock, depth: 60 });
    return lock ? { lock } : {};
  }
  const lock = await findEvmLock({ url: chain.rpc, contract, sender, hashlock, depth: 60 });
  if (lock) return { lock };
  return (await readHashlockUsed(chain.rpc, contract, sender, hashlock)) ? { used: true } : {};
}

// "2.5" with `decimals` -> base units (Koinos tokens: at most 2^64 - 1).
// A comma only groups thousands, and only before a dot (1,000.5). "0,5", "12,50" or "1.000,5" (the comma as the
// decimal mark, as on many phone keyboards) would read as a very different number, and "1,500" could mean 1500 or
// 1.5: all are refused, never guessed (audit AB-037).
function parseUnits(text, decimals, kind) {
  const typed = String(text ?? '').trim().replace(/[_\s]/g, '');
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(typed)) throw new Error('Use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500).');
  const s = typed.replace(/,/g, '');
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
    if (usingPocket()) throw new Error('Cross-chain swaps here use test networks for now, and Pocket Signer signs on Koinos mainnet only. Connect Kondor for this page.');
    if (!walletReady()) throw new Error('Kondor is not installed. Install it, reload this page and try again.');
    const accounts = await kondorAccounts();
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
    const accounts = await evmAccounts();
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
  if (!w || !state.kondor.some((a) => a.address === w) || !walletReady()) throw new Error('Connect Kondor and pick your Koinos wallet first (section 1).');
  return w;
}
function evmWallet() {
  if (!state.evm || !window.ethereum) throw new Error('Connect MetaMask first (section 1).');
  return state.evm;
}
const walletOn = (chain) => (chain.kind === 'koinos' ? koinosWallet() : evmWallet());

// Locks `amount` of `token` on `chain`. Returns the lock as read back.
// onLockSent(hash?): called once the LOCK itself (never the approval before it) was accepted by the node (AB-149).
async function lockOn(chain, contract, { sender, receiver, token, amount, hashlock, deadline }, onStep, onLockSent = () => {}) {
  if (chain.kind === 'koinos') {
    const r = await sendKoinosAction({
      provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: walletSigner(sender), htlc: contract, action: 'lock',
      args: { sender, receiver, token, amount, hashlock, deadline }, chain, onStep: (x) => { if (x === 'wait') onLockSent(); onStep(x); },
    }).catch((e) => { if (e?.unconfirmed) onLockSent(); throw e; }); // the node may have taken it before the answer got lost
    return r.lock;
  }
  assertCanLock(chain, { contract });
  if (!sameAddress(token, NATIVE)) {
    const allowed = await readEvmAllowance(chain.rpc, token, sender, contract);
    if (allowed < amount) await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from: sender, tx: buildEvmApprove(token, contract, amount), onStep });
  }
  const r = await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from: sender, tx: buildEvmLock(contract, { receiver, token, amount, hashlock, deadlineMs: deadline }), onStep: (x, info) => { if (x === 'wait') onLockSent(info?.hash); onStep(x); } });
  const id = lockIdFromReceipt(r.receipt, contract);
  try {
    return await readEvmLock(chain.rpc, contract, id);
  } catch (e) { // the lock is on the chain: never words that invite a second one
    throw Object.assign(new Error(`Your lock was made (lock ${id}, transaction ${r.hash}), but it could not be read back yet. Don't send it again: that would lock a second amount.`, { cause: e }), { unconfirmed: true, landed: true, transactionId: r.hash });
  }
}

// The claim step is one function in tools/cross-chain-swap/src/claim.js (easy for another app to wrap).
// secretPublic: the secret is already on a chain (the taker's claim, or the maker's retry). offer: the terms from
// the maker's swap backup (a first claim must pay exactly these).
// AB-148: a first claim reads the lock again on the chain's second node (required on a mainnet).
function claim(chain, contract, id, secret, secretPublic, onStep, offer) {
  const second = secondRpc(chain);
  if (chain.kind === 'koinos') {
    const payer = koinosWallet();
    return claimSwap({
      chain, contract, id, secret, secretPublic, offer, onStep, provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: walletSigner(payer), koinos,
      ...(second ? { secondNodeUrl: second, secondProvider: kProvider(second) } : {}),
    });
  }
  return claimSwap({ chain, contract, id, secret, secretPublic, offer, onStep, url: chain.rpc, wallet: window.ethereum, from: evmWallet(), ...(second ? { secondUrl: second } : {}) });
}
// The maker's offer for a first claim: the backup's own terms, never the link's.
const backupOffer = (offer) => {
  const b = state.backups.get(offer.hashlock);
  return b ? checkOffer({ makerLock: '1', makerDeadline: 1, ...b.offer }) : null;
};

async function refund(chain, contract, id, onStep) {
  if (chain.kind === 'koinos') {
    const payer = koinosWallet();
    await sendKoinosAction({
      provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: walletSigner(payer), htlc: contract, action: 'refund', id, chain,
      check: (l, now) => {
        if (l.state !== 1) throw new Error('This lock is already closed. Nothing was sent.');
        if (now < l.deadline) throw new Error('Refunds open at the deadline. Nothing was sent.');
      },
      onStep,
    });
    return;
  }
  const l = await readEvmLock(chain.rpc, contract, id);
  if (l.state !== 1) throw new Error('This lock is already closed. Nothing was sent.');
  if (await evmNow(chain.rpc) < l.deadline) throw new Error('Refunds open at the deadline. Nothing was sent.');
  // AB-110: the deadline must be in a final block too, or the claim could still land before it
  const notFinal = await evmRefundProblem(chain.rpc, contract, id);
  if (notFinal) throw new Error(`${notFinal} Nothing was sent.`);
  await sendEvmTx({ wallet: window.ethereum, url: chain.rpc, chain, from: evmWallet(), tx: buildEvmRefund(contract, id), onStep });
}

// Fix 3, before anything is locked: would each token pay its receiver now (a frozen USDC address can't be paid)?
// EVM only (Koinos mainnet allows KOIN only, which can't freeze). amount 0 still meets USDC's freeze check.
async function payableProblems(list) {
  const p = [];
  for (const { chain, contract, token, to, amount } of list) {
    if (chain.kind !== 'evm') continue;
    const r = await canReceive(chain.rpc, { contract, token, to, amount });
    if (!r.ok) p.push(r.reason);
  }
  return p;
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
  const list = chainsFor(state.network);
  for (const id of ['give-chain', 'want-chain']) {
    $(id).replaceChildren(...list.map((c) => el('option', { value: c.key, text: c.label })));
  }
  const koinosFirst = list.find((c) => c.kind === 'koinos');
  const evmFirst = list.find((c) => c.kind === 'evm' && c.chainId !== 31337) ?? list.find((c) => c.kind === 'evm');
  if (koinosFirst) $('give-chain').value = koinosFirst.key;
  if (evmFirst) $('want-chain').value = evmFirst.key;
  fillTokens();
}

// Mainnet chains are listed for putting a swap contract on chain only with ?deploy=mainnet (the link Carl
// uses when he uploads them), so nobody picks a real-money network by mistake while swaps are off (UX fix 13).
function fillDeployChains() {
  const dsel = $('deploy-chain');
  const withMainnets = mainnetReady() || new URLSearchParams(location.search).get('deploy') === 'mainnet';
  for (const c of Object.values(CHAINS)) {
    if (DEPLOYMENTS[c.key]) continue;
    if (isMainnet(c) && !withMainnets) continue;
    dsel.append(el('option', { value: c.key, text: isMainnet(c) ? `${c.label} (MAINNET, real money)` : c.label }));
  }
}

// While mainnet swaps are off, the "Real money" choices are not shown at all: only the plain note is.
function hideMainnetChoices() {
  if (mainnetReady()) return;
  for (const id of ['net-main', 'mainnet-ok']) $(id).closest('label').hidden = true;
}

// The mainnet switch on the page: off by default on every visit. It can only be turned on when the switch in
// chains.js is on and a mainnet contract is listed.
function mainnetReady() {
  return MAINNET.swaps === true && chainsFor('mainnet').length >= 2;
}
function setNetwork(network) {
  if (network === 'mainnet' && (!mainnetReady() || !$('mainnet-ok').checked)) {
    $('net-test').checked = true;
    say('network-status', mainnetReady() ? 'Tick the box first: real money can be lost to mistakes.' : 'Mainnet swaps are switched off for now.', 'bad');
    return;
  }
  state.network = network;
  disarm();
  fillChains();
  say('network-status', network === 'mainnet' ? 'REAL MONEY: mainnet swaps are on for this visit.' : '', network === 'mainnet' ? 'bad' : '');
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
  if (give.network !== state.network || want.network !== state.network) throw new Error('Pick the chains again.');
  if (give.key === want.key) throw new Error('Pick two different chains (for a swap on one chain, use the escrow).');
  if (give.kind === want.kind && give.kind === 'koinos') throw new Error('One side must be on another chain.');
  const giveToken = checkTokenFor(give.key, $('give-token').value);
  const wantToken = checkTokenFor(want.key, $('want-token').value);
  const [giveContract, wantContract] = [await checkContract(give, contractFor(give.key, 'give')), await checkContract(want, contractFor(want.key, 'want'))];
  const giveMeta = await tokenMeta(give, giveToken);
  const wantMeta = await tokenMeta(want, wantToken);
  const giveAmount = parseUnits($('give-amount').value, giveMeta.decimals, give.kind);
  const wantAmount = parseUnits($('want-amount').value, wantMeta.decimals, want.kind);
  const makerReceive = checkAddressFor(want.key, $('maker-receive').value, 'your receiving address');
  const takerReceive = checkAddressFor(give.key, $('taker-receive').value, 'their receiving address');
  const sender = walletOn(give);
  if (give.kind === 'koinos' ? sender === takerReceive : sameAddress(sender, takerReceive)) throw new Error('Their receiving address is your own wallet.');
  assertCanLock(give);
  assertCanLock(want);
  if (isMainnet(give) && (!knownToken(give.key, giveToken) || !knownToken(want.key, wantToken))) throw new Error('On mainnet only each chain\'s own coin, USDC and KOIN can be swapped.');
  const p = await payableProblems([
    { chain: give, contract: giveContract, token: giveToken, to: takerReceive, amount: 0n },
    { chain: want, contract: wantContract, token: wantToken, to: makerReceive, amount: 0n },
  ]);
  if (p.length) throw new Error(`${p.join(' ')} Nothing was sent.`);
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
  // a lock that was sent but not read back yet may hold coins: never invite a second one
  if (unreadOffers().some((o) => o.give.chain === f.give.key && !state.found.has(o.hashlock))) {
    say('make-status', 'You sent a lock whose number is not known yet. Go to step 3 and press "Look for my lock" first, so you don\'t lock a second amount. Nothing new was sent.', 'bad');
    setBusy(false);
    return;
  }
  const key = makeKey(f);
  if (state.armed?.what !== 'make' || state.armed.key !== key) {
    $('make-review').replaceChildren(el('ul', {},
      el('li', { text: `You lock ${amountText(f.giveAmount, f.giveMeta)} on ${f.give.label} now, for ${f.takerReceive}, for 48 hours.` }),
      el('li', { text: `You get ${amountText(f.wantAmount, f.wantMeta)} on ${f.want.label}, at ${f.makerReceive}, once they lock it and you claim it.` }),
      el('li', { text: 'If they never lock, you get your coins back after 48 hours (press Refund).' })));
    // the secret and its backup, made now, so the person saves the backup BEFORE anything is locked
    const secret = newSecret();
    const hashlock = await hashOf(secret);
    const terms = {
      v: 1, give: { chain: f.give.key, contract: f.giveContract, token: f.giveToken, amount: String(f.giveAmount) },
      want: { chain: f.want.key, contract: f.wantContract, token: f.wantToken, amount: String(f.wantAmount) },
      makerReceive: f.makerReceive, takerReceive: f.takerReceive, hashlock,
    };
    const backup = await encodeBackup({ secret, offer: terms });
    showBackup(backup, hashlock);
    state.armed = { what: 'make', key, secret, hashlock, terms };
    say('make-status', 'Read the summary and save your swap backup (Download or Copy), tick the box, then press "Lock and make the offer" again.');
    setBusy(false);
    return;
  }
  if (!$('backup-saved').checked) {
    say('make-status', 'Save your swap backup first (Download or Copy) and tick "I saved my swap backup". Nothing was sent.', 'bad');
    setBusy(false);
    return;
  }
  const { secret, hashlock, terms } = state.armed;
  disarm();
  let at = 'check';
  const step = stepper('make-status');
  // Once the lock has left the wallet, "Your offers in this browser" can find it again, whatever fails after that.
  const lockSent = () => { state.unread.set(hashlock, terms); saveNote(hashlock, { offer: terms, sent: true }); };
  try {
    state.backups.set(hashlock, { secret, offer: terms });
    const deadline = makerDeadlineFrom(await nowOn(f.give));
    const lock = await lockOn(f.give, f.giveContract, { sender: f.sender, receiver: f.takerReceive, token: f.giveToken, amount: f.giveAmount, hashlock, deadline }, (x) => { at = x; if (x === 'send') lockSent(); step(x); }, lockSent);
    const noted = offerLocked(terms, lock);
    hideBackup();
    await openSwap($('link').value).catch(() => {});
    say('make-status', `Done: your coins are locked (lock ${lock.id}). Send the offer link below to the other person.${noted ? '' : ' This browser could not remember the offer, so keep a copy of the link and of your swap backup.'}`, 'ok');
  } catch (e) {
    // its block refused it, or the node refused to take it: there is no lock to find
    if (e?.revertedInBlock || (at === 'send' && !e?.unconfirmed)) { state.unread.delete(hashlock); forgetNote(hashlock); }
    const words = f.give.kind === 'koinos' ? describeError(e, at) : walletError(e);
    const find = state.unread.has(hashlock) ? ' Wait a minute, then go to step 3 and press "Look for my lock". Keep your swap backup.' : '';
    say('make-status', `${words}${find}`, 'bad');
    showMyOffers();
  } finally {
    setBusy(false);
  }
});

// The maker's lock is on the chain and its number is known: note the offer and show its link. Returns whether the
// browser could remember it.
function offerLocked(terms, lock) {
  const offer = rememberLock(terms, lock);
  const link = linkFor(offer);
  $('link').value = link;
  share('Send this offer link to the other person:', link);
  return state.noted;
}
function rememberLock(terms, lock) {
  const offer = checkOffer({ ...terms, makerLock: String(lock.id), makerDeadline: lock.deadline });
  state.noted = saveNote(offer.hashlock, { offer });
  if (!state.noted) forgetNote(offer.hashlock); // storage full: the old "not known yet" note must not stay
  state.unread.delete(offer.hashlock);
  // the lock number and deadline join the backup in memory, so a reply link can't point at another lock
  const made = state.backups.get(offer.hashlock);
  if (made) state.backups.set(offer.hashlock, { ...made, offer });
  showMyOffers();
  return offer;
}

// An offer whose lock was sent but never read back: finds the lock on the chain by the maker's wallet and the hashlock.
const LOOK_DEPTH = 200; // newest locks looked at: the maker may come back a day later
async function findMakerLock(terms) {
  const give = chainView(terms.give.chain);
  await checkContract(give, terms.give.contract);
  const sender = walletOn(give); // says which wallet to connect
  const { hashlock } = terms;
  const contract = terms.give.contract;
  let lock;
  if (give.kind === 'evm') {
    // the contract itself says whether this hashlock was locked, so a search that fails is never "no lock"
    if (!await readHashlockUsed(give.rpc, contract, sender, hashlock)) return null;
    state.found.add(hashlock);
    lock = await findEvmLock({ url: give.rpc, contract, sender, hashlock, depth: LOOK_DEPTH }).catch(() => null);
    if (!lock) throw new Error('Your lock is on the chain, but its number could not be read. Don\'t lock again: look again in a minute. Your wallet\'s transaction shows the number too.');
  } else {
    lock = await findKoinosLock({ provider: kProvider(give.rpc), address: contract, sender, hashlock, depth: LOOK_DEPTH });
    if (!lock) return null;
    state.found.add(hashlock);
  }
  const same = give.kind === 'koinos' ? (x, y) => x === y : sameAddress;
  if (!same(lock.receiver, terms.takerReceive) || !same(lock.token, terms.give.token) || String(lock.amount) !== terms.give.amount) {
    throw new Error(`Lock ${lock.id} was found, but it does not match this offer, so no link was made. Load your swap backup and look again. Don't lock again.`);
  }
  return lock;
}

// The swap backup: shown as text with Copy, and as a file to download. Never written to the browser's storage.
function showBackup(text, hashlock) {
  $('backup').textContent = text;
  const blob = new Blob([`${text}\n`], { type: 'text/plain' });
  const a = $('backup-download');
  if (a.href.startsWith('blob:')) URL.revokeObjectURL(a.href);
  a.href = URL.createObjectURL(blob);
  a.download = backupFileName(hashlock);
  $('backup-saved').checked = false;
  $('backup-box').hidden = false;
}
function hideBackup() {
  $('backup').textContent = '';
  $('backup-box').hidden = true;
  $('backup-saved').checked = false;
}

// A changed form makes a new secret on the next press: the old backup is taken off the screen.
const formChanged = () => { if (state.armed?.what === 'make') hideBackup(); disarm(); };
for (const id of ['give-chain', 'want-chain']) $(id).addEventListener('change', () => { fillTokens(); formChanged(); });
for (const id of ['give-token', 'give-amount', 'want-token', 'want-amount', 'maker-receive', 'taker-receive', 'koinos-rpc', 'give-contract', 'want-contract', 'evm-rpc', 'koinos-wallet']) {
  $(id).addEventListener('input', formChanged);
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
  // Mainnet offers open only while the switch is on and "Real money" is picked; claims and refunds of locks made
  // before a switch-off still work from "Get coins back" (lock numbers), which never needs the switch.
  // A mainnet offer opens whatever the switch says, so its locks can always be claimed or refunded; only a NEW
  // lock needs the switch (canLock below, and assertCanLock in the library). It opens only with the listed
  // contracts, though: parseLink (checkOffer) and checkContract refuse any other address (AFP-O01).
  const mainnet = isMainnet(CHAINS[offer.give.chain]);
  if (mainnet && state.network !== 'mainnet') say('network-status', 'This is a MAINNET (real money) swap.', 'bad');
  const give = chainView(offer.give.chain);
  const want = chainView(offer.want.chain);
  // the contracts named in a link must run the code published here, on the chains the page reaches
  await checkContract(give, offer.give.contract);
  await checkContract(want, offer.want.contract);
  const makerLock = await readLock(give, offer.give.contract, offer.makerLock);
  const takerLockRead = takerLock ? await readLock(want, offer.want.contract, takerLock) : null;
  // the maker is whoever loaded this offer's swap backup (decodeBackup checked its secret opens the hashlock)
  const made = state.backups.get(offer.hashlock);
  const isMaker = Boolean(made);
  if (isMaker && !sameTerms(made.offer, offer)) {
    throw new Error('This link changes the offer you made (amount, token, contract or an address). Don\'t claim with it: the other '
      + 'person may be trying to get your secret without paying. Open your own offer from "Your offers in this browser" instead.');
  }
  const role = isMaker ? 'maker' : isMine(give, offer.takerReceive) ? 'taker' : 'viewer';
  // AB-149: the plain offer link reopened by a taker who locked already: show that lock, never "Lock my side" again
  let takerLockFound = takerLockRead;
  let takerLockSent = null;
  if (role === 'taker' && !takerLockRead) {
    // a busy node must not stop the offer from opening: "Lock my side" checks again (and the contract refuses anyway)
    const mine = await findMyLock(want, offer.want.contract, offer.hashlock).catch(() => ({ unknown: true }));
    if (mine.lock) {
      takerLockFound = mine.lock;
      $('link').value = linkFor(offer, mine.lock.id);
    } else if (mine.used) takerLockSent = 'the swap contract says so';
    else takerLockSent = await lockSentNote(offer.hashlock, mine.unknown ? null : want);
  }
  state.swap = {
    offer, give, want, makerLock, takerLock: takerLockFound, takerLockSent, role, secret: isMaker ? made.secret : '', claimTried: isMaker && state.claimsSent.has(offer.hashlock), canLock: !mainnet || mainnetReady(),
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
    s.role === 'maker' ? 'You are the maker (you made this offer; your swap backup is loaded).'
      : s.role === 'taker' ? 'You are the taker (someone sent you this offer).'
        : 'You are looking at this swap (none of your connected wallets is the taker, and no swap backup is loaded).',
    `Maker gives ${amountText(BigInt(offer.give.amount), s.giveMeta)} on ${s.give.label}, to ${offer.takerReceive}.`,
    `Token: ${tokenText(s.give, offer.give.token)}`,
    `Taker gives ${amountText(BigInt(offer.want.amount), s.wantMeta)} on ${s.want.label}, to ${offer.makerReceive}.`,
    `Token: ${tokenText(s.want, offer.want.token)}`,
    `1. Maker's lock ${offer.makerLock}: ${STATE_WORDS[s.makerLock.state] ?? 'not found'}; deadline in ${timeLeft(s.makerLock.deadline - s.giveNow)}.${waitingText(s.makerLock)}`,
    s.takerLock
      ? `2. Taker's lock ${s.takerLock.id}: ${STATE_WORDS[s.takerLock.state] ?? 'not found'}; deadline in ${timeLeft(s.takerLock.deadline - s.wantNow)}.${waitingText(s.takerLock)}`
      : '2. Taker\'s lock: not made yet (or this is not the reply link).',
  ];
  box.replaceChildren(el('ul', {}, ...lines.map((t) => el('li', { text: t }))));
  if (s.role === 'viewer' && !s.takerLock && s.makerLock.state === 1) {
    box.append(el('p', { class: 'warn', text: `The maker's coins go to ${s.offer.takerReceive}, which is not one of your connected wallets. Connect the wallet `
      + `that receives on ${s.give.label}, then open the link again. If it is not your address, this offer is not for you. If you made this offer, load your swap backup.` }));
  }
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

function waitingText(lock) {
  return lock?.payout === 2 ? ' Its payment is WAITING: the token refused it (a frozen address or paused transfers). Retry it later.' : '';
}

function actionButton(label, what, run, secondary = false) {
  const b = el('button', { type: 'button', class: secondary ? 'secondary' : '', text: label });
  b.addEventListener('click', async () => {
    if (state.busy) return;
    const key = JSON.stringify([what, $('link').value, $('koinos-wallet').value, state.evm]);
    if (state.armed?.what !== what || state.armed.key !== key) {
      state.armed = { what, key };
      const hurry = what === 'claim-want' && state.swap?.claimTried ? ' Do it right away: a claim was sent before, so your secret may be public.' : '';
      say('action-status', `Press "${label}" again to open your wallet.${hurry}`);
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

// What each button does. Which buttons show is decided by planActions (tools/cross-chain-swap/src/swap.js).
function runAction(id) {
  const s = state.swap;
  const { offer } = s;
  const step = stepper('action-status');
  const RUN = {
    take: async () => {
      riskAccepted();
      const fresh = await readLock(s.give, offer.give.contract, offer.makerLock);
      // AB-148: the maker's lock must read the same on a second node before real coins are locked for it
      const giveNow = await confirmOnSecondNode(s.give, offer.give.contract, offer.makerLock, fresh, await nowOn(s.give));
      const p = takerProblems(s, fresh, giveNow);
      if (p.length) throw new Error(`${p.join(' ')} Nothing was sent.`);
      // AB-110: lock only for a maker's lock in a final block (both nodes), so it can't be undone after you lock
      const notFinal = finalityProblem(fresh, await finalOnBoth(s.give));
      if (notFinal) throw new Error(`${notFinal} Nothing was sent.`);
      // AB-149: never a second lock for one offer (one secret would open both)
      const mine = await findMyLock(s.want, offer.want.contract, offer.hashlock);
      if (mine.lock || mine.used || await lockSentNote(offer.hashlock, s.want)) throw new Error('You already sent your lock for this offer. Don\'t lock again: open the link again in a minute to see it. Nothing was sent.');
      const pay = await payableProblems([
        { chain: s.give, contract: offer.give.contract, token: offer.give.token, to: offer.takerReceive, amount: BigInt(offer.give.amount) },
        { chain: s.want, contract: offer.want.contract, token: offer.want.token, to: offer.makerReceive, amount: 0n },
      ]);
      if (pay.length) throw new Error(`${pay.join(' ')} Don't lock this swap now. Nothing was sent.`);
      const deadline = takerDeadline(fresh.deadline, await nowOn(s.want));
      const sender = walletOn(s.want);
      // AB-149: the note is kept as soon as the node took the lock (EVM: with its hash), before waiting for the chain
      const lock = await lockOn(s.want, offer.want.contract, { sender, receiver: offer.makerReceive, token: offer.want.token, amount: BigInt(offer.want.amount), hashlock: offer.hashlock, deadline }, step, (hash) => noteLockSent(offer.hashlock, hash))
        // refused by its block: no lock was made, so the note must not keep the taker from trying again
        .catch((e) => { if (e?.revertedInBlock) forgetLockSent(offer.hashlock); throw e; });
      const reply = linkFor(offer, lock.id);
      $('link').value = reply;
      share('Send this reply link back to the maker. Then come back here: once the maker claims, press Claim.', reply);
      return `Done: your coins are locked (lock ${lock.id}). Send the reply link below to the maker.`;
    },
    'claim-want': async () => {
      // EVM wallets sign and send in one call: once the wallet was asked, only a clear "no" means nothing was sent.
      let sent = false;
      let asked = false;
      const before = s.claimTried === true; // an earlier press sent a claim
      let lock = s.takerLock;
      const mark = () => { sent = true; state.claimsSent.add(offer.hashlock); s.claimTried = true; }; // claimTried: the very next press is a retry
      const marking = (x) => { if (x === 'send' || x === 'wait') mark(); if (x === 'sign' && s.want.kind === 'evm') asked = true; step(x); };
      const paid = (waiting) => (waiting
        ? 'Claimed: the swap counts, and the taker can now claim theirs. But the token refused to pay you right now (frozen or paused): press "Retry" later.'
        : `Done: you got the coins at ${offer.makerReceive}. The taker can now claim theirs.`);
      try {
        riskAccepted();
        // the maker trusts the backup's terms: the lock must pay what the backup asks, with time to spare
        const fresh = await readLock(s.want, offer.want.contract, s.takerLock.id);
        lock = fresh;
        // an earlier claim whose result could not be read went through after all
        if (fresh.state === 2) return paid(fresh.payout === 2);
        const q = planActions({ ...s, takerLock: fresh, wantNow: await nowOn(s.want), takerProblems: [] });
        if (!q.actions.some((a) => a.id === 'claim-want')) throw new Error(`${q.warnings.join(' ')} Nothing was sent.`.trim());
        // Once the claim has left the wallet, the secret may be public even if the claim fails: a retry is then
        // allowed until the deadline. Marked only from the 'send' / 'wait' step on (a "no" in the wallet is no claim).
        const retry = secretMayBePublic(s);
        const r = await claim(s.want, offer.want.contract, s.takerLock.id, s.secret, retry, marking, backupOffer(offer));
        return paid(r.payout === 'waiting');
      } catch (e) {
        if (!sent && asked && !/You said no in your wallet/.test(walletError(e)) && !/Nothing was sent/.test(String(e?.message))) mark();
        if (!sent && !before) throw e;
        // The secret may be public, from this press or an earlier one. This warning must show whatever failed, also when
        // the node is down. "No longer open" is said only when the chain itself says so: this device's clock may be wrong,
        // and a node that lags can answer "no such lock" (state 0).
        const now = await nowOn(s.want).catch(() => null);
        const why = `${walletError(e)} ${sent ? 'Your claim was sent' : 'You sent a claim for this swap before'}, so your secret may be public now`;
        const { deadline } = lock.state === 0 ? s.takerLock : lock;
        if (lock.state > 1 || (now !== null && now >= deadline)) throw new Error(`${why}, but the taker's lock is no longer open to claim. Open the link again to see where both locks stand.`);
        throw new Error(`${why}: press Claim again right away while the taker's lock is still open${now === null ? '' : ` (${timeLeft(deadline - now)} left)`}.`);
      }
    },
    'claim-give': async () => {
      const fresh = await readLock(s.want, offer.want.contract, s.takerLock.id);
      const secret = await secretFromTakerLock(offer, fresh);
      if (!secret) throw new Error('The secret is not public yet. Nothing was sent.');
      const r = await claim(s.give, offer.give.contract, offer.makerLock, secret, true, step, null);
      return r.payout === 'waiting'
        ? 'Claimed: the swap is complete, but the token refused to pay right now (frozen or paused). Press "Retry" later.'
        : `Done: the maker's coins went to ${offer.takerReceive}.`;
    },
    'refund-want': async () => { await refund(s.want, offer.want.contract, s.takerLock.id, step); return 'Done: the taker\'s coins went back to the taker.'; },
    'refund-give': async () => { await refund(s.give, offer.give.contract, offer.makerLock, step); return 'Done: the maker\'s coins went back to the maker.'; },
    'payout-want': async () => { await payOutSwap({ chain: s.want, contract: offer.want.contract, id: s.takerLock.id, url: s.want.rpc, wallet: window.ethereum, from: evmWallet(), onStep: step }); return 'Done: the waiting payment went through.'; },
    'payout-give': async () => { await payOutSwap({ chain: s.give, contract: offer.give.contract, id: offer.makerLock, url: s.give.rpc, wallet: window.ethereum, from: evmWallet(), onStep: step }); return 'Done: the waiting payment went through.'; },
  };
  return RUN[id];
}

function showActions() {
  const s = state.swap;
  // the maker can say a claim was already sent (another browser, or before a reload): the secret may be public
  $('claim-sent-box').hidden = !(s.role === 'maker' && s.takerLock?.state === 1);
  $('claim-sent').checked = state.claimsSent.has(s.offer.hashlock);
  const plan = planActions({ ...s, takerProblems: s.role === 'taker' && !s.takerLock ? takerProblems(s) : [] });
  for (const w of plan.warnings) $('swap-box').append(el('p', { class: 'warn', text: w }));
  const out = plan.actions.map((a) => actionButton(a.label, a.id, runAction(a.id), a.secondary));
  $('actions').replaceChildren(...out);
  if (!out.length) say('action-status', plan.next);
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

// The published builds, from this site. Koinos: checked against the pinned fingerprint before use. EVM: the creation
// code is checked against CREATION_CODE before the wallet is asked, and the new contract's code against RUNTIME_CODE
// once it is on the chain (deployEvmHtlc, AB-151).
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

// After a deploy: fill the new address in for the side whose chain it is.
function fillContract(key, address) {
  for (const side of ['give', 'want']) {
    if ($(`${side}-chain`).value === key) {
      $(`${side}-contract`).value = address;
      return 'Its address is filled in under "Nodes and contracts".';
    }
  }
  return 'Pick this chain in your offer, then paste the address under "Nodes and contracts".';
}

$('deploy').addEventListener('click', async () => {
  if (state.busy) return;
  setBusy(true);
  try {
    const chain = chainView($('deploy-chain').value);
    const onStep = stepper('deploy-status');
    // a mainnet deploy is Carl's own step, with real money: it needs its own ticked box
    if (isMainnet(chain) && !$('deploy-mainnet-ok').checked) throw new Error('This is a MAINNET: tick "I am putting it on a mainnet with real money" first. Nothing was sent.');
    if (chain.kind === 'koinos') {
      const account = $('deploy-account').value;
      if (!walletReady() || !account || !state.kondor.some((a) => a.address === account)) throw new Error('Press Connect Kondor, share the NEW account, and pick it.');
      if (!$('deploy-confirm').checked) throw new Error('Tick "I understand…" first.');
      if (account === $('koinos-wallet').value) throw new Error('Pick a NEW account, not your own wallet.');
      const r = await deployKoinosHtlc({ provider: kProvider(chain.rpc), nodeUrl: chain.rpc, signer: walletSigner(account), bytecode: await loadBuild(chain), network: chain.network, onStep });
      say('deploy-status', `Done: the swap contract on ${chain.label} is ${r.htlc}. ${fillContract(chain.key, r.htlc)}`, 'ok');
    } else {
      if (!state.evm || !window.ethereum) throw new Error('Connect MetaMask first (section 1).');
      const r = await deployEvmHtlc({ wallet: window.ethereum, url: chain.rpc, chain, from: state.evm, bytecode: await loadBuild(chain), network: isMainnet(chain) && $('deploy-mainnet-ok').checked ? 'mainnet' : 'test', onStep });
      say('deploy-status', `Done: the swap contract on ${chain.label} is ${r.address}. ${fillContract(chain.key, r.address)}`, 'ok');
    }
  } catch (e) {
    say('deploy-status', walletError(e), 'bad');
  } finally {
    setBusy(false);
  }
});

// ---------- the maker's own offers ----------

// Offers whose lock left the wallet but whose lock number is not known yet: this visit's first, then the noted ones.
// A note can be changed by other pages on this site, so its terms are only used to look: the offer link is made from
// this visit's own terms or the loaded swap backup, never from a note.
const asOffer = (o) => { try { return checkOffer({ ...o, makerLock: '1', makerDeadline: 1 }); } catch { return null; } };
function unreadOffers() {
  const out = new Map();
  for (const terms of state.unread.values()) { const o = asOffer(terms); if (o) out.set(o.hashlock, o); }
  for (const key of storedKeys()) {
    if (!key.startsWith(NOTE_PREFIX)) continue;
    const n = loadNote(key.slice(NOTE_PREFIX.length));
    if (n?.sent !== true) continue;
    const o = asOffer(n.offer);
    if (o && key === `${NOTE_PREFIX}${o.hashlock}` && !out.has(o.hashlock)) out.set(o.hashlock, o);
  }
  return [...out.values()];
}

function unreadRow(noted) {
  const { hashlock } = noted;
  const look = el('button', { type: 'button', class: 'secondary', text: 'Look for my lock' });
  const remove = el('button', { type: 'button', class: 'secondary', text: 'Remove' });
  remove.hidden = true; // only after a look that did not end with the offer link
  let sure = false;
  look.addEventListener('click', async () => {
    if (state.busy) return;
    setBusy(true);
    disarm();
    sure = false;
    say('swap-status', 'Looking for your lock…');
    try {
      const own = state.backups.get(hashlock)?.offer;
      const lock = await findMakerLock(own ?? noted);
      if (!lock) {
        throw new Error(`No lock for this offer was found among the newest ${LOOK_DEPTH}. Check that the wallet you made it with is connected, and look again in a minute. Only if your wallet says the transaction failed, press Remove.`);
      }
      if (!own) {
        // No backup: shown only, so the coins can be taken back after the deadline. Its terms are the note's, so no link is made.
        await openSwap(linkFor({ ...noted, makerLock: String(lock.id), makerDeadline: lock.deadline })).catch(() => {}); // its number is said below either way
        say('swap-status', `Found: lock ${lock.id}. To get the offer link, load your swap backup below, then press "Look for my lock" again. Without the backup, you can take the coins back here after the deadline. Don't lock again.`);
        remove.hidden = false;
        return;
      }
      if (lock.state === 1) {
        offerLocked(own, lock);
        say('swap-status', `Found: your coins are locked (lock ${lock.id}). Send the offer link below to the other person.`, 'ok');
      } else {
        $('link').value = linkFor(rememberLock(own, lock));
        say('swap-status', `Found: lock ${lock.id}, already ${STATE_WORDS[lock.state] ?? 'closed'}.`, 'ok');
      }
      await openSwap($('link').value).catch(() => {});
    } catch (e) {
      remove.hidden = false; // whatever went wrong (a node that is gone too), nobody is stuck with the entry
      say('swap-status', walletError(e), 'bad');
    } finally {
      setBusy(false);
    }
  });
  remove.addEventListener('click', () => {
    if (state.busy) return;
    if (!sure) {
      sure = true;
      say('swap-status', 'If this lock was made, its coins are still locked: keep your swap backup. Press Remove again to take the offer off this list.');
      return;
    }
    state.unread.delete(hashlock);
    forgetNote(hashlock);
    showMyOffers();
    say('swap-status', 'Removed from this list. Nothing on the chain changed.');
  });
  return el('li', {}, `${CHAINS[noted.give.chain].label} lock for ${CHAINS[noted.want.chain].label}: sent, lock number not known yet `, look, ' ', remove);
}

function showMyOffers() {
  const items = unreadOffers().map(unreadRow);
  for (const key of storedKeys()) {
    if (!key.startsWith(NOTE_PREFIX)) continue;
    const note = loadNote(key.slice(NOTE_PREFIX.length));
    let offer;
    try {
      offer = checkOffer(note?.offer);
    } catch {
      continue; // no lock number: listed above if its lock was sent
    }
    const b = el('button', { type: 'button', class: 'secondary', text: 'Open' });
    b.addEventListener('click', () => {
      $('link').value = linkFor(offer);
      $('open').click();
    });
    items.push(el('li', {}, `${CHAINS[offer.give.chain].label} lock ${offer.makerLock} for ${CHAINS[offer.want.chain].label}, ends ${new Date(offer.makerDeadline).toLocaleString()} `, b));
  }
  $('my-offers').replaceChildren(...(items.length ? [el('p', { text: 'Your offers in this browser (to claim, load the swap backup too; refunds need no backup):' }), el('ul', {}, ...items)] : []));
}

// ---------- load a swap backup (maker) ----------

async function loadBackup(text) {
  const b = await decodeBackup(text);
  state.backups.set(b.offer.hashlock.toLowerCase(), b);
  $('backup-text').value = '';
  $('backup-file').value = '';
  say('backup-status', `Swap backup loaded for this visit (offer ${b.offer.hashlock.slice(0, 8)}…). It is kept in this page only, not in the browser.`, 'ok');
  if (state.swap && state.swap.offer.hashlock === b.offer.hashlock.toLowerCase()) await openSwap($('link').value).catch(() => {});
}

$('load-backup').addEventListener('click', async () => {
  if (state.busy) return;
  try {
    const file = $('backup-file').files?.[0];
    if (file && file.size > 10_000) throw new Error('That file is too big to be a swap backup.');
    await loadBackup(file ? await file.text() : $('backup-text').value);
  } catch (e) {
    say('backup-status', e.message, 'bad');
  }
});

$('claim-sent').addEventListener('change', () => {
  const s = state.swap;
  if (!s) return;
  if ($('claim-sent').checked) state.claimsSent.add(s.offer.hashlock);
  else state.claimsSent.delete(s.offer.hashlock);
  s.claimTried = state.claimsSent.has(s.offer.hashlock);
  disarm();
  showSwap();
});

for (const id of ['net-test', 'net-main']) $(id).addEventListener('change', () => setNetwork($('net-main').checked ? 'mainnet' : 'test'));

// ---------- start ----------

if (mainnetReady()) {
  $('net-main').disabled = false;
  $('mainnet-ok').disabled = false;
  $('mainnet-note').textContent = 'Mainnet swaps are on. Real money: start small.';
}
fillChains();
fillDeployChains();
hideMainnetChoices();
if (forgetOldSecrets()) say('backup-status', 'Swap secrets are no longer kept in this browser: old test-network ones were removed. Those swaps can be refunded after their deadlines.');
showMyOffers();
const params = new URLSearchParams(window.location.search);
// Links never set nodes: a node chosen by someone else could show a lock that does not exist.
if (params.get('offer')) {
  $('link').value = window.location.href;
  say('swap-status', 'Press Open to read this offer from both chains.');
}
