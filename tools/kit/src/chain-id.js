// Is this chain id Koinos mainnet's? Compared as BYTES (audit AB-009): a node may spell the same id in standard
// base64 (+ / =) or base64url (- _), padded or not, and it is still mainnet. No imports: used in Node and pages.

export const MAINNET_CHAIN_ID_B64URL = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** base64 or base64url text -> bytes, or null when it is not base64 at all. */
export function chainIdBytes(text) {
  const s = String(text ?? '').trim().replace(/=+$/, '');
  if (!s || s.length % 4 === 1) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    let v = ALPHABET.indexOf(ch);
    if (v < 0) v = ch === '+' || ch === '-' ? 62 : ch === '/' || ch === '_' ? 63 : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(out);
}

const MAINNET = chainIdBytes(MAINNET_CHAIN_ID_B64URL);

/** True when two chain ids are the same bytes (null/garbage never matches). */
export function sameChainId(a, b) {
  const x = chainIdBytes(a);
  const y = chainIdBytes(b);
  return Boolean(x && y && x.length === y.length && x.every((v, i) => v === y[i]));
}

/** True when `id` is Koinos mainnet's chain id, however it is spelled. */
export function isMainnetChainId(id) {
  const x = chainIdBytes(id);
  return Boolean(x && x.length === MAINNET.length && x.every((v, i) => v === MAINNET[i]));
}
