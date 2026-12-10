// Connect button kit (item 109): a connect button for Koinos apps that never hangs. Runs in the browser (and in
// Node.js 22+ for its tests); no dependencies.
//
// The trap it fixes: Kondor's page script (kondor-js) sets window.kondor even when the Kondor extension is not
// installed, and getAccounts() then never answers, so a plain "await kondor.getAccounts()" button spins forever.
// This kit asks with a time limit and a Cancel, and turns every outcome into one plain line and one next step.
//
//   import { connect, mountConnectButton } from './connect-button-kit.js';
//   mountConnectButton(document.querySelector('#wallet'), { onConnect: (address) => start(address) });
//
// It only asks the wallet for the public accounts it shares. It never asks for a key and never signs anything.

export const WAIT_MS = 8_000;
export const KONDOR_URL = 'https://chromewebstore.google.com/detail/kondor/ghipkefkpgkladckmlmdnadmcchefhjl';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// Every way a connect can end, with the line a player sees and what to do next.
export const OUTCOMES = Object.freeze({
  connected: { tone: 'good', words: 'Connected.' },
  'no-kondor-js': {
    tone: 'bad',
    words: 'This app cannot reach a Koinos wallet. (For the app maker: load kondor-js on this page.)',
  },
  slow: {
    tone: 'warn',
    words: 'Kondor did not answer. Install Kondor, or open and unlock it, then press Connect again. Using another Koinos wallet? Open this app from that wallet.',
    install: true,
  },
  'no-account': { tone: 'warn', words: 'Kondor shared no account. Open Kondor, add or unlock an account, then press Connect again.' },
  refused: { tone: 'warn', words: 'The wallet said no. Nothing was shared. Press Connect to try again.' },
  cancelled: { tone: 'info', words: 'Cancelled. Nothing was shared or signed.' },
});

/** The plain line and next step for an outcome: { tone, words, install (show an Install Kondor link) }. */
export const explain = (reason) => OUTCOMES[reason] ?? OUTCOMES.refused;

/**
 * Asks the wallet for its accounts, with a time limit and an AbortSignal for Cancel.
 * ask: a function that returns the wallet's accounts ([{ address, name }]). In an app: () => window.kondor.getAccounts()
 * (the default, when window.kondor is there). Returns { ok: true, address, accounts } or { ok: false, reason }.
 * Never throws.
 */
export async function connect({ ask, waitMs, signal, win = globalThis } = {}) {
  if (!Number.isFinite(waitMs) || waitMs <= 0) waitMs = WAIT_MS;
  const getAccounts = ask ?? (typeof win?.kondor?.getAccounts === 'function' ? () => win.kondor.getAccounts() : null);
  if (!getAccounts) return { ok: false, reason: 'no-kondor-js' };
  if (signal?.aborted) return { ok: false, reason: 'cancelled' };
  let timer;
  let onAbort;
  const stop = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'slow' }), waitMs);
    onAbort = () => resolve({ ok: false, reason: 'cancelled' });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const answer = Promise.resolve()
    .then(() => getAccounts())
    .then((accounts) => {
      const list = (Array.isArray(accounts) ? accounts : [])
        .map((a) => (typeof a === 'string' ? { address: a, name: '' } : { address: String(a?.address ?? ''), name: String(a?.name ?? '').slice(0, 60) }))
        .filter((a) => ADDRESS.test(a.address));
      return list.length ? { ok: true, address: list[0].address, accounts: list } : { ok: false, reason: 'no-account' };
    }, (error) => ({ ok: false, reason: /did not answer|not found|could not start|not installed/i.test(String(error?.message ?? '')) ? 'slow' : 'refused' }));
  try {
    return await Promise.race([answer, stop]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** "1AbC…xYz9": a short address for a button. */
export const shortAddress = (a) => (ADDRESS.test(String(a)) ? `${a.slice(0, 5)}…${a.slice(-4)}` : '');

/**
 * Puts a ready connect button in `box` (an element): Connect, then Cancel while waiting, then the short address and
 * Disconnect. Plain lines appear under it. onConnect(address, accounts) runs once connected; onDisconnect() after.
 * Everything is shown as text. Returns { connect, disconnect, address() }.
 */
export function mountConnectButton(box, { ask, waitMs, onConnect = () => {}, onDisconnect = () => {}, doc = box.ownerDocument } = {}) {
  const el = (tag, props = {}, text = '') => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    return e;
  };
  const button = el('button', { type: 'button', class: 'kit-connect' }, 'Connect wallet');
  const cancel = el('button', { type: 'button', class: 'kit-cancel', hidden: '' }, 'Cancel');
  const line = el('p', { class: 'kit-line', role: 'status', 'aria-live': 'polite' });
  const install = el('a', { class: 'kit-install', href: KONDOR_URL, target: '_blank', rel: 'noopener noreferrer', hidden: '' }, 'Install Kondor');
  box.replaceChildren(button, cancel, line, install);
  let current = '';
  let waiting = null;

  const show = (reason) => {
    const o = explain(reason);
    line.textContent = o.words;
    line.className = `kit-line ${o.tone}`;
    install.hidden = !o.install;
  };

  async function doConnect() {
    if (current) return disconnect();
    waiting = new AbortController();
    button.disabled = true;
    button.textContent = 'Waiting for the wallet…';
    cancel.hidden = false;
    install.hidden = true;
    line.textContent = '';
    const r = await connect({ ask, waitMs, signal: waiting.signal });
    waiting = null;
    button.disabled = false;
    cancel.hidden = true;
    if (r.ok) {
      current = r.address;
      button.textContent = `${shortAddress(r.address)} · Disconnect`;
      show('connected');
      onConnect(r.address, r.accounts);
    } else {
      button.textContent = 'Connect wallet';
      show(r.reason);
    }
    return r;
  }

  function disconnect() {
    current = '';
    button.textContent = 'Connect wallet';
    line.textContent = 'Disconnected. Nothing is kept.';
    line.className = 'kit-line info';
    onDisconnect();
    return { ok: false, reason: 'disconnected' };
  }

  button.addEventListener('click', doConnect);
  cancel.addEventListener('click', () => waiting?.abort());
  return { connect: doConnect, disconnect, address: () => current };
}
