// One "Connect wallet" spot in the header of every page, with a plain line on which wallet is for
// which chain: Kondor for Koinos, MetaMask (or a similar wallet) for the EVM chains the cross-chain
// swap supports. Wallets sign; this site never sees a key and has no key field.
//
// Carl (2026-12-06): connecting "signs out on every click and doesn't feel connected". So:
// - The connection is remembered across pages, tabs and reloads, until "Disconnect". Only the
//   PUBLIC addresses Kondor or MetaMask shared are kept (localStorage, this site only; the picture
//   book lives on its own site, so its guest wallet never shares this storage).
// - The header shows the state at a glance: "Connect wallet", or a green dot with the short
//   address (and the wallet's @name on mainnet, when it has one), with an account switcher (every
//   account the wallet shared, no new pop-up), Copy, Share other accounts and
//   Disconnect in the panel.
// - Pages with their own connect button ask for accounts through kondorAccounts() / evmAccounts()
//   below. On load, a remembered connection presses that button quietly, so the page is connected
//   too, with no wallet pop-up. A click by the person always asks the wallet again (so a second
//   account can be shared, as the launch and gift pages need).
// - Other pages get their address box (input[data-wallet-fill]) filled.
// Text only: addresses are shown with textContent.

import { sign } from './signs.js';
import './shell.js'; // the website around every tool: top bar, menus, footer (site/assets/shell.js)
import './why-off.js'; // a plain reason under every greyed-out button that has data-why-off
import './egg-spots.js'; // a hidden 🥚 on pages where this site's egg basket has an egg (egg-hunt/eggs.json)
import { stoppable } from './kondor-wait.js'; // "Stop waiting" when Kondor never answers a signing request
import { POCKET_URL, openPocket, pocketAccounts, pocketSigner } from './pocket-link.js';

export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const EVM_CHAINS = ['Ethereum', 'Base', 'BNB Chain', 'Arbitrum', 'OP', 'Polygon', 'Avalanche'];
export const KONDOR_URL = 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl';
export const METAMASK_URL = 'https://metamask.io/download/';
export const STORE_KEY = Object.freeze({ koinos: 'koinos-tools.wallet.koinos', evm: 'koinos-tools.wallet.evm', name: 'koinos-tools.wallet.name', via: 'koinos-tools.wallet.koinos-via' });
const PATTERN = { koinos: KOINOS_ADDRESS, evm: EVM_ADDRESS };
const MAX_ACCOUNTS = 20;
const WAIT_MS = 120_000;
/** How long a Connect press waits for Kondor before it stops. A missing extension never answers. */
export const CONNECT_WAIT_MS = 10_000;
export const KONDOR_SLOW = 'Kondor did not answer. If a Kondor window is open, finish there and press Connect again. On a phone, or without Kondor, press Use Pocket Signer. To get Kondor, use Install Kondor, then reload this page.';
const NAME_TTL_MS = 24 * 3600_000;

/**
 * True on a phone or tablet. Kondor is a desktop browser extension, so there Pocket Signer is offered first.
 */
export function onPhone(nav = globalThis.navigator) {
  if (!nav) return false;
  if (nav.userAgentData?.mobile) return true;
  // An iPad says it is a Mac; a Mac has no touch screen.
  return /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent ?? '') || (/Mac/.test(nav.platform ?? '') && nav.maxTouchPoints > 1);
}

