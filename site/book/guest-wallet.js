// The book's guest wallet: a real Koinos key made in this browser, kept only in this browser, so a
// reader can start without installing anything. Carl's rule (2026-12-06): a warning stays on screen
// until a real wallet (Kondor, or a phone wallet such as Koin Vault) is connected, and the key can
// be backed up and imported into Kondor at any time.
//
// Safety:
// - The key is made with the browser's crypto.getRandomValues and never leaves this browser: no
//   network call here sends it anywhere, and the page's Content-Security-Policy only allows this site.
// - The key is shown only when the reader presses "Show my key" or "Download backup", never typed in.
// - Practice mode signs nothing; the key only gives the reader a real address they can keep.
// - It is meant for small amounts; the book says so wherever the key is shown.

export const STORE = 'koinos-tools.book.guest.v1';
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const WIF = /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/;
// secp256k1 group order: a private key must be 1 .. N-1
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// 32 random bytes that make a valid key (tries again in the 1 in 2^128 case it is out of range).
export function randomKeyHex(random = (a) => globalThis.crypto.getRandomValues(a)) {
  for (let i = 0; i < 8; i++) {
    const bytes = random(new Uint8Array(32));
    const hex = toHex(bytes);
    const n = BigInt(`0x${hex}`);
    if (n > 0n && n < N) return hex;
  }
  throw new Error('This browser could not make a random key. Try another browser.');
}

// Make a new guest wallet. Signer is koilib's (passed in so tests can use the npm package).
export function createGuest(Signer, random) {
  const signer = new Signer({ privateKey: randomKeyHex(random) });
  const wallet = { address: signer.getAddress(), wif: signer.getPrivateKey('wif'), backedUp: false, kondor: null, made: new Date().toISOString().slice(0, 10) };
  if (!KOINOS_ADDRESS.test(wallet.address) || !WIF.test(wallet.wif)) throw new Error('The wallet could not be made. Reload and try again.');
  return wallet;
}

// The saved wallet, only if it is whole and its key really gives its address.
export function loadGuest(store, Signer) {
  try {
    const w = JSON.parse(store?.getItem(STORE) ?? 'null');
    if (!w || !KOINOS_ADDRESS.test(w.address) || !WIF.test(w.wif)) return null;
    if (!Signer || Signer.fromWif(w.wif).getAddress() !== w.address) return null; // no koilib: cannot check, so do not trust it
    return { address: w.address, wif: w.wif, backedUp: w.backedUp === true, kondor: KOINOS_ADDRESS.test(w.kondor ?? '') ? w.kondor : null, made: String(w.made ?? '').slice(0, 10) };
  } catch {
    return null;
  }
}

export function saveGuest(store, wallet) {
  try {
    store?.setItem(STORE, JSON.stringify(wallet));
    return true;
  } catch {
    return false; // private mode: the wallet lasts until the tab closes
  }
}

// The text of the backup file the reader downloads.
export function backupText(wallet) {
  return [
    'Koinos guest wallet from the Koinos Tools picture book',
    `Made: ${wallet.made}`,
    '',
    `Address (safe to share): ${wallet.address}`,
    `Private key, WIF (NEVER share this, anyone with it can take your coins): ${wallet.wif}`,
    '',
    'To use it in Kondor: open Kondor, choose "Import account" (or "Add account" then "Import"),',
    'paste the private key above, and save. Keep this file somewhere private, not in a folder that syncs',
    'to the cloud (like OneDrive), or delete it after importing.',
    'This wallet is for small, learning amounts. Keep real savings in a wallet you set up yourself.',
    '',
  ].join('\n');
}

// What the warning says, from the wallet's state. null = no warning (a real wallet is connected).
export function warning(wallet) {
  if (!wallet) return 'You have no wallet yet. Make a guest wallet on the first pages.';
  if (wallet.kondor === wallet.address) return null;
  if (wallet.kondor && wallet.backedUp) return null; // a real wallet is connected and the guest key is backed up
  if (!wallet.backedUp) return 'Guest wallet, not backed up: if you clear this browser, it is gone. Back it up or connect Kondor.';
  return 'Guest wallet: it lives in this browser only. Connect Kondor (or Koin Vault) to keep it safe.';
}
