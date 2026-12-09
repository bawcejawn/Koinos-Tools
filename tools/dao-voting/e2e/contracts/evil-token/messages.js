// TEST ONLY: a token whose transfer, once armed, also makes two calls of its choice (for example: move another
// token out of the shared DAO contract, or call back into the DAO contract) and records whether each worked. It
// proves a DAO on a malicious token can't touch the tokens of other DAOs. Never deploy anywhere but a local test chain.
export const DIR = 'tools/dao-voting/e2e/contracts/evil-token';
export const TITLE = 'DAO voting test: evil token';
export const PACKAGE = 'et';
export const CLASS = 'EvilToken';
export const NAME = 'evil-token';
export const ABI_EXPORT = 'EVIL_TOKEN_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  // target 0 = off; result codes: 0 = not tried, 1 = the call worked, 2 = the call was refused
  arm_args: [[1, 'target1', 'bytes'], [2, 'entry1', 'uint32'], [3, 'args1', 'bytes'], [4, 'target2', 'bytes'], [5, 'entry2', 'uint32'], [6, 'args2', 'bytes']],
  results: [[1, 'first', 'uint32'], [2, 'second', 'uint32']],
};
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name'],
  ['symbol', 'empty_object', 'str', true, 'Symbol'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send; when armed, also makes the two armed calls'],
  ['mint', 'mint_args', 'empty_object', false, 'Anyone can mint (test only)'],
  ['arm', 'arm_args', 'empty_object', false, 'Set the two calls the next transfers make'],
  ['get_results', 'empty_object', 'results', true, 'What the armed calls did last time'],
];
export const EVENTS = {};
