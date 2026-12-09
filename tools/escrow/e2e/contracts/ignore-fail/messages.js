// TEST ONLY: settles the audit's open question (AB-001, AB-014, AB-028, AB-029): when a called contract writes to
// its storage and then ends in a failure that the caller ignores, does Koinos keep that write? `call_ignore` calls a
// target and carries on whatever happens; `poke` adds one to a counter and then fails (System.fail, a failure the
// caller can catch) or reverts (System.revert). `set_authorize` makes its authorize() fail (System.fail) or call
// another contract first, for a contract that acts as a voter or owner. Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/ignore-fail';
export const TITLE = 'audit test: ignored failure';
export const PACKAGE = 'ignf';
export const CLASS = 'IgnoreFail';
export const NAME = 'ignore-fail';
export const ABI_EXPORT = 'IGNORE_FAIL_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  uint32: [[1, 'value', 'uint32']],
  poke_args: [[1, 'how', 'uint32']],
  call_args: [[1, 'target', 'address'], [2, 'entry', 'uint32'], [3, 'args', 'bytes']],
  authorize_args: [[1, 'how', 'uint32'], [2, 'target', 'address'], [3, 'entry', 'uint32'], [4, 'args', 'bytes']],
};
export const METHODS = [
  ['poke', 'poke_args', 'empty_object', false, 'Add one to the counter, then end: 0 = success, 1 = System.fail, 2 = System.revert'],
  ['call_ignore', 'call_args', 'uint32', false, 'Call target and carry on whatever happens; returns the call\'s result code as a positive number'],
  ['get_count', 'empty_object', 'uint32', true, 'The counter'],
  ['set_authorize', 'authorize_args', 'empty_object', false, 'What authorize() does: 0 = say no, 1 = System.fail, 2 = call target (ignoring the result), then say yes'],
];
export const EVENTS = {};