export const short = (a) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function make(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

const storage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** Every remembered address of a chain (public addresses only; anything else is dropped). */
export function rememberedList(chain, store = storage()) {
  try {
    const raw = store?.getItem(STORE_KEY[chain]) ?? '';
    let list;
    try { list = JSON.parse(raw); } catch { list = raw; }
    if (!Array.isArray(list)) list = [list];
    return [...new Set(list.filter((a) => typeof a === 'string' && PATTERN[chain].test(a)))].slice(0, MAX_ACCOUNTS);
  } catch { return []; }
}

/** The remembered (first) address of a chain, or ''. */
export const remembered = (chain, store = storage()) => rememberedList(chain, store)[0] ?? '';

/** Keeps the public addresses a wallet shared. Returns what was kept. */
export function remember(chain, addresses, store = storage()) {
  const list = [...new Set((Array.isArray(addresses) ? addresses : [addresses]).filter((a) => typeof a === 'string' && PATTERN[chain].test(a)))].slice(0, MAX_ACCOUNTS);
  try {
    if (list.length) store?.setItem(STORE_KEY[chain], JSON.stringify(list));
  } catch { /* storage blocked: works for this page only */ }
  return list;
}

/** Disconnect: forget the addresses (and the @name, and which wallet) of a chain. */
export function forget(chain, store = storage()) {
  try {
    store?.removeItem(STORE_KEY[chain]);
    if (chain === 'koinos') {
      store?.removeItem(STORE_KEY.name);
      store?.removeItem(STORE_KEY.via);
    }
  } catch { /* nothing kept */ }
}

// ---- Which Koinos wallet: Kondor (the default) or Pocket Signer (Carl, 2026-12-08) ----
// Pocket Signer runs on its own site, in its own tab (site/assets/pocket-link.js): the key never comes to this site.

/** True when the person chose Pocket Signer as their Koinos wallet on this device. */
export function usingPocket(store = storage()) {
  try { return store?.getItem(STORE_KEY.via) === 'pocket'; } catch { return false; }
}

function useWallet(via, store = storage()) {
  try {
    if (via === 'pocket') store?.setItem(STORE_KEY.via, 'pocket');
    else store?.removeItem(STORE_KEY.via);
  } catch { /* this page only */ }
}

/**
 * The signer every page uses for the connected Koinos address: Kondor's, or Pocket Signer's. Both are asked the
 * same way, with the page's ABIs; Pocket Signer explains the transaction itself and ignores them.
 */
export function walletSigner(address) {
  if (usingPocket()) return pocketSigner(address);
  if (!window.kondor?.getSigner) throw new Error('Kondor was not found. Install the Kondor extension, or use Pocket Signer (Connect wallet at the top), then reload this page.');
  return stoppable(window.kondor.getSigner(address));
}

/** True when a Koinos wallet can sign on this page: Pocket Signer chosen, or Kondor's script here. */
export const walletReady = () => usingPocket() || Boolean(window.kondor);

const withTimeout = (p, message) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(message)), WAIT_MS))]);

let kondorLoading = null;
function loadKondor() {
  if (window.kondor?.getAccounts) return Promise.resolve(window.kondor);
  kondorLoading ??= new Promise((yes, no) => {
    const s = make('script', { src: new URL('../lib/kondor-js/kondor.min.js', import.meta.url).href });
    s.addEventListener('load', () => (window.kondor?.getAccounts ? yes(window.kondor) : no(new Error('Kondor could not start on this page.'))));
    s.addEventListener('error', () => { kondorLoading = null; no(new Error('Kondor could not start on this page. Reload and try again.')); });
    document.head.append(s);
  });
  return kondorLoading;
}

// A page's connect button pressed by this file on load (or right after the header connected) gets
// the remembered accounts, with no wallet pop-up. Used up by the first ask.
const quiet = { koinos: false, evm: false };
const fresh = { koinos: false, evm: false }; // the quiet press passes on what the person just did in the header
let fromMemory = false;

/**
 * True when the last kondorAccounts() answer came from memory, not from Kondor. Pages never put such an
 * address into a field that RECEIVES something (a "pay me" or gift claim address) on their own: a shared
 * computer, or a value planted by another page of this domain, must not become where coins go.
 */
export const lastAnswerFromMemory = () => fromMemory;

/**
 * What every page's "Connect Kondor" asks: Kondor's accounts, [{ address, name }]. Remembers them
 * and updates the header. A quiet press (see above) answers from memory.
 */
let askId = 0;
let stopAsk = null;
// The person pressed "Use Pocket Signer" in the waiting box: the same Connect press is answered by Pocket Signer.
let answerWithPocket = null;
let pocketEarly = null; // pressed before Kondor's script had loaded

/** Stop the Connect press that is waiting. Nothing is signed. */
// A Cancel can come before Kondor's script has loaded and the ask has started; it still counts.
let cancelEarly = false;
export function cancelKondorAsk() {
  if (stopAsk) stopAsk();
  else cancelEarly = true;
}

function cancelPendingAsk() {
  stopAsk?.();
}

function hideKondorWait() {
  document.getElementById('kondor-wait')?.remove();
}

function markKondorMissing() {
  const text = document.getElementById('kondor-wait-text');
  const cancel = document.getElementById('kondor-cancel');
  const link = document.getElementById('kondor-install');
  if (text) text.textContent = onPhone() ? 'Kondor not found. It works in desktop browsers. ' : 'Kondor not found. ';
  if (cancel) cancel.hidden = true;
  if (link) link.hidden = false;
}

