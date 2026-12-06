// The local EVM test chain for the cross-chain swap tests (npx hardhat node). Test only: its accounts are
// Hardhat's public development accounts, unlocked in the node, so the tests never handle a key.
// HARDHAT_CHAIN_ID picks the chain id (31337, or 31338 for the second local chain).
module.exports = { networks: { hardhat: { chainId: Number(process.env.HARDHAT_CHAIN_ID || 31337), mining: { auto: true } } } };
