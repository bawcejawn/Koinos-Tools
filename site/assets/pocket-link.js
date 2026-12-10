// Pocket Signer link from Koinos Tools (gitlab.com/bawcejawn-group/koinos-tools), MIT License. Other sites may copy this file as is.
// Koinos Tools' side of the Pocket Signer link (Carl, 2026-12-08: Pocket Signer must work with every tool, so a
// Kondor outage never holds anyone up). Pocket Signer runs on its own site, https://pocket-signer.pages.dev/, in its
// own tab: the key is opened there and never comes here. This file opens that tab from a click, and asks it, with
// postMessage only, for the address the person shares and for signatures the person checks and signs there.
//
// Pocket Signer's rules for these messages are in tools/pocket-signer/src/link.js (a test keeps PROTOCOL the same).

export const PROTOCOL = 'pocket-signer/1';
export const POCKET_ORIGIN = 'https://pocket-signer.pages.dev';
export const POCKET_URL = `${POCKET_ORIGIN}/`;
// The Pocket Signer tab's name: random, one per Koinos Tools tab (kept for this tab only), never a fixed public name,
// so no other page can find that tab by name and send it somewhere else.
const NAME_KEY = 'koinos-tools.pocket-window';
const NAME = /^pocket-[0-9a-f]{24}$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
/** How long a request waits for the person in the Pocket Signer tab. */
export const ASK_WAIT_MS = 10 * 60_000;
/** How long a page waits for an open Pocket Signer tab to say hello (phones slow down tabs in the background). */
export const LINK_WAIT_MS = 8_000;

/**
 * Where Pocket Signer is. Always its own site; only a page running on this computer (the tests) may name another
 * Pocket Signer on this computer with ?pocket=.
 */
export function pocketOrigin(loc = globalThis.location) {
  const asked = new URLSearchParams(loc?.search ?? '').get('pocket');
  if (asked && LOCAL_HOST.test(loc?.hostname ?? '') && LOCAL_ORIGIN.test(asked)) return asked;
  return POCKET_ORIGIN;
}

const link = { win: null, address: '', hellosSeen: false, lastHello: 0, hellos: [], waits: new Map() };
// A linked tab that has not said hello for this long (it moved to another site, or the phone froze it) may be
// replaced by another Pocket Signer tab. Phones slow background tabs to about one timer a minute.
export const STALE_LINK_MS = 90_000;

function windowName() {
  try {
    let name = globalThis.sessionStorage?.getItem(NAME_KEY) ?? '';
    if (!NAME.test(name)) {
      name = `pocket-${newId()}`;
      globalThis.sessionStorage?.setItem(NAME_KEY, name);
    }
    return name;
  } catch {
    return `pocket-${newId()}`;
  }
}

const newId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

function onMessage(event) {
  if (event.origin !== pocketOrigin()) return;
  const m = event.data;
  if (!m || typeof m !== 'object' || m.protocol !== PROTOCOL || typeof m.type !== 'string') return;
  if (link.win && event.source !== link.win && m.type !== 'hello') return;
  if (m.type === 'hello') {
    // Another Pocket Signer tab never takes over a live link, so it cannot change which address this page thinks is
    // shared (A Few Pools review, 2026-12-09). A new tab links up only when the linked one is gone.
    if (link.win && !link.win.closed && event.source !== link.win && Date.now() - link.lastHello < STALE_LINK_MS) return;
    const isNew = link.win !== event.source;
    link.win = event.source;
    link.hellosSeen = true;
    link.lastHello = Date.now();
    link.address = ADDRESS.test(String(m.address ?? '')) ? m.address : '';
    // Answered once per Pocket Signer tab (it says hello every 2 seconds).
    if (isNew) post({ type: 'app-hello' });
    for (const done of link.hellos.splice(0)) done();
    return;
  }
  if (m.type === 'disconnected') {
    link.address = '';
    for (const [id, w] of link.waits) w.fail(new Error('Pocket Signer was disconnected. Nothing was signed.'), id);
    document.dispatchEvent(new CustomEvent('koinos-tools:pocket-disconnected'));
    return;
  }
  const w = link.waits.get(String(m.id));
  if (!w) return;
  if (m.type === 'refused') w.fail(new Error(String(m.message ?? 'Pocket Signer said no. Nothing was signed.').slice(0, 300)));
  else if (m.type === w.answer) w.done(m);
}

let listening = false;
function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('message', onMessage);
}
listen();

function post(message) {
  if (!link.win || link.win.closed) return false;
  link.win.postMessage({ protocol: PROTOCOL, ...message }, pocketOrigin());
  return true;
}

/** True when a Pocket Signer tab opened from this tab is there and has said hello. */
export const pocketOpen = () => Boolean(link.win && !link.win.closed);

/**
 * Opens the Pocket Signer tab, or brings it forward. Call it straight from a click (browsers block a tab opened
 * any other way). Returns false when the browser blocked it.
 */
export function openPocket() {
  if (pocketOpen()) {
    try { link.win.focus(); } catch { /* the browser decides */ }
    return true;
  }
  const origin = pocketOrigin();
  const url = origin === POCKET_ORIGIN ? POCKET_URL : `${origin}/?app=${encodeURIComponent(location.origin)}`;
  // Not "noopener": Pocket Signer needs to know this tab opened it, and answers only its allowed sites.
  // First look for this tab's own Pocket Signer tab by its name, without loading anything: after a page change it
  // is still open, and opening its address again would reload it and wipe the key. Only a new, empty tab is sent
  // to Pocket Signer.
  const win = window.open('', windowName());
  if (!win) return false;
  let empty = false;
  try {
    empty = win.location.href === 'about:blank';
  } catch {
    empty = false; // another site's page: the Pocket Signer tab that is already open
  }
  if (empty) win.location.href = url;
  else {
    try { win.focus(); } catch { /* the browser decides */ }
  }
  link.win = win;
  link.hellosSeen = false;
  link.lastHello = Date.now(); // the new tab gets its time to say hello before any other may link
  return true;
}

