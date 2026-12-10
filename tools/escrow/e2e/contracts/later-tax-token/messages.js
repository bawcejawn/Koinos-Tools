// TEST ONLY: a token that moves the full amount until set_tax turns its 1% burn on, so a lock can be made with it and
// its payout then arrives short. It proves the swap lock records what the receiver really got (audit AB-115).
// Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/later-tax-token';
export const TITLE = 'audit test: a token that starts burning 1% later';
export const PACKAGE = 'ltt';
export const CLASS = 'LaterTaxToken';
export const NAME = 'later-tax-token';
export const ABI_EXPORT = 'LATER_TAX_TOKEN_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  boole: [[1, 'value', 'bool']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
};
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name'],
  ['symbol', 'empty_object', 'str', true, 'Symbol'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; 1% is burned on the way once the tax is on'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
  ['set_tax', 'boole', 'empty_object', false, 'Anyone can turn the 1% burn on or off (test only)'],
];
export const EVENTS = {};
