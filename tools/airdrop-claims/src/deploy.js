// One-time set-up of the shared claims contract on a network (Carl does it on mainnet himself, in his own Kondor).
// The upload comes from a NEW, empty account: its address becomes the claims contract, all three "authorizes"
// switches are on (the code then refuses new code, transactions as itself and token moves it did not start), and
// the KOIN that account holds for Mana stays there (build 3 never books it as anyone's airdrop: audit AB-012). So this module also says, from the chain's live
// prices, how much KOIN the upload needs: send that much and no more.
// Browser and Node.js. Signs only in the person's own wallet, through the escrow's checked signing path.

import { checkSetupAccount } from '../../allowances/src/sealed.js';
import { checkNetwork, sha256Hex, signAndSend } from '../../escrow/src/escrow.js';
import { rpc as readLimits } from '../../token-launch/src/settings.js';
import { readContractState } from '../../upgrade-transparency/src/upgrades.js';
import { CLAIMS_ABI } from './abi.js';
import { checkUpgraderChoice } from '../../kit/src/upgrade.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { CLAIMS_SHA256, checkClaimsContract, deployOperations } from './claims.js';

/**
 * What an upload uses, measured on mainnet: the disk cost is charged on the code's bytes, the network cost on the
 * whole transaction (code, ABI and the rest), plus a little compute. BUN's set-up on 2026-12-07 (64,350 bytes of
 * code, 7,055 of ABI) used 47.28 KOIN; this rule gives 47.24 for it at that day's prices.
 */
export const UPLOAD_COMPUTE = 2_500_000n; // compute units of an upload with a small set-up call (BUN: about 2.4 million)
export const UPLOAD_TX_EXTRA = 600; // bytes of a transaction beyond the code and the ABI (header, signature, ids)
export const UPLOAD_SPARE_PERCENT = 2n; // prices move a little between this reading and the signature

/** KOIN (in satoshi, 8 decimals) an upload of `codeBytes` bytes of code and `abiBytes` of ABI needs as Mana, at `limits`. */
export function uploadCost({ codeBytes, abiBytes = 0, extraBytes = UPLOAD_TX_EXTRA }, limits) {
  if (!Number.isInteger(codeBytes) || codeBytes <= 0) throw new TypeError('codeBytes must be a whole number above 0');
  const disk = BigInt(limits?.disk_storage_cost ?? 0);
  const net = BigInt(limits?.network_bandwidth_cost ?? 0);
  const compute = BigInt(limits?.compute_bandwidth_cost ?? 0);
  if (disk <= 0n || net <= 0n) throw new Error('The node did not give the chain\'s Mana prices. Try again in a minute.');
  const exact = BigInt(codeBytes) * disk + BigInt(codeBytes + abiBytes + extraBytes) * net + UPLOAD_COMPUTE * compute;
  const withSpare = exact + (exact * UPLOAD_SPARE_PERCENT) / 100n;
  // up to the next 0.1 KOIN, so the amount is easy to type in Kondor
  return ((withSpare + 9_999_999n) / 10_000_000n) * 10_000_000n;
}

/** Live: the KOIN (satoshi) the claims contract's upload needs on the chain `url` points to, from its code and ABI. */
export async function claimsUploadKoin(url, bytecode, options) {
  const { resource_limit_data: limits } = await readLimits(url, 'chain.get_resource_limits', {}, options);
  return uploadCost({ codeBytes: bytecode.length, abiBytes: JSON.stringify(CLAIMS_ABI).length }, limits);
}

/**
 * Uploads the shared claims contract from a NEW, empty account (its address becomes the contract's). Only the build
 * this repo publishes is accepted. upgrader: the separate upgrade wallet (Carl's shared contract), or '' to seal the
 * code for good. Returns { contract, transactionId, blockNumber, rcUsed }.
 */
export async function deployClaims({ provider, nodeUrl, signer, bytecode, network, upgrader = '', waitMs = 90_000, onStep = () => {}, deps = {} }) {
  if (!provider || !signer || !nodeUrl || !bytecode) throw new TypeError('provider, nodeUrl, signer and bytecode are required');
  const d = { checkSetupAccount, checkClaimsContract, readContractState, signAndSend, ...deps };
  onStep('check');
  const chainId = await checkNetwork(provider, network);
  const sha = await sha256Hex(bytecode);
  if (sha !== CLAIMS_SHA256) throw new Error(`The claims contract code is not the build Koinos Tools publishes (fingerprint ${sha.slice(0, 12)}…). Reload the page. Nothing was sent.`);
  const contract = signer.getAddress();
  checkUpgraderChoice(upgrader, contract, { mainnet: isMainnetChainId(chainId) });
  if ((await d.readContractState(nodeUrl, contract)).exists) throw new Error('This address already has a contract. Make a NEW, empty account in Kondor for the claims contract. Nothing was sent.');
  await d.checkSetupAccount(provider, contract, { network });
  const sent = await d.signAndSend({ provider, signer, chainId, network, payer: contract, operations: await deployOperations(contract, bytecode, upgrader), waitMs, onStep,
    retryNote: 'Look the NEW account up in the wallet scanner in a minute: if it shows a contract, it worked. Do not upload again.' });
  onStep('confirm');
  try {
    await d.checkClaimsContract(nodeUrl, contract, provider, { network });
  } catch (e) {
    throw new Error(`Sent (transaction ${sent.transactionId}) to ${contract}, but the claims contract does not read back as expected yet: ${e.message}`);
  }
  return { contract, ...sent };
}