function showKondorWait(anchor) {
  hideKondorWait();
  cancelEarly = false;
  pocketEarly = null;
  const box = make('span', { id: 'kondor-wait', class: 'kondor-wait' });
  const kondorOnly = 'kondorOnly' in anchor.dataset;
  const text = make('span', { id: 'kondor-wait-text', class: 'hint' }, onPhone() && !kondorOnly ? 'Waiting for Kondor… On a phone, use Pocket Signer instead. ' : 'Waiting for Kondor… ');
  const cancel = make('button', { type: 'button', id: 'kondor-cancel', class: 'secondary' }, 'Cancel');
  const link = make('a', { id: 'kondor-install', href: KONDOR_URL, rel: 'noopener', target: '_blank', hidden: '' }, 'Install Kondor');
  cancel.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cancelKondorAsk();
    hideKondorWait();
  });
  box.append(text);
  // The header's own row has this button already. A page Pocket Signer can't sign for says data-kondor-only.
  if (!anchor.closest('.wallet-row') && !kondorOnly) {
    const pocket = make('button', { type: 'button', id: 'kondor-pocket', class: onPhone() ? '' : 'secondary', title: 'Open your own key on Pocket Signer\'s own site, in its own tab' }, 'Use Pocket Signer');
    pocket.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      usePocketInstead(anchor, cancel.hidden);
    });
    box.append(pocket);
  }
  box.append(cancel, link);
  anchor.insertAdjacentElement('afterend', box);
}

// "Use Pocket Signer" next to a page's own Connect button. Still waiting for Kondor: this same press is answered by
// Pocket Signer, so the page carries on as if Kondor had shared the address. Kondor already given up on: press
// Connect again, for Pocket Signer. Its tab opens straight from this click (a browser blocks it otherwise).
function usePocketInstead(connectButton, gaveUp) {
  if (gaveUp) {
    hideKondorWait();
    tryingPocket = true;
    try { connectButton.click(); } finally { tryingPocket = false; }
    return;
  }
  const answer = pocketAccounts();
  answer.catch(() => {}); // shown by the page, through kondorAccounts()
  if (answerWithPocket) answerWithPocket(answer);
  else pocketEarly = answer;
  hideKondorWait();
}

// Kondor's own script sets window.kondor even when the extension is missing, and getAccounts then
// never answers. Give up after CONNECT_WAIT_MS. Cancel rejects sooner. A quiet restore from memory
// does not come through here.
function askKondor(kondor) {
  const id = ++askId;
  const previous = stopAsk;
  stopAsk = null;
  previous?.();
  return new Promise((yes, no) => {
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) no(error);
      else yes(value);
      if (stopAsk === cancel) stopAsk = null;
      if (answerWithPocket === viaPocket) answerWithPocket = null;
      // A newer press owns the Cancel box. This one only answers its own page, so that page is never left waiting.
      if (id !== askId) return;
      if (error && /did not answer/.test(error.message)) markKondorMissing();
      else hideKondorWait();
    };
    const cancel = () => finish(new Error('Cancelled waiting for Kondor. Nothing was signed.'));
    const viaPocket = (answer) => finish(null, { pocket: answer });
    stopAsk = cancel;
    answerWithPocket = viaPocket;
    if (cancelEarly) {
      cancelEarly = false;
      cancel();
      return; // cancelled before Kondor was asked: its window never opens
    }
    const slow = document.querySelector('[data-kondor-only]') ? KONDOR_SLOW.replace(' On a phone, or without Kondor, press Use Pocket Signer.', '') : KONDOR_SLOW;
    timer = setTimeout(() => finish(new Error(slow)), CONNECT_WAIT_MS);
    Promise.resolve(kondor.getAccounts()).then(
      (value) => finish(null, value),
      (error) => finish(error instanceof Error ? error : new Error('Kondor did not answer.')),
    );
  });
}

// A Connect press gets a Cancel button and stops by itself after CONNECT_WAIT_MS, so the page is never
// greyed out for long. Buttons the page greys while it waits stay grey until then: a page's own busy rule
// (one action at a time) is never overridden, or a press could silently do nothing.
let waitBeside = null; // the page's "see your own" button, while it presses the header's
function watchConnectClicks() {
  document.addEventListener('click', (event) => {
    if (event.walletRestore || pocketAsked()) return;
    const button = event.target.closest?.('#connect, #connect-kondor, .wallet-row button.connect');
    if (!(button instanceof HTMLButtonElement)) return;
    showKondorWait(waitBeside ?? button);
  }, true);
}

// Pocket Signer chosen in the header for this one Connect press, saved as the wallet only once an address comes back.
let tryingPocket = false;
const pocketAsked = () => tryingPocket || usingPocket();

// Most pages stop waiting for a wallet after 2 minutes; Pocket Signer gives the person 10 (opening a backup takes
// a while). After this long the page has given up, so its Connect button is pressed again, answered from memory.
const PAGE_GAVE_UP_MS = 110_000;

