// TEST ONLY: a smart wallet whose authorize() calls back into another contract once (the attack in the
// escrow's independent review, finding 1). Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/reenter-wallet';
export const TITLE = 'escrow test: reentering smart wallet';
export const PACKAGE = 'rw';
export const CLASS = 'ReenterWallet';
export const NAME = 'reenter-wallet';
export const ABI_EXPORT = 'REENTER_WALLET_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  uint32: [[1, 'value', 'uint32']],
  arm_args: [[1, 'target', 'address'], [2, 'entry', 'uint32'], [3, 'args', 'bytes']],
};
export const METHODS = [
  ['arm', 'arm_args', 'empty_object', false, 'Call target once, from inside the next authority check'],
  ['get_last_code', 'empty_object', 'uint32', true, 'Result code of that call (0 = it worked)'],
];
export const EVENTS = {};
