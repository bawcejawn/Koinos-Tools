// Koinos address checks (base58, 25 bytes, valid checksum).

import { utils } from 'koilib';

export function isAddress(address) {
  if (typeof address !== 'string' || !/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return false;
  try {
    return utils.decodeBase58(address).length === 25 && utils.isChecksumAddress(address);
  } catch {
    return false;
  }
}

export function assertAddress(address) {
  if (!isAddress(address)) throw new Error('not a valid Koinos address');
}