// Pocket Signer is saved as the wallet only once it shared an address.
async function keepPocket(answer) {
  const asked = Date.now();
  const list = remember('koinos', await answer);
  if (list.length) useWallet('pocket');
  if (list.length) connected('koinos', list[0]);
  const own = pageButton('koinos');
  if (list.length && Date.now() - asked > PAGE_GAVE_UP_MS) {
    if (own) setTimeout(() => pressQuietly('koinos', own, { byPerson: true }), 0);
    else fillPage(list[0]); // empty boxes only: the person may have typed another address meanwhile
  }
  return list.map((address) => ({ address, name: '' }));
}

let pressId = 0; // only the newest Connect press may ask a wallet
export async function kondorAccounts() {
  fromMemory = false;
  if (quiet.koinos) {
    quiet.koinos = false;
    const known = rememberedList('koinos');
    if (known.length) {
      fromMemory = !fresh.koinos;
      return known.map((address) => ({ address, name: '' }));
    }
  }
  const press = ++pressId;
  if (pocketAsked()) {
    cancelPendingAsk(); // a late Kondor answer never replaces the address Pocket Signer shares
    hideKondorWait();
    return keepPocket(pocketAccounts());
  }
  // "Use Pocket Signer" counts while Kondor's script is still loading, and when it can't load at all.
  const chosen = new Promise((yes) => {
    answerWithPocket = (answer) => { answerWithPocket = null; yes({ pocket: answer }); };
    if (pocketEarly) answerWithPocket(pocketEarly);
    pocketEarly = null;
  });
  const kondor = await Promise.race([chosen, loadKondor()]).catch((error) => { answerWithPocket = null; hideKondorWait(); throw error; });
  if (press !== pressId) throw new Error('Cancelled: another Connect was pressed after this one. Nothing was signed.');
  const accounts = kondor.pocket ? kondor : await askKondor(kondor);
  if (accounts?.pocket) return keepPocket(accounts.pocket);
  const list = remember('koinos', (Array.isArray(accounts) ? accounts : []).map((a) => a?.address));
  if (list.length) useWallet('kondor'); // the address and the wallet that signs for it always belong together
  if (list.length) connected('koinos', list[0]);
  return accounts;
}

/** A wallet's own error, in plain words (the codes are the same in every EVM wallet: EIP-1193 and EIP-1474). */
export function evmProblem(error) {
  if (error?.code === 4001) return 'You said no in your wallet. Nothing was shared. Press Connect to try again.';
  if (error?.code === -32002) return 'Your wallet is already asking you something. Open it, answer there, then try again.';
  return String(error?.message ?? 'The wallet did not answer. Unlock it and try again.').slice(0, 200);
}

/** Same for MetaMask (or a similar wallet): the accounts it shares, [address]. */
export async function evmAccounts() {
  if (quiet.evm) {
    quiet.evm = false;
    const known = rememberedList('evm');
    if (known.length) return known;
  }
  if (!window.ethereum?.request) throw new Error('No MetaMask (or similar) wallet found. Install one, reload this page and try again.');
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' }).catch((error) => { throw new Error(evmProblem(error)); });
  const list = remember('evm', Array.isArray(accounts) ? accounts : []);
  if (list.length) connected('evm', list[0]);
  return accounts;
}

