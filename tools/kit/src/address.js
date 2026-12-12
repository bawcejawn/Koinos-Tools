// Koinos address check (audit AB-133): base58, 25 bytes, and the 4-byte checksum must match. A one-letter typo
// passes a plain pattern check but fails the checksum, so every place that sends tokens or names a wallet
// runs this before building anything. Used in Node and in pages (koilib is bundled there).

import { utils } from 'koilib';

export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** true only for a well-formed Koinos address with a matching checksum. */
export function isKoinosAddress(text) {
  const a = String(text ?? '');
  if (!KOINOS_ADDRESS.test(a)) return false;
  try {
    return utils.decodeBase58(a).length === 25 && utils.isChecksumAddress(a);
  } catch {
    return false;
  }
}

/** true when it looks like an address but its checksum is wrong (a typo). */
export const isAddressTypo = (text) => KOINOS_ADDRESS.test(String(text ?? '')) && !isKoinosAddress(text);
