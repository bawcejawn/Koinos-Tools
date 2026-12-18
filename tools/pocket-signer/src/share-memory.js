// "Address shared with <site>", remembered for this tab only (Knode Games owner test, 2026-12-18: fewer taps).
// After 5 quiet minutes the key is dropped; when the person opens the SAME key again in the SAME tab, the linked
// site gets its address back without the Share step. A different key, another site, or a new tab still asks.
//
// What is kept: the linked site's address (origin) and the wallet's public address, in sessionStorage, which only
// this tab of Pocket Signer's own site can read and which the browser drops when the tab closes. Never the key.

import { ADDRESS } from './pocket.js';

/** The one name this file stores under. */
export const SHARE_KEY = 'pocket-signer.shared.v1';

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

/** Remember that `address` was shared with `origin` in this tab. Bad input stores nothing. */
export function rememberShare(origin, address, storage = globalThis.sessionStorage) {
  if (!ORIGIN.test(String(origin ?? '')) || !ADDRESS.test(String(address ?? ''))) return false;
  try {
    storage.setItem(SHARE_KEY, JSON.stringify({ v: 1, origin, address }));
    return true;
  } catch {
    return false; // storage full or turned off: the person just presses Share again
  }
}

/** Was exactly this `address` shared with exactly this `origin` in this tab? Anything odd counts as no. */
export function sharedBefore(origin, address, storage = globalThis.sessionStorage) {
  try {
    const kept = JSON.parse(storage.getItem(SHARE_KEY) ?? 'null');
    return Boolean(kept && kept.v === 1 && typeof kept.origin === 'string' && typeof kept.address === 'string'
      && ORIGIN.test(origin ?? '') && ADDRESS.test(address ?? '')
      && kept.origin === origin && kept.address === address);
  } catch {
    return false;
  }
}

/** Forget it: Disconnect pressed by the person, or "Don't share". */
export function forgetShare(storage = globalThis.sessionStorage) {
  try {
    storage.removeItem(SHARE_KEY);
  } catch { /* nothing to forget */ }
}