export async function connectKoinos() {
  if (pocketAsked()) {
    const address = (await kondorAccounts())?.[0]?.address;
    if (!address) throw new Error('Pocket Signer shared no address.');
    return address;
  }
  const accounts = await withTimeout(kondorAccounts(), 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
  const address = accounts?.find((a) => KOINOS_ADDRESS.test(a?.address ?? ''))?.address;
  if (!address) throw new Error('Kondor shared no account. Open Kondor, add or unlock an account, then try again.');
  return address;
}

async function connectEvm() {
  const accounts = await withTimeout(evmAccounts(), 'The wallet did not answer. Unlock it and try again.');
  const address = accounts?.find((a) => EVM_ADDRESS.test(a ?? ''));
  if (!address) throw new Error('The wallet shared no account.');
  return address;
}

// The page's own connect button, if it has one.
const pageButton = (chain) => document.getElementById(chain === 'koinos' ? (document.getElementById('connect-kondor') ? 'connect-kondor' : 'connect') : 'connect-evm');

// Presses the page's own connect button so it answers from memory. Not a click by the person: the
// step guide (wizard.js) does not jump to a step for it. Waits while the page is still busy loading.
// The page's "your wallet" picker (pages that send and list every shared account).
export const PAGE_PICKERS = Object.freeze(['wallet', 'me', 'koinos-wallet']); // never an "owner" field: the person picks that on purpose

// Picks the account in use in the page's own "your wallet" list, once the page has filled it.
function pickOnPage(address, { always = false, tries = 20 } = {}) {
  for (const id of PAGE_PICKERS) {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) continue;
    if (![...select.options].some((o) => o.value === address)) {
      if (tries > 0) setTimeout(() => pickOnPage(address, { always, tries: tries - 1 }), 200);
      return;
    }
    if (select.value === address || (select.value && !always)) return;
    select.value = address;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
}

function pressQuietly(chain, button, { always = false, byPerson = false, tries = 50 } = {}) {
  if (!button.isConnected) return;
  if (button.disabled) {
    if (tries > 0) setTimeout(() => pressQuietly(chain, button, { always, byPerson, tries: tries - 1 }), 300);
    return;
  }
  quiet[chain] = true;
  fresh[chain] = byPerson;
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  event.walletRestore = true;
  button.dispatchEvent(event);
  // Page handlers ask right away (no await before it): a later, real click always asks the wallet.
  quiet[chain] = false;
  fresh[chain] = false;
  const address = remembered(chain);
  if (chain === 'koinos' && address) pickOnPage(address, { always });
}

// Fills the page's address box. A box with data-wallet-run="<button id>" then presses that button, so
// a person who connects sees their own data at once (Carl, 2026-12-06: no pasting). On load, a
// remembered address fills only an empty box; a fresh connect replaces what is there.
// A box that says where coins GO (data-wallet-fill="koinos-receiver", like the tip jar's "Who gets the tips") is
// never filled from memory: a value another page of this domain planted in localStorage must not become where
// tips or repayments go (audit AB-039). Only a fresh answer, after the person pressed Connect or picked an
// account, fills it.
export function fillPage(address, { replace = false, fromMemory = false } = {}) {
  if (!KOINOS_ADDRESS.test(address)) return;
  const boxes = fromMemory ? '[data-wallet-fill="koinos"]' : '[data-wallet-fill="koinos"], [data-wallet-fill="koinos-receiver"]';
  for (const input of document.querySelectorAll(boxes)) {
    if (input.value.trim() && !(replace && input.value.trim() !== address)) continue;
    input.value = address;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const run = input.dataset.walletRun && document.getElementById(input.dataset.walletRun);
    // data-wallet-run-needs="<id> ...": the other boxes the run button needs. Empty: no run, so the page does not
    // greet a person with an error they did not cause (game kit: "Paste the game's address first").
    const needs = (input.dataset.walletRunNeeds ?? '').split(/\s+/).filter(Boolean);
    const ready = needs.every((id) => document.getElementById(id)?.value?.trim());
    if (run && !run.disabled && ready) run.click();
  }
  document.dispatchEvent(new CustomEvent('koinos-tools:wallet', { detail: { chain: 'koinos', address } }));
}

// A big "see your own" button above the address box (input[data-wallet-cta]).
function addConnectPrompts() {
  for (const input of document.querySelectorAll('[data-wallet-fill="koinos"][data-wallet-cta]')) {
    const at = (input.id && document.querySelector(`label[for="${input.id}"]`)) || input;
    if (at.previousElementSibling?.classList.contains('connect-cta')) continue;
    const button = make('button', { type: 'button', class: 'connect-button' }, onPhone() ? 'Connect a wallet to see your own' : 'Connect Kondor to see your own');
    const note = make('span', { class: 'hint', 'aria-live': 'polite' }, 'or type any address below.');
    const box = make('div', { class: 'connect-cta' }, button, note);
    const showMine = (address) => {
      box.classList.add('connected');
      button.textContent = '✓ Your wallet';
      note.textContent = `Showing ${short(address)}. Type another address below to look it up instead.`;
      note.title = address;
    };
    // The header does the connecting, but it is folded away: the waiting box, with Cancel and Use Pocket Signer, shows here.
    button.addEventListener('click', () => {
      const mine = remembered('koinos');
      if (mine) { // "Your wallet": show it again, no wallet is asked
        fillPage(mine, { replace: true, fromMemory: true });
        return;
      }
      waitBeside = button;
      try {
        document.querySelector(`.wallet-row[data-chain="koinos"] button.${tryingPocket ? 'pocket-connect' : 'connect'}`)?.click();
      } finally {
        waitBeside = null;
      }
    });
    document.addEventListener('koinos-tools:wallet', (e) => { if (e.detail?.chain === 'koinos') showMine(e.detail.address); });
    document.addEventListener('koinos-tools:wallet-error', (e) => { note.textContent = e.detail?.message ?? 'Could not connect.'; });
    at.before(box);
  }
}

// ---- the header ----

const views = {}; // chain -> { show(address), clear() }
let summaryLabel = null;

function walletIcon() {
  const span = make('span', { class: 'wallet-icon', 'aria-hidden': 'true' });
  span.append(sign('see'));
  return span;
}

// The header's own summary line: what everyone sees without opening the panel.
function updateSummary() {
  if (!summaryLabel) return;
  const k = remembered('koinos');
  const e = remembered('evm');
  const bar = summaryLabel.closest('details.wallet-bar');
  if (!k && !e) {
    bar?.classList.remove('connected');
    summaryLabel.replaceChildren(walletIcon(), 'Connect wallet');
    summaryLabel.title = '';
    return;
  }
  bar?.classList.add('connected');
  const name = k ? cachedName(k) : '';
  const text = k ? (name ? `@${name}` : short(k)) : short(e);
  summaryLabel.replaceChildren(make('span', { class: 'wallet-dot', 'aria-hidden': 'true' }), make('span', { class: 'sr-only', text: 'Wallet connected: ' }), text);
  summaryLabel.title = [k, e].filter(Boolean).join(' · ');
}

// Called when a wallet shares accounts, from the header or from a page's own button.
function connected(chain, address) {
  views[chain]?.show(address);
  updateSummary();
  if (chain === 'koinos') lookUpName(address);
}

/**
 * Makes one of the already shared accounts the one in use: it goes first in the list, the header
 * shows it, and the page follows (its own connect step from memory, or its address box).
 */
export function switchTo(chain, address) {
  const list = rememberedList(chain);
  if (!list.includes(address)) return false;
  remember(chain, [address, ...list.filter((a) => a !== address)]);
  connected(chain, address);
  const own = pageButton(chain);
  if (own) pressQuietly(chain, own, { always: true, byPerson: true });
  else if (chain === 'koinos') fillPage(address, { replace: true });
  return true;
}

// ---- the wallet's @name (Koinos Nicknames on mainnet), kept a day; any failure shows no name ----

const NAME_TEXT = /^[a-z0-9][a-z0-9.\-_]{0,31}$/;

export function cachedName(address, store = storage(), now = Date.now()) {
  try {
    const n = JSON.parse(store?.getItem(STORE_KEY.name) ?? 'null');
    return n && n.address === address && typeof n.name === 'string' && NAME_TEXT.test(n.name) && now - n.at < NAME_TTL_MS ? n.name : '';
  } catch { return ''; }
}

let nameAsked = '';
// Only where the page's own rules let it read the public node (some pages read nothing at all).
// Never from a local preview or a local test chain page: those read only what they are asked to.
const pageMayRead = () => {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || new URLSearchParams(location.search).get('network') === 'local') return false;
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? '';
  const src = /connect-src([^;]*)/.exec(csp)?.[1] ?? '';
  return !csp || /\shttps:(\s|$)|https:\/\/api\.koinos\.io/.test(src);
};

