// TEST ONLY: a contract that passes a call on to another contract. A person who signs a transaction calling it
// also "signs" for whatever it calls, so it shows whether a template lets a contract act for that person (the
// multisig review's finding). Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/relay';
export const TITLE = 'escrow test: relay';
export const PACKAGE = 'relay';
export const CLASS = 'Relay';
export const NAME = 'relay';
export const ABI_EXPORT = 'RELAY_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  relay_args: [[1, 'target', 'address'], [2, 'entry', 'uint32'], [3, 'args', 'bytes']],
};
export const METHODS = [
  ['relay', 'relay_args', 'empty_object', false, 'Call target with args; fail if that call fails'],
  ['try_relay', 'relay_args', 'empty_object', false, 'Call target with args and succeed even if that call fails (a caught failure)'],
];
export const EVENTS = {};
