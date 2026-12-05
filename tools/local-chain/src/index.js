// Programmatic use, mainly for tests of the other tools in this repo:
//   import { startLocalChain } from '../../local-chain/src/index.js';
//   const chain = await startLocalChain({ runDir });
//   const alice = await chain.newAccount();   // funded random account, key kept in memory
//   ... use chain.provider, chain.koin, chain.token ...
//   await chain.stop();
export { LocalChain, startLocalChain, toSatoshi, assertAddress, DEFAULTS, DEFAULT_GRANT, TOKEN_DECIMALS, MAINNET_CHAIN_ID } from './local-chain.js';
export { checkDocker, isPortFree } from './docker.js';
export { buildGenesis } from './genesis.js';
