// The local EVM test chain for the cross-chain swap tests (npx hardhat node). Test only: its accounts are
// Hardhat's public development accounts, unlocked in the node, so the tests never handle a key.
module.exports = { networks: { hardhat: { chainId: 31337, mining: { auto: true } } } };