async function lookUpName(address) {
  if (nameAsked === address || !pageMayRead()) return;
  nameAsked = address;
  try {
    const n = JSON.parse(storage()?.getItem(STORE_KEY.name) ?? 'null');
    if (n && n.address === address && Date.now() - n.at < NAME_TTL_MS) return;
  } catch { /* look it up */ }
  try {
    const names = await import(new URL('../lib/tools/names/src/names.js', import.meta.url).href);
    const r = await names.namesOf('https://api.koinos.io', address, { timeoutMs: 8000 });
    const name = typeof r?.main === 'string' && NAME_TEXT.test(r.main) ? r.main : '';
    storage()?.setItem(STORE_KEY.name, JSON.stringify({ address, name, at: Date.now() }));
    if (remembered('koinos') === address) {
      updateSummary();
      views.koinos?.show(address);
    }
  } catch { /* no name: the short address is shown */ }
}

function copyButton(getText) {
  const b = make('button', { type: 'button', class: 'secondary small copy-address' }, 'Copy');
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = 'Copied';
    } catch {
      b.textContent = 'Copy failed';
    }
    setTimeout(() => { b.textContent = 'Copy'; }, 1500);
  });
  return b;
}

function row(chain, title, who, use, getUrl, getText) {
  const state = make('span', { class: 'wallet-address', 'aria-live': 'polite' });
  const button = make('button', { type: 'button', class: 'connect', 'data-chain': chain }, chain === 'koinos' ? 'Connect Kondor' : 'Connect MetaMask');
  const get = make('a', { href: getUrl, rel: 'noopener', target: '_blank' }, getText);
  let current = '';
  const copy = copyButton(() => current);
  const change = make('button', { type: 'button', class: 'secondary small change-account', title: 'Ask the wallet again, to share other accounts' }, 'Share other accounts');
  const off = make('button', { type: 'button', class: 'secondary small disconnect' }, 'Disconnect');
  // Switch between accounts the wallet already shared, with no new pop-up (Carl, 2026-12-06).
  const pick = make('select', { class: 'account-pick', 'aria-label': 'Use this account' });
  // Koinos only: Pocket Signer, the extra way in for phones or when Kondor is not working.
  const pocket = make('button', { type: 'button', class: 'secondary pocket-connect', title: 'Open your own key on Pocket Signer\'s own site, in its own tab' }, 'Use Pocket Signer');
  const phone = onPhone();
  if (phone && chain === 'koinos') {
    pocket.className = 'pocket-connect';
    button.className = 'connect secondary';
  }
  const reopen = make('button', { type: 'button', class: 'secondary small pocket-open' }, 'Open Pocket Signer');
  const pocketNote = make('p', { class: 'hint pocket-note', hidden: '' }, 'Pocket Signer opens in its own tab, on its own site. Open your key there and share your address. This site never sees your key. ', make('a', { href: POCKET_URL, rel: 'noopener noreferrer', target: '_blank' }, 'About Pocket Signer'));
  const when = make('span', { class: 'row when-connected' }, pick, copy, change, off);
  if (chain === 'koinos') when.prepend(reopen);
  // Kondor remembers which accounts it shared with each site and answers with the same ones, so "Share other
  // accounts" can't change them. A web page can't make Kondor forget a site: only Kondor's own connected sites
  // list can (Carl, 2026-12-09). These steps sit right here in the wallet menu.
  const sites = chain === 'koinos'
    ? make('details', { class: 'kondor-sites' },
      make('summary', {}, 'Kondor keeps sharing the same accounts?'),
      make('p', { class: 'hint', text: 'Kondor remembers which accounts it shares with each site. To pick others:' }),
      make('ol', {},
        make('li', { text: 'Open Kondor (its icon in your browser bar).' }),
        make('li', { text: `Go to its connected sites and remove ${location.host || 'this site'}.` }),
        make('li', {}, 'Come back and press ', make('strong', { text: 'Share other accounts' }), '. Kondor asks again: tick the accounts you want.')),
      make('p', { class: 'hint', text: 'Removing the site in Kondor only stops it seeing your accounts. Nothing is sent and no coins move.' }))
    : null;
  const box = make('div', { class: 'wallet-row', 'data-chain': chain },
    make('p', {}, make('strong', { text: title }), ` · ${who}`),
    make('p', { class: 'hint', text: use }),
    make('div', { class: 'row' }, ...(chain === 'koinos' ? (phone ? [pocket, button] : [button, pocket]) : [button]), state, when, get),
    ...(chain === 'koinos' ? [sites, pocketNote] : []));
  const show = (address) => {
    current = address;
    box.classList.add('connected');
    state.className = 'wallet-address ok';
    const name = chain === 'koinos' ? cachedName(address) : '';
    const via = chain === 'koinos' && usingPocket();
    state.textContent = `Connected${via ? ' with Pocket Signer' : ''}: ${name ? `@${name} · ` : ''}${short(address)}`;
    reopen.hidden = !via;
    change.hidden = via;
    if (sites) sites.hidden = via;
    state.title = address;
    const list = rememberedList(chain);
    pick.replaceChildren(...list.map((a) => {
      const o = make('option', { value: a, text: short(a), title: a });
      if (a === address) o.selected = true;
      return o;
    }));
    pick.hidden = list.length < 2;
    button.hidden = true;
    pocket.hidden = true;
    when.hidden = false;
    get.hidden = true;
  };
  const clear = () => {
    current = '';
    box.classList.remove('connected');
    state.className = 'wallet-address';
    state.textContent = 'Not connected.';
    state.title = '';
    button.hidden = false;
    pocket.hidden = false;
    when.hidden = true;
    get.hidden = false;
    if (sites) sites.hidden = true;
  };
  views[chain] = { show, clear };
  const known = remembered(chain);
  if (known) show(known);
  else clear();

  const connect = async ({ viaPocket = false, again = false } = {}) => {
    tryingPocket = viaPocket;
    const before = rememberedList(chain).join(' ');
    button.disabled = true;
    pocket.disabled = true;
    change.disabled = true;
    state.className = 'wallet-address';
    state.textContent = 'Check your wallet…';
    try {
      const address = chain === 'koinos' ? await connectKoinos() : await connectEvm();
      show(address);
      if (again && sites && !usingPocket() && rememberedList(chain).join(' ') === before) {
        // Kondor answered from its memory of this site: show how to make it ask again.
        sites.open = true;
        state.textContent = `${state.textContent}. Kondor shared the same accounts: see the steps below.`;
      }
      const own = pageButton(chain);
      if (own) {
        // the page has its own connect step: connect it too (from memory, no second pop-up) and open it
        if (location.hash.includes('=')) own.scrollIntoView({ block: 'center' });
        else if (location.hash !== `#${own.id}`) location.hash = own.id;
        pressQuietly(chain, own, { always: true, byPerson: true });
      } else if (chain === 'koinos') {
        fillPage(address, { replace: true });
      }
    } catch (e) {
      const known = remembered(chain);
      if (known) show(known);
      else clear();
      state.className = 'wallet-address bad';
      state.textContent = String(e?.message ?? e).slice(0, 200);
      document.dispatchEvent(new CustomEvent('koinos-tools:wallet-error', { detail: { chain, message: state.textContent } }));
    } finally {
      tryingPocket = false; // a failed try leaves the wallet chosen before
      button.disabled = false;
      pocket.disabled = false;
      change.disabled = false;
    }
  };
  pick.addEventListener('change', () => {
    const chosen = pick.value;
    const list = rememberedList(chain);
    if (!list.includes(chosen)) return;
    switchTo(chain, chosen);
  });
  button.addEventListener('click', () => {
    // Never while an address is remembered: it belongs to the wallet it came from, until another one answers.
    if (chain === 'koinos' && !remembered('koinos')) useWallet('kondor');
    connect();
  });
  change.addEventListener('click', () => connect({ again: true }));
  pocket.addEventListener('click', () => {
    pocketNote.hidden = false;
    connect({ viaPocket: true }); // opens the Pocket Signer tab straight from this click
  });
  reopen.addEventListener('click', () => {
    if (!openPocket()) state.textContent = 'Your browser blocked the Pocket Signer tab. Allow pop-ups for this site.';
  });

  off.addEventListener('click', () => {
    const wasPocket = chain === 'koinos' && usingPocket();
    forget(chain);
    clear();
    updateSummary();
    // No reload: a page may hold work in progress (a swap's secret lives only in the page).
    if (pageButton(chain)) state.textContent = 'Disconnected. This page keeps the account it has until you reload it.';
    // Kondor still lists this site: say where to remove it too (Carl, 2026-12-09). Pocket Signer keeps no list.
    if (chain === 'koinos' && !wasPocket) {
      state.textContent = `${pageButton(chain) ? state.textContent : 'Disconnected.'} Kondor still remembers this site: remove it under Kondor's connected sites to pick other accounts next time.`;
      state.title = '';
    }
  });
  return box;
}

