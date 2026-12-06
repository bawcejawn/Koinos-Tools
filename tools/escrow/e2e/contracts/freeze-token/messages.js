// TEST ONLY: a plain token whose transfers can be switched off (freeze), to prove a gift claim that reverts inside
// the token still uses up the gift's one paid claim try. Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/freeze-token';
export const TITLE = 'escrow test: token that can freeze transfers';
export const PACKAGE = 'fz';
export const CLASS = 'FreezeToken';
export const NAME = 'freeze-token';
export const ABI_EXPORT = 'FREEZE_TOKEN_ABI';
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
  ['transfer', 'transfer_args', 'empty_object', false, 'Send (refused while frozen)'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
  ['set_frozen', 'boole', 'empty_object', false, 'Anyone can freeze or unfreeze every transfer (test only)'],
];
export const EVENTS = {};
