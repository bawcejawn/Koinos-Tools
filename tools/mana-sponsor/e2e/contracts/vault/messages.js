// TEST ONLY: a stand-in for a staking vault (like Knode Games' vault): deposit_to pulls `amount` of a token from
// `from` into the vault (KCS-4 transfer called by the vault, so it needs the player's approve). Used by the Mana
// Station's paired-approval tests. Never deploy anywhere but a local test chain.
export const DIR = 'tools/mana-sponsor/e2e/contracts/vault';
export const TITLE = 'mana sponsor test: vault';
export const PACKAGE = 'vault';
export const CLASS = 'Vault';
export const NAME = 'vault';
export const ABI_EXPORT = 'VAULT_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  // amount is field 3: the station's paired-approval rule names it.
  deposit_args: [[1, 'token', 'address'], [2, 'from', 'address'], [3, 'amount', 'uint64'], [4, 'note', 'string']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],
};
export const METHODS = [
  ['deposit_to', 'deposit_args', 'empty_object', false, 'Pull amount of token from `from` into the vault'],
  ['deposit_other', 'deposit_args', 'empty_object', false, 'The same, under another method number (not listed with the station)'],
];
export const EVENTS = {};
