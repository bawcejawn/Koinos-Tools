// The chains a cross-chain swap can use. TEST NETWORKS ONLY for now (Carl's plan: test networks first): every
// chain here is a public test network or a chain on this computer, so no real money can be locked by mistake.
// Each EVM chain needs the swap contract (evm/HtlcSwap.sol) deployed on it once: DEPLOYMENTS holds the address
// after someone (Carl) deploys it; until then the page asks for the address and checks its code.

export const KOINOS = Object.freeze({
  'koinos-local': Object.freeze({ kind: 'koinos', key: 'koinos-local', label: 'Koinos local test chain', rpc: 'http://127.0.0.1:8280', network: 'test', symbol: 'tKOIN' }),
  'koinos-custom': Object.freeze({ kind: 'koinos', key: 'koinos-custom', label: 'Koinos test node (custom)', rpc: '', network: 'test', symbol: 'KOIN' }),
});

// Native coin: token address 0x0000000000000000000000000000000000000000. USDC: Circle's test USDC
// (developers.circle.com/stablecoins/usdc-contract-addresses, checked 2026-12-05).
export const EVM = Object.freeze({
  'evm-11155111': Object.freeze({ kind: 'evm', key: 'evm-11155111', chainId: 11155111, label: 'Ethereum Sepolia (test)', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', symbol: 'SepoliaETH', explorer: 'https://sepolia.etherscan.io', tokens: { USDC: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' } }),
  'evm-97': Object.freeze({ kind: 'evm', key: 'evm-97', chainId: 97, label: 'BNB Chain testnet', rpc: 'https://bsc-testnet-rpc.publicnode.com', symbol: 'tBNB', explorer: 'https://testnet.bscscan.com', tokens: {} }),
  'evm-84532': Object.freeze({ kind: 'evm', key: 'evm-84532', chainId: 84532, label: 'Base Sepolia (test)', rpc: 'https://sepolia.base.org', symbol: 'ETH', explorer: 'https://sepolia.basescan.org', tokens: { USDC: '0x036CbD53842c5426634e7929541eC2318f3dCF7e' } }),
  'evm-421614': Object.freeze({ kind: 'evm', key: 'evm-421614', chainId: 421614, label: 'Arbitrum Sepolia (test)', rpc: 'https://sepolia-rollup.arbitrum.io/rpc', symbol: 'ETH', explorer: 'https://sepolia.arbiscan.io', tokens: { USDC: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d' } }),
  'evm-11155420': Object.freeze({ kind: 'evm', key: 'evm-11155420', chainId: 11155420, label: 'OP Sepolia (test)', rpc: 'https://sepolia.optimism.io', symbol: 'ETH', explorer: 'https://sepolia-optimism.etherscan.io', tokens: { USDC: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7' } }),
  'evm-80002': Object.freeze({ kind: 'evm', key: 'evm-80002', chainId: 80002, label: 'Polygon Amoy (test)', rpc: 'https://rpc-amoy.polygon.technology', symbol: 'POL', explorer: 'https://amoy.polygonscan.com', tokens: { USDC: '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582' } }),
  'evm-43113': Object.freeze({ kind: 'evm', key: 'evm-43113', chainId: 43113, label: 'Avalanche Fuji (test)', rpc: 'https://api.avax-test.network/ext/bc/C/rpc', symbol: 'AVAX', explorer: 'https://testnet.snowtrace.io', tokens: { USDC: '0x5425890298aed601595a70AB815c96711a31Bc65' } }),
  'evm-31337': Object.freeze({ kind: 'evm', key: 'evm-31337', chainId: 31337, label: 'EVM local test chain (this computer)', rpc: 'http://127.0.0.1:8545', symbol: 'ETH', explorer: '', tokens: {} }),
});

// Mainnets are refused on purpose for now (chain ids, so a wallet on one of them is caught).
export const EVM_MAINNET_IDS = Object.freeze([1, 56, 137, 8453, 42161, 10, 43114, 250, 100, 324, 59144, 534352]);

// The swap contract on each chain, once deployed (null: not yet; the page then asks for the address).
export const DEPLOYMENTS = Object.freeze({});

export const CHAINS = Object.freeze({ ...KOINOS, ...EVM });

export function chainOf(key) {
  const c = CHAINS[key];
  if (!c) throw new Error('Unknown chain.');
  return c;
}
