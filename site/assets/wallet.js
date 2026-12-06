// One "Connect wallet" spot in the header of every page, with a plain line on which wallet is for
// which chain: Kondor for Koinos, MetaMask (or a similar wallet) for the EVM chains the cross-chain
// swap supports. Wallets sign; this site never sees a key and has no key field.
//
// On a page that has its own connect button (pages that send), the header button opens that step
// and presses it, so the page and the header never disagree. On other pages the header connects
// by itself, shows the address, and fills the page's address box (input[data-wallet-fill]) when it
// is empty. Only the public address is kept, in this tab's sessionStorage, so the next page in the
// same tab can fill it too. Text only: addresses are shown with textContent.

import './shell.js'; // the website around every tool: top bar, menus, footer (site/assets/shell.js)

export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const EVM_CHAINS = ['Ethereum', 'Base', 'BNB Chain', 'Arbitrum', 'OP', 'Polygon', 'Avalanche'];
export const KONDOR_URL = 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl';
export const METAMASK_URL = 'https://metamask.io/download/';
const KEY = { koinos: 'koinos-tools.wallet.koinos', evm: 'koinos-tools.wallet.evm' };
const WAIT_MS = 120_000;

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

export function remembered(chain, store = globalThis.sessionStorage) {
  try {
    const a = store?.getItem(KEY[chain]) ?? '';
    return (chain === 'koinos' ? KOINOS_ADDRESS : EVM_ADDRESS).test(a) ? a : '';
  } catch { return ''; }
}

function remember(chain, address) {
  try { globalThis.sessionStorage?.setItem(KEY[chain], address); } catch { /* private mode: fine */ }
}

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

export async function connectKoinos() {
  const kondor = await loadKondor();
  const accounts = await withTimeout(kondor.getAccounts(), 'Kondor did not answer. Install or unlock Kondor, reload this page and try again.');
  const address = accounts?.find((a) => KOINOS_ADDRESS.test(a?.address ?? ''))?.address;
  if (!address) throw new Error('Kondor shared no account. Open Kondor, add or unlock an account, then try again.');
  return address;
}

async function connectEvm() {
  if (!window.ethereum?.request) throw new Error('No MetaMask (or similar) wallet found. Install one, reload this page and try again.');
  const accounts = await withTimeout(window.ethereum.request({ method: 'eth_requestAccounts' }), 'The wallet did not answer. Unlock it and try again.');
  const address = accounts?.find((a) => EVM_ADDRESS.test(a ?? ''));
  if (!address) throw new Error('The wallet shared no account.');
  return address;
}

// The page's own connect button, if it has one.
const pageButton = (chain) => document.getElementById(chain === 'koinos' ? (document.getElementById('connect-kondor') ? 'connect-kondor' : 'connect') : 'connect-evm');

// Fills the page's address box. A box with data-wallet-run="<button id>" then presses that button, so
// a person who connects sees their own data at once (Carl, 2026-12-06: no pasting). On load, a
// remembered address fills only an empty box; a fresh connect replaces what is there.
export function fillPage(address, { replace = false } = {}) {
  if (!KOINOS_ADDRESS.test(address)) return;
  for (const input of document.querySelectorAll('[data-wallet-fill="koinos"]')) {
    if (input.value.trim() && !(replace && input.value.trim() !== address)) continue;
    input.value = address;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const run = input.dataset.walletRun && document.getElementById(input.dataset.walletRun);
    if (run && !run.disabled) run.click();
  }
  document.dispatchEvent(new CustomEvent('koinos-tools:wallet', { detail: { chain: 'koinos', address } }));
}

