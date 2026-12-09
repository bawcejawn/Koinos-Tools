// TEST ONLY: a token whose transfer() also tries to move ANOTHER token out of whoever called it (the escrow), and
// ignores whether that worked. It shows the escrow's authorize() refuses a call made by a token on the escrow's
// behalf, so a fake token a maker picks can't take the escrow's other tokens (audit AB-108 / AB-112).
// Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/grab-token';
export const TITLE = 'escrow test: token that tries to grab another token';
export const PACKAGE = 'grab';
export const CLASS = 'GrabToken';
export const NAME = 'grab-token';
export const ABI_EXPORT = 'GRAB_TOKEN_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  grab_args: [[1, 'token', 'address'], [2, 'from', 'address'], [3, 'to', 'address'], [4, 'value', 'uint64']],
};
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name'],
  ['symbol', 'empty_object', 'str', true, 'Symbol'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; then try to send `value` of `token` from `from` to `to` (set_grab), ignoring the result'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
  ['set_grab', 'grab_args', 'empty_object', false, 'What every transfer also tries to move (test only)'],
];
export const EVENTS = {};
