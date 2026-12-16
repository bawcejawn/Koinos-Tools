// The chains a cross-chain swap can use: public test networks and chains on this computer, and the mainnets
// (real money) behind the MAINNET switch below, which is OFF.
// Each chain needs the swap contract deployed on it once: DEPLOYMENTS holds the address after Carl deploys it.
// On a test network the page can also take a typed address (it checks the code); on a mainnet it uses only
// DEPLOYMENTS.

// THE MAINNET SWITCH. Off: no new lock on any mainnet, in the library or on the page. Claim, refund and payOut
// always work, so turning it off again never traps coins already locked. Turn it on only in a reviewed pull request
// that also lists Carl's mainnet contracts in DEPLOYMENTS (tests check both).
export const MAINNET = Object.freeze({ swaps: false });

export const KOINOS = Object.freeze({
  'koinos-local': Object.freeze({ kind: 'koinos', key: 'koinos-local', label: 'Koinos local test chain', rpc: 'http://127.0.0.1:8280', network: 'test', symbol: 'tKOIN', tokens: {} }),
  'koinos-custom': Object.freeze({ kind: 'koinos', key: 'koinos-custom', label: 'Koinos test node (custom)', rpc: '', network: 'test', symbol: 'KOIN', tokens: {} }),
});

// Koinos mainnet: KOIN only for now (it can't be frozen or paused; other Koinos tokens run their own code).
export const KOINOS_MAINNET = Object.freeze({
  'koinos-mainnet': Object.freeze({ kind: 'koinos', key: 'koinos-mainnet', label: 'Koinos', rpc: 'https://api.koinos.io', network: 'mainnet', symbol: 'KOIN', tokens: Object.freeze({ KOIN: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK' }) /* the live KOIN contract (read on mainnet 2026-12-06: symbol KOIN); 15DJN4... is the old system one */ }),
});

// Native coin: token address 0x0000000000000000000000000000000000000000. USDC: Circle's test USDC
// (developers.circle.com/stablecoins/usdc-contract-addresses, checked 2026-12-05).
export const EVM = Object.freeze({
  'evm-11155111': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-11155111', chainId: 11155111, label: 'Ethereum Sepolia (test)', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', symbol: 'SepoliaETH', explorer: 'https://sepolia.etherscan.io', tokens: { USDC: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' } }),
  'evm-97': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-97', chainId: 97, label: 'BNB Chain testnet', rpc: 'https://bsc-testnet-rpc.publicnode.com', symbol: 'tBNB', explorer: 'https://testnet.bscscan.com', tokens: {} }),
  'evm-84532': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-84532', chainId: 84532, label: 'Base Sepolia (test)', rpc: 'https://sepolia.base.org', symbol: 'ETH', explorer: 'https://sepolia.basescan.org', tokens: { USDC: '0x036CbD53842c5426634e7929541eC2318f3dCF7e' } }),
  'evm-421614': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-421614', chainId: 421614, label: 'Arbitrum Sepolia (test)', rpc: 'https://sepolia-rollup.arbitrum.io/rpc', symbol: 'ETH', explorer: 'https://sepolia.arbiscan.io', tokens: { USDC: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d' } }),
  'evm-11155420': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-11155420', chainId: 11155420, label: 'OP Sepolia (test)', rpc: 'https://sepolia.optimism.io', symbol: 'ETH', explorer: 'https://sepolia-optimism.etherscan.io', tokens: { USDC: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7' } }),
  'evm-80002': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-80002', chainId: 80002, label: 'Polygon Amoy (test)', rpc: 'https://rpc-amoy.polygon.technology', symbol: 'POL', explorer: 'https://amoy.polygonscan.com', tokens: { USDC: '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582' } }),
  'evm-43113': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-43113', chainId: 43113, label: 'Avalanche Fuji (test)', rpc: 'https://api.avax-test.network/ext/bc/C/rpc', symbol: 'AVAX', explorer: 'https://testnet.snowtrace.io', tokens: { USDC: '0x5425890298aed601595a70AB815c96711a31Bc65' } }),
  'evm-31337': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-31337', chainId: 31337, label: 'EVM local test chain (this computer)', rpc: 'http://127.0.0.1:8545', symbol: 'ETH', explorer: '', tokens: {} }),
  // a second local EVM chain, to try a swap between two EVM chains (no Koinos side) on one computer
  'evm-31338': Object.freeze({ kind: 'evm', network: 'test', key: 'evm-31338', chainId: 31338, label: 'EVM local test chain 2 (this computer)', rpc: 'http://127.0.0.1:8546', symbol: 'ETH', explorer: '', tokens: {} }),
});

// EVM mainnets (real money). USDC: Circle's own USDC (developers.circle.com/stablecoins/usdc-contract-addresses,
// checked 2026-12-06); BNB Chain has no Circle USDC, so only its own coin. USDC can freeze an address and pause
// transfers: contract version 2 and the page's checks before each step handle that (see README).
export const EVM_MAINNET = Object.freeze({
  'evm-1': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-1', chainId: 1, label: 'Ethereum', rpc: 'https://ethereum-rpc.publicnode.com', symbol: 'ETH', explorer: 'https://etherscan.io', tokens: Object.freeze({ USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' }) }),
  'evm-56': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-56', chainId: 56, label: 'BNB Chain', rpc: 'https://bsc-rpc.publicnode.com', symbol: 'BNB', explorer: 'https://bscscan.com', tokens: Object.freeze({}) }),
  'evm-8453': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-8453', chainId: 8453, label: 'Base', rpc: 'https://mainnet.base.org', symbol: 'ETH', explorer: 'https://basescan.org', tokens: Object.freeze({ USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' }) }),
  'evm-42161': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-42161', chainId: 42161, label: 'Arbitrum One', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'ETH', explorer: 'https://arbiscan.io', tokens: Object.freeze({ USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' }) }),
  'evm-10': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-10', chainId: 10, label: 'OP Mainnet', rpc: 'https://mainnet.optimism.io', symbol: 'ETH', explorer: 'https://optimistic.etherscan.io', tokens: Object.freeze({ USDC: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85' }) }),
  'evm-137': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-137', chainId: 137, label: 'Polygon', rpc: 'https://polygon-rpc.com', symbol: 'POL', explorer: 'https://polygonscan.com', tokens: Object.freeze({ USDC: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' }) }),
  'evm-43114': Object.freeze({ kind: 'evm', network: 'mainnet', key: 'evm-43114', chainId: 43114, label: 'Avalanche C-Chain', rpc: 'https://api.avax.network/ext/bc/C/rpc', symbol: 'AVAX', explorer: 'https://snowtrace.io', tokens: Object.freeze({ USDC: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E' }) }),
});

// Chain ids of EVM mainnets (more than the ones listed), so a node or wallet on one of them is caught when a test
// network was picked.
export const EVM_MAINNET_IDS = Object.freeze([1, 56, 137, 8453, 42161, 10, 43114, 250, 100, 324, 59144, 534352]);

// AB-116: the EVM TEST chains, by chain id (an allow-list). Every other chain id is treated as a mainnet: pinned
// contracts only, the fee wallet always checked. A real chain missing from EVM_MAINNET_IDS is still a mainnet.
export const EVM_TEST_IDS = Object.freeze(Object.values(EVM).map((c) => c.chainId));
export const isEvmTestChainId = (id) => EVM_TEST_IDS.includes(Number(id));

// The swap contract on each chain, once deployed: chain key -> address. Empty until Carl deploys (his step).
// Mainnet swaps use only these addresses.
export const DEPLOYMENTS = Object.freeze({});

export const CHAINS = Object.freeze({ ...KOINOS, ...EVM, ...KOINOS_MAINNET, ...EVM_MAINNET });

export const isMainnet = (chain) => chain?.network === 'mainnet';

// AB-120: the switch and the listed contracts can be changed only by tests, with the key that
// tools/cross-chain-swap/testing/test-overrides.js registers (that folder is never shipped to the site). Any other
// options are ignored, so a page passing { swaps: true }, its own deployments or a look-alike key changes nothing.
const TEST_KEYS = new WeakSet();
// Only a Node process registers a key: a browser page always has window and document, a worker its WorkerGlobalScope.
const inNode = () => typeof globalThis.window === 'undefined' && typeof globalThis.document === 'undefined'
  && typeof globalThis.WorkerGlobalScope === 'undefined' && typeof globalThis.importScripts !== 'function'
  && typeof globalThis.process?.versions?.node === 'string';
export function registerTestKey(key) {
  if (!inNode()) throw new Error('A test key works only in Node tests, never on a page.');
  if (!key || typeof key !== 'object' || !Object.isFrozen(key)) throw new Error('A test key must be a frozen object.');
  TEST_KEYS.add(key);
  return key;
}

/** Is this the registered test key? (Other tools' test-only options use the same key: evm-escrow.js.) */
export const isTestKey = (key) => Boolean(key) && typeof key === 'object' && TEST_KEYS.has(key);

export function lockRulesOf(o = {}) {
  const t = Boolean(o) && typeof o.testOnly === 'object' && o.testOnly !== null && TEST_KEYS.has(o.testOnly);
  return { swaps: t && o.swaps !== undefined ? o.swaps : MAINNET.swaps, deployments: t && o.deployments ? o.deployments : DEPLOYMENTS };
}

/**
 * On a mainnet, the swap contract must be the one listed for that chain (DEPLOYMENTS), never another address, even one
 * running the same code: a copy put there by other creation code can hold planted locks (audit AFP-O01). An offer link
 * names its contracts, so every page check and every new lock goes through this. Test networks take any address
 * whose code checks out. The deployments option works only for tests (the test key, AB-120).
 */
export function assertListedContract(chain, address, opts = {}) {
  if (!chain || chain.network !== 'mainnet') return;
  const { deployments } = lockRulesOf(opts);
  const listed = deployments[chain.key];
  if (!listed) throw new Error(`No swap contract is listed for ${chain.label} yet. Nothing was sent.`);
  const same = chain.kind === 'evm' ? String(address ?? '').toLowerCase() === listed.toLowerCase() : String(address ?? '') === listed;
  if (!same) throw new Error(`On ${chain.label} only the swap contract ${listed} is used, never another address. Don't use this offer.`);
}

/**
 * Refuses a NEW lock on a mainnet while the switch is off, or into any contract but the listed one (contract: the
 * address the lock goes to). Claims, refunds and payOut are never refused here, so coins already locked can always
 * be finished or sent back. The swaps and deployments options work only for tests (the test key, AB-120).
 */
export function assertCanLock(chain, opts = {}) {
  const { swaps, deployments } = lockRulesOf(opts), { contract } = opts;
  if (!chain || (chain.network !== 'test' && chain.network !== 'mainnet')) throw new Error('Unknown network. Nothing was sent.');
  if (chain.network === 'mainnet' && !swaps) throw new Error('Mainnet swaps are switched off for now: no real money can be locked here yet. Nothing was sent.');
  if (chain.network === 'mainnet' && !deployments[chain.key]) throw new Error(`No swap contract is listed for ${chain.label} yet. Nothing was sent.`);
  if (contract !== undefined) assertListedContract(chain, contract, opts);
}

/** The chains one swap may use: all on test networks, or (switch on) all on mainnets that have a listed contract. */
export function chainsFor(network, opts = {}) {
  const { swaps, deployments } = lockRulesOf(opts);
  if (network === 'mainnet' && !swaps) return [];
  return Object.values(CHAINS).filter((c) => c.network === network && (network === 'test' || deployments[c.key]));
}

// AB-154: a chain by its key, own keys only: a link naming 'constructor' or '__proto__' is an unknown chain.
export const chainByKey = (key) => (typeof key === 'string' && Object.hasOwn(CHAINS, key) ? CHAINS[key] : undefined);

export function chainOf(key) {
  const c = chainByKey(key);
  if (!c) throw new Error('Unknown chain.');
  return c;
}
