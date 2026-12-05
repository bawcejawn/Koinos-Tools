// TEST ONLY: a token that keeps 1% of every transfer (burned), to prove the escrow refuses such tokens.
// Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/fee-token';
export const TITLE = 'escrow test: fee-on-transfer token';
export const PACKAGE = 'ft';
export const CLASS = 'FeeToken';
export const NAME = 'fee-token';
export const ABI_EXPORT = 'FEE_TOKEN_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
};
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name'],
  ['symbol', 'empty_object', 'str', true, 'Symbol'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; 1% is burned on the way'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
];
export const EVENTS = {};