// A big "see your own" button above the address box (input[data-wallet-cta]).
function addConnectPrompts() {
  for (const input of document.querySelectorAll('[data-wallet-fill="koinos"][data-wallet-cta]')) {
    const at = (input.id && document.querySelector(`label[for="${input.id}"]`)) || input;
    if (at.previousElementSibling?.classList.contains('connect-cta')) continue;
    const button = make('button', { type: 'button', class: 'connect-button' }, make('span', { 'aria-hidden': 'true', text: '👛 ' }), 'Connect Kondor to see your own');
    const note = make('span', { class: 'hint', 'aria-live': 'polite' }, 'or type any address below.');
    const box = make('div', { class: 'connect-cta' }, button, note);
    const showMine = (address) => {
      box.classList.add('connected');
      button.textContent = '✓ Your wallet';
      note.textContent = `Showing ${short(address)}. Type another address below to look it up instead.`;
      note.title = address;
    };
    button.addEventListener('click', () => document.querySelector('.wallet-row[data-chain="koinos"] button')?.click());
    document.addEventListener('koinos-tools:wallet', (e) => { if (e.detail?.chain === 'koinos') showMine(e.detail.address); });
    document.addEventListener('koinos-tools:wallet-error', (e) => { note.textContent = e.detail?.message ?? 'Could not connect.'; });
    at.before(box);
  }
}

function row(chain, title, who, use, getUrl, getText) {
  const state = make('span', { class: 'wallet-address', 'aria-live': 'polite' });
  const button = make('button', { type: 'button', class: 'secondary', 'data-chain': chain }, chain === 'koinos' ? 'Connect Kondor' : 'Connect MetaMask');
  const get = make('a', { href: getUrl, rel: 'noopener', target: '_blank' }, getText);
  const box = make('div', { class: 'wallet-row', 'data-chain': chain },
    make('p', {}, make('strong', { text: title }), ` · ${who}`),
    make('p', { class: 'hint', text: use }),
    make('div', { class: 'row' }, button, state, get));
  const show = (address) => {
    state.className = 'wallet-address ok';
    state.textContent = `Connected: ${short(address)}`;
    state.title = address;
    button.textContent = 'Connected';
  };
  const known = remembered(chain);
  if (known && !pageButton(chain)) show(known);
  button.addEventListener('click', async () => {
    const own = pageButton(chain);
    if (own) {
      // the page connects (and keeps its own state); open its step and press its button
      // A # that carries data (like a gift link's key, #gift=...) is kept: only scroll to the button then.
      if (location.hash.includes('=')) own.scrollIntoView({ block: 'center' });
      else if (location.hash !== `#${own.id}`) location.hash = own.id;
      own.click();
      state.className = 'wallet-address';
      state.textContent = 'Opened in the page below.';
      document.querySelector('details.wallet-bar')?.removeAttribute('open');
      return;
    }
    button.disabled = true;
    state.className = 'wallet-address';
    state.textContent = 'Check your wallet…';
    try {
      const address = chain === 'koinos' ? await connectKoinos() : await connectEvm();
      remember(chain, address);
      show(address);
      if (chain === 'koinos') fillPage(address, { replace: true });
    } catch (e) {
      state.className = 'wallet-address bad';
      state.textContent = e?.message ?? String(e);
      document.dispatchEvent(new CustomEvent('koinos-tools:wallet-error', { detail: { chain, message: state.textContent } }));
    } finally {
      button.disabled = false;
    }
  });
  return box;
}

export function startWalletBar() {
  const header = document.querySelector('body > header');
  if (!header || header.querySelector('details.wallet-bar')) return null;
  const bar = make('details', { class: 'wallet-bar' },
    make('summary', {}, make('span', { 'aria-hidden': 'true', text: '👛 ' }), 'Connect wallet'),
    make('div', { class: 'wallet-panel' },
      make('p', { class: 'hint', text: 'Your wallet signs everything. This site never sees your key or seed phrase.' }),
      row('koinos', 'Koinos', 'Kondor wallet', 'For every Koinos tool: tokens, escrow, airdrops, voting, names.', KONDOR_URL, 'Get Kondor'),
      row('evm', `${EVM_CHAINS.join(', ')}`, 'MetaMask or a similar wallet', 'Only for cross-chain swaps (test networks for now).', METAMASK_URL, 'Get MetaMask')));
  (document.getElementById('site-wallet') ?? header).append(bar);
  addConnectPrompts();
  const known = remembered('koinos');
  if (known) fillPage(known);
  return bar;
}

if (typeof document !== 'undefined') startWalletBar();
