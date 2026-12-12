// I think I got hacked (roadmap item 114): a calm, numbered plan for the worst moment, with each step opening the
// Koinos Tools page that does it, already filled in with the person's address. No network, nothing stored, nothing
// signed. Runs in Node.js 22+ and the browser.

import { addressBytes } from '../../kit/src/chain-read.js';

// Each step: what to do, why, and the page that does it ({ page, withAddress }). Order matters: stop the bleeding
// first (approvals can be spent at any moment), then a safe wallet, then move what is left.
export const PLAN = Object.freeze([
  { id: 'stop', title: 'Stop and breathe',
    do: 'Do not reply to anyone who messaged you. Never type your seed phrase or key into any site or chat.',
    why: 'People who offer to "recover" your coins are almost always a second scam.', page: null },
  { id: 'approvals', title: 'Cancel spending rights',
    do: 'Open your approvals and cancel any you do not know, starting with the biggest.',
    why: 'An approval lets a contract take your tokens at any time, even without your key.', page: 'allowances', withAddress: true },
  { id: 'new-wallet', title: 'Make a new wallet',
    do: 'Make a brand-new wallet in Kondor (or another wallet) on a device you trust, and write the new words on paper.',
    why: 'If your key or words leaked, the old wallet can never be safe again.', page: 'which-wallet' },
  { id: 'move', title: 'Move what is left',
    do: 'See what the old wallet still holds, then send it to the new wallet from your own wallet app. Send tokens first and KOIN last: KOIN pays the Mana for each send, and a little may have to wait until your Mana refills.',
    why: 'Whoever has the key can empty it at any moment, so be quick, and send a small amount first to check the new address.', page: 'portfolio', withAddress: true },
  { id: 'control', title: 'Check who controls the account',
    do: 'Scan the old wallet for anything that lets someone else act for it.',
    why: 'Some attacks add a contract or a second key to an account instead of taking coins straight away.', page: 'wallet-scanner', withAddress: true },
  { id: 'history', title: 'See what happened',
    do: 'Look at the wallet history to find what was sent, when, and to which address.',
    why: 'Knowing which address took your coins helps warn others and is what police or exchanges ask for.', page: 'wallet-history', withAddress: true },
  { id: 'warn', title: 'Warn others',
    do: 'Report the scam address or site, and save it in your address book as a scam.',
    why: 'A report puts a warning on every Koinos Tools page that shows that address.', page: 'report-scam' },
]);

/** A wallet address checked without any network read; null for an empty box. Throws plain words for a typo. */
export async function readAddress(text) {
  const a = String(text ?? '').trim();
  if (!a) return null;
  await addressBytes(a);
  return a;
}

/** The plan with a link for each step: relative to the site's pages, with ?address= where the page takes one. */
export function planLinks(address = null, { network = 'mainnet' } = {}) {
  return PLAN.map((step) => {
    if (!step.page) return { ...step, href: null };
    const q = new URLSearchParams();
    if (address && step.withAddress) q.set('address', address);
    if (network === 'local' && step.withAddress) q.set('network', 'local');
    const query = q.toString();
    return { ...step, href: `../${step.page}/${query ? `?${query}` : ''}` };
  });
}