export function startWalletBar() {
  // The picture book has its own wallet strip. A second "Connect wallet" bar contradicted it
  // (the site bar says it never sees a key; the book keeps a guest key) and pushed the picture
  // off the first phone screen.
  if (document.body.classList.contains('book-page') || document.body.classList.contains('book')) return null;
  const header = document.querySelector('body > header');
  if (!header || header.querySelector('details.wallet-bar')) return null;
  summaryLabel = make('span', { class: 'wallet-summary' });
  const bar = make('details', { class: 'wallet-bar' },
    make('summary', {}, summaryLabel),
    make('div', { class: 'wallet-panel' },
      make('p', { class: 'hint', text: 'Your wallet signs everything. This site never sees your key or seed phrase. It remembers only your public address, on this device, until you press Disconnect.' }),
      row('koinos', 'Koinos', 'Kondor wallet, or Pocket Signer', onPhone()
        ? 'For every Koinos tool. On a phone, use Pocket Signer: Kondor works in desktop browsers.'
        : 'For every Koinos tool: tokens, escrow, airdrops, voting, names. No Kondor, or on a phone? Use Pocket Signer.', KONDOR_URL, 'Get Kondor'),
      row('evm', `${EVM_CHAINS.join(', ')}`, 'MetaMask or a similar wallet', 'Only for cross-chain swaps (test networks for now).', METAMASK_URL, 'Get MetaMask')));
  (document.getElementById('site-wallet') ?? header).append(bar);
  updateSummary();
  addConnectPrompts();
  const known = remembered('koinos');
  if (known) lookUpName(known);
  // After the page's own script is ready: connect its own step from memory, or fill its address box.
  const restore = () => {
    for (const chain of ['koinos', 'evm']) {
      const address = remembered(chain);
      const own = pageButton(chain);
      if (address && own) pressQuietly(chain, own);
    }
    if (known && !pageButton('koinos')) fillPage(known, { fromMemory: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(restore, 0));
  else setTimeout(restore, 0);
  // Another tab connected or disconnected: follow it.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY.koinos && e.key !== STORE_KEY.evm && e.key !== STORE_KEY.name && e.key !== STORE_KEY.via) return;
    for (const chain of ['koinos', 'evm']) {
      const a = remembered(chain);
      if (a) views[chain]?.show(a);
      else views[chain]?.clear();
      // the page follows a switch made in another tab
      const own = pageButton(chain);
      if (a && own && e.key === STORE_KEY[chain]) pressQuietly(chain, own, { always: true });
    }
    updateSummary();
  });
  return bar;
}

if (typeof document !== 'undefined') {
  startWalletBar();
  watchConnectClicks();
}
