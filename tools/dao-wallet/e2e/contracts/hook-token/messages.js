// TEST ONLY: a token whose every transfer also calls a stored contract, entry point and arguments (set with
// set_hook), and ignores whether that worked. The DAO wallet's test uses it to call pay() again in the middle of a
// payment: the busy lock must refuse it, so a payment can never be sent twice. It also answers allowance() but has no
// get_allowances, so nobody can prove the DAO wallet gave no permission on it: only payments in it may be blocked.
// Never deploy anywhere but a local test chain.
export const DIR = 'tools/dao-wallet/e2e/contracts/hook-token';
export const TITLE = 'DAO wallet test: token that calls back on every transfer';
export const PACKAGE = 'hook';
export const CLASS = 'HookToken';
export const NAME = 'hook-token';
export const ABI_EXPORT = 'HOOK_TOKEN_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  hook_args: [[1, 'target', 'address'], [2, 'entry', 'uint32'], [3, 'args', 'bytes']],
  allowance_args: [[1, 'owner', 'address'], [2, 'spender', 'address']],
};
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name'],
  ['symbol', 'empty_object', 'str', true, 'Symbol'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; then try to send `value` of `token` from `from` to `to` (set_grab), ignoring the result'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
  ['set_hook', 'hook_args', 'empty_object', false, 'What every transfer also tries to move (test only)'],
  ['allowance', 'allowance_args', 'uint64', true, 'Answers allowance() but can not list allowances (test only)'],
];
export const EVENTS = {};
