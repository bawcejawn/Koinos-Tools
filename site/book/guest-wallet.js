// The book's guest wallet: a real Koinos key made in this browser, kept only in this browser, so a
// reader can start without installing anything. Carl's rule (2026-12-06): a warning stays on screen
// until a real wallet (Kondor, or a phone wallet such as Koin Vault) is connected, and the key can
// be backed up and imported into Kondor at any time.
//
// Safety:
// - The key is made with the browser's crypto.getRandomValues and never leaves this browser: no
//   network call here sends it anywhere, and the page's Content-Security-Policy only allows this site.
// - The key is shown only when the reader presses "Show my key" or "Download backup", never typed in.
// - Practice steps sign nothing. The "Get the real BUN/FLOUR" button signs ONE real claim on Koinos with this
//   key, in this browser (site/book/real.js); the book's sponsor pays its Mana.
// - It is meant for small amounts; the book says so wherever the key is shown.
// - Once Kondor holds the same account, the reader can make this browser forget the key (forgetKey): only the
//   address stays, so nothing on this site can read the key any more (audit AB-038).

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
    // a wallet whose key this browser forgot: the address only (its key is in Kondor)
    if (w && w.forgotten === true && w.wif === null && KOINOS_ADDRESS.test(w.address) && w.kondor === w.address) {
      return { address: w.address, wif: null, forgotten: true, backedUp: w.backedUp === true, kondor: w.address, made: String(w.made ?? '').slice(0, 10) };
    }
    if (!w || !KOINOS_ADDRESS.test(w.address) || !WIF.test(w.wif)) return null;
    if (!Signer || Signer.fromWif(w.wif).getAddress() !== w.address) return null; // no koilib: cannot check, so do not trust it
    return { address: w.address, wif: w.wif, backedUp: w.backedUp === true, kondor: KOINOS_ADDRESS.test(w.kondor ?? '') ? w.kondor : null, made: String(w.made ?? '').slice(0, 10) };
  } catch {
    return null;
  }
}

export function saveGuest(store, wallet) {
  try {
    if (wallet?.forgotten) store?.removeItem(STORE); // the old record with the key goes first, then only the address
    store?.setItem(STORE, JSON.stringify(wallet));
    return true;
  } catch {
    return false; // private mode: the wallet lasts until the tab closes
  }
}

// True when this browser still keeps the wallet's key.
export const hasKey = (wallet) => Boolean(wallet && wallet.wif);

// Forget the key in this browser, keeping the address. Only when Kondor holds this very account, so the reader
// can never lose their coins this way. Returns the wallet to save with saveGuest.
export function forgetKey(wallet) {
  if (!wallet || !wallet.wif) throw new Error('This browser already forgot the key.');
  if (wallet.kondor !== wallet.address) throw new Error('Bring this wallet into Kondor first (step 2 above), then connect Kondor. Otherwise forgetting the key here loses your coins.');
  return { address: wallet.address, wif: null, forgotten: true, backedUp: wallet.backedUp === true, kondor: wallet.address, made: wallet.made };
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
  if (wallet.forgotten) return null; // its key lives in Kondor only
  if (wallet.kondor === wallet.address) return null;
  if (wallet.kondor && wallet.backedUp) return null; // a real wallet is connected and the guest key is backed up
  if (!wallet.backedUp) return 'Guest wallet, not backed up: if you clear this browser, it is gone. Back it up or connect Kondor.';
  return 'Guest wallet: it lives in this browser only. Connect Kondor (or Koin Vault) to keep it safe.';
}
