// How much Mana setting up a sealed contract needs right now, and whether the paying wallet has it (read only).
// In its own file so pages that never set anything up do not load the cost rule.

import { uploadCost } from '../../airdrop-claims/src/deploy.js';
import { getMana } from '../../koilib-fixes/src/index.js';

/**
 * What a set-up needs and what the paying wallet has, read live: { need, available, enough } in KOIN's smallest unit
 * (1 Mana = 1 KOIN). need: the upload of this code and ABI at the chain's prices now, with some room.
 */
export async function readSetupMana({ provider, payer, bytecode, abi }) {
  const [{ resource_limit_data: limits } = {}, mana] = await Promise.all([provider.call('chain.get_resource_limits', {}), getMana(provider, payer)]);
  const need = uploadCost({ codeBytes: bytecode.length, abiBytes: JSON.stringify(abi).length }, limits);
  const available = BigInt(mana.available ?? 0n);
  return { need, available, enough: available >= need };
}
