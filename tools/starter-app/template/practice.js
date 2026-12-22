// Practice mode (`npm run practice`): the same app on the local test chain kit, with fake coins and a throwaway
// wallet, so you can press every button before anything is real. No Kondor and no KOIN needed.
//
// Options: `npm run practice -- --no-koin` (a wallet with no KOIN, so no Mana) and `--station <address>` (a Mana Station you
// set up on the test chain), to see how your app treats people who hold nothing.
//
// - It works only with the kit on this computer (https://koinos-tools.pages.dev/local-chain/), never with mainnet.
// - The practice wallet's key is made at random each time, kept in this program's memory only, and is worthless: the test
//   chain disappears when you stop it. Never put a real key here. `npm run build` leaves practice mode out.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainnet } from './koinos.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const KIT = 'http://127.0.0.1:8281'; // the kit's coin tap: it tells where the chain is and hands out test coins
const HELP = `The local test chain is not running on this computer. Start it first (free, needs Docker):
https://koinos-tools.pages.dev/local-chain/
Then run this again.`;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const LOCAL_NODE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/;

async function ask(url, body) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000), ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  } catch {
    throw new Error(HELP);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(`The local test chain answered with a problem: ${json?.error ?? `HTTP ${res.status}`}`);
  return json;
}

/** The running test chain's details, or a plain Error. Never anything but the kit on this computer. */
export async function testChain(kit = KIT) {
  const info = await ask(`${kit}/info`);
  if (!LOCAL_NODE.test(String(info.rpcUrl ?? '')) || !info.chainId || isMainnet(info.chainId)) throw new Error('That is not the local test chain kit. Practice mode never uses a real network.');
  return info;
}

/** Test coins from the kit's tap: { address, koin: '100', token: '100' }. */
export const fundPractice = (kit, grant) => ask(`${kit}/fund`, grant);

/** The address `npm run contract:deploy` wrote down, or '' when there is none on this run of the test chain. */
export function practiceContract(chainId, file = join(HERE, 'contract', 'practice.json')) {
  if (!existsSync(file)) return '';
  try {
    const place = JSON.parse(readFileSync(file, 'utf8'));
    return place.chainId === chainId && ADDRESS.test(place.address) ? place.address : '';
  } catch {
    return '';
  }
}

/**
 * Finds the running test chain, makes a practice wallet with test coins, and returns the files that differ in practice
 * mode: { files: { name: () => text }, address }. They are made again on every request, so your edits show on reload.
 */
export async function startPractice({ kit = KIT, root = HERE, Signer, koin = '100', station = '', place } = {}) {
  if (station && !ADDRESS.test(station)) throw new Error('--station needs the address of a Mana Station on your test chain (it starts with 1).');
  const info = await testChain(kit);
  const node = info.rpcUrl;
  const key = randomBytes(32).toString('hex');
  const address = new Signer({ privateKey: key }).getAddress();
  await fundPractice(kit, { address, koin, token: '100' });
  const token = (t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals });
  const read = (name) => readFileSync(join(root, name), 'utf8');
  const swap = (text, from, to, what) => {
    if (!from.test(text)) throw new Error(`Practice mode could not change ${what}.`);
    return text.replace(from, () => to);
  };
  // Your own settings, with the test chain's node and coins. Mainnet's stations and contracts do not exist there: a station
  // comes from --station, your contract from `npm run contract:deploy` (looked up on every load, so a new deploy shows).
  const settings = () => JSON.stringify({
    practice: true, node, koin: token(info.koin), extra: token(info.testToken), manaStation: station, guestbook: practiceContract(info.chainId, place),
  });
  return {
    address,
    files: {
      'config.js': () => `${swap(read('config.js'), /export const CONFIG\b/, 'const YOURS', 'config.js: keep its "export const CONFIG" line')}
// Practice mode: the test chain instead of mainnet.
export const CONFIG = Object.freeze({ ...YOURS, name: \`\${YOURS.name} (practice)\`, ...${settings()} });
`,
      'index.html': () => swap(read('index.html'), /connect-src [^;"]*/, `connect-src ${node}`, 'index.html: keep its connect-src'),
      // The practice wallet stands in for Kondor.
      'lib/kondor.min.js': () => swap(swap(read('practice-wallet.js'), /'PRACTICE_KEY'/, JSON.stringify(key), 'the wallet'), /'PRACTICE_CHAIN'/, JSON.stringify(info.chainId), 'the wallet'),
    },
  };
}
