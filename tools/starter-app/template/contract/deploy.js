// Puts your contract on the local test chain (`npm run contract:deploy` builds it first). Never on mainnet.
//
// A contract lives at an account's address. Each run makes a fresh account with a random, worthless key (kept in memory
// only), gives it test KOIN and uploads the code there, so every deploy is a new, empty contract. It then writes
// contract/practice.json, where `npm run practice` finds the address. When you restart the test chain, run it again.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainnet } from '../koinos.js';
import { KIT, fundPractice, testChain } from '../practice.js';
import { blockReceipt } from '../send.js';
import { NAME } from './messages.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WASM = join(HERE, 'build', 'contract.wasm');
export const PLACE = join(HERE, 'practice.json');

/** Uploads the built contract to the test chain. koilib: { Contract, Provider, Signer }. Returns { address, chainId, block, mana }. */
export async function deploy({ kit = KIT, wasm = WASM, place = PLACE, koilib }) {
  if (!existsSync(wasm)) throw new Error('There is no built contract yet. Run: npm run contract:deploy');
  const { ABI } = await import(`../${NAME}-abi.js`);
  const { Contract, Provider, Signer } = koilib;
  const info = await testChain(kit);
  const provider = new Provider([info.rpcUrl]);
  const signer = new Signer({ privateKey: randomBytes(32).toString('hex'), provider });
  const address = signer.getAddress();
  await fundPractice(kit, { address, koin: '100', token: '0' });
  const chainId = await provider.getChainId();
  if (isMainnet(chainId) || chainId !== info.chainId) throw new Error('That node is not the local test chain. Nothing was sent.');
  const contract = new Contract({ id: address, abi: ABI, bytecode: readFileSync(wasm), provider, signer });
  const { transaction } = await contract.deploy();
  const { blockNumber } = await transaction.wait('byBlock', 60_000);
  const receipt = await blockReceipt(provider, blockNumber, transaction.id); // the block says whether it worked
  if (!receipt || receipt.reverted) throw new Error(`The upload failed: ${(receipt?.logs ?? []).join('; ') || 'no receipt'}`);
  writeFileSync(place, `${JSON.stringify({ address, chainId }, null, 2)}\n`);
  return { address, chainId, block: Number(blockNumber), mana: Number(receipt.rc_used ?? 0) / 1e8 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { address, mana } = await deploy({ koilib: await import('koilib') });
    console.log(`\nYour contract is on the local test chain at ${address} (${mana} test Mana; mainnet costs far more).\nNow run: npm run practice   (already running? just reload the page)\n`);
  } catch (e) {
    console.error(`\n${e.message}\n`);
    process.exit(1);
  }
}
