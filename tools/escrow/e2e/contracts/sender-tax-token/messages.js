// TEST ONLY: a token that takes 1% EXTRA from the sender on every transfer (burned): the receiver gets the full
// amount. It proves the airdrop claims contract measures what leaves it (audit AB-013). Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/sender-tax-token';
export const TITLE = 'audit test: a token that takes 1% extra from the sender';
export const PACKAGE = 'stt';
export const CLASS = 'SenderTaxToken';
export const NAME = 'sender-tax-token';
export const ABI_EXPORT = 'SENDER_TAX_TOKEN_ABI';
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
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; the sender pays 1% on top (burned)'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
];
export const EVENTS = {};