function waitForLink(ms = LINK_WAIT_MS) {
  if (pocketOpen() && link.hellosSeen) return Promise.resolve();
  return new Promise((yes, no) => {
    const timer = setTimeout(() => {
      link.hellos = link.hellos.filter((f) => f !== done);
      // A tab by that name that never says hello (moved to another site, or a copied tab's name): next time make a
      // new Pocket Signer tab under a new name instead of bringing this one forward again.
      if (!link.hellosSeen) {
        link.win = null;
        try { globalThis.sessionStorage?.removeItem(NAME_KEY); } catch { /* a new name is made anyway */ }
      }
      no(new Error('Pocket Signer did not answer. Switch to the Pocket Signer tab for a moment (or use Connect wallet, then "Open Pocket Signer"), come back and try again. Nothing was signed.'));
    }, ms);
    const done = () => {
      clearTimeout(timer);
      yes();
    };
    link.hellos.push(done);
  });
}

function ask(type, answer, payload = {}, { onWait } = {}) {
  const id = newId();
  return new Promise((yes, no) => {
    const timer = setTimeout(() => w.fail(new Error('Pocket Signer did not answer in time. Nothing was signed.')), ASK_WAIT_MS);
    const finish = () => {
      clearTimeout(timer);
      link.waits.delete(id);
      onWait?.(null);
    };
    const w = {
      answer,
      done: (m) => { finish(); yes(m); },
      fail: (e) => { finish(); post({ type: 'cancel', id }); no(e); },
    };
    link.waits.set(id, w);
    if (!post({ type, id, ...payload })) {
      w.fail(new Error('Pocket Signer is not open. Use Connect wallet, then "Open Pocket Signer", then try again. Nothing was signed.'));
      return;
    }
    onWait?.({ cancel: () => w.fail(new Error('Cancelled. Nothing was signed.')), focus: () => { try { link.win?.focus(); } catch { /* */ } } });
  });
}

// A small bar while Pocket Signer has a request: go to its tab, or cancel.
function waitBar(what) {
  return (state) => {
    document.getElementById('pocket-wait')?.remove();
    if (!state) return;
    const bar = document.createElement('div');
    bar.id = 'pocket-wait';
    bar.className = 'pocket-wait';
    bar.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = `${what} Pocket Signer… `;
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Go to Pocket Signer';
    go.addEventListener('click', () => state.focus());
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'secondary';
    stop.textContent = 'Cancel';
    stop.addEventListener('click', () => state.cancel());
    bar.append(text, go, ' ', stop);
    document.body.append(bar);
  };
}

/**
 * The address the person shares from Pocket Signer, as [address]. Opens the Pocket Signer tab when it is not open,
 * so call it from a click.
 */
export async function pocketAccounts() {
  if (!pocketOpen() && !openPocket()) {
    throw new Error('Your browser blocked the Pocket Signer tab. Allow pop-ups for this site, then press Connect again.');
  }
  await waitForLink(30_000);
  const m = await ask('accounts', 'accounts', {}, { onWait: waitBar('Share your address in') });
  const list = Array.isArray(m.accounts) ? m.accounts.filter((a) => ADDRESS.test(String(a))).slice(0, 1) : [];
  if (!list.length) throw new Error('Pocket Signer shared no address.');
  link.address = list[0];
  return list;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A signer for koilib-style code, like Kondor's: getAddress and signTransaction. The person checks each
 * transaction in Pocket Signer's own box and presses Sign there. The answer must be the same transaction with one
 * more signature, or it is refused.
 */
export function pocketSigner(address) {
  return {
    getAddress: () => address,
    async signTransaction(transaction) {
      const sent = JSON.parse(JSON.stringify(transaction));
      await waitForLink();
      // A Pocket Signer tab opened again: the person shares the address there again before anything is signed.
      if (!link.address) {
        const shared = await ask('accounts', 'accounts', {}, { onWait: waitBar('Share your address in') });
        link.address = Array.isArray(shared.accounts) && ADDRESS.test(String(shared.accounts[0])) ? shared.accounts[0] : '';
      }
      if (link.address !== address) throw new Error(`Pocket Signer has another wallet open (${link.address || 'none'}). Open ${address} there, or connect that wallet here. Nothing was signed.`);
      const m = await ask('sign', 'signed', { transaction: sent }, { onWait: waitBar('Check and sign in') });
      const got = m.transaction;
      const before = Array.isArray(sent.signatures) ? sent.signatures : [];
      const ok = got && typeof got === 'object' && got.id === sent.id && same(got.header, sent.header) && same(got.operations, sent.operations)
        && Array.isArray(got.signatures) && got.signatures.length === before.length + 1 && same(got.signatures.slice(0, before.length), before)
        && typeof got.signatures[before.length] === 'string';
      if (!ok) throw new Error('Pocket Signer answered with a different transaction. It was not used.');
      return JSON.parse(JSON.stringify(got));
    },
    async sendTransaction() {
      throw new Error('not used: the page sends the signed transaction itself');
    },
  };
}

/** For the tests: forget the Pocket Signer tab (the window name stays). */
export function resetPocketLink() {
  link.win = null;
  link.address = '';
  link.hellosSeen = false;
}
