// The tax splitter's messages and methods, in one place. `node scripts/contract-codegen.js tools/token-launch/splitter-contract`
// writes assembly/index.ts, assembly/proto.ts, tax-splitter.proto, tax-splitter-abi.json and ../src/splitter-abi.js
// from this file, and tools/token-launch/test/splitter-contract.test.js checks they are up to date.

export const DIR = 'tools/token-launch/splitter-contract';
export const TITLE = 'Koinos Tools tax splitter (koinos-tools-tax-splitter/1)';
export const PACKAGE = 'tax_splitter';
export const CLASS = 'TaxSplitter';
export const NAME = 'tax-splitter';
export const ABI_EXPORT = 'TAX_SPLITTER_ABI';
export const ABI_FILE = '../src/splitter-abi.js';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],

  // Calls the splitter makes (field numbers of the KCS token and the Koinos Tools token lock).
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],
  burn_args: [[1, 'from', 'address'], [2, 'value', 'uint64']],
  approve_args: [[1, 'owner', 'address'], [2, 'spender', 'address'], [3, 'value', 'uint64']],
  pool_id_args: [[1, 'id', 'uint64']],
  fund_pool_args: [[1, 'id', 'uint64'], [2, 'amount', 'uint64'], [3, 'duration_ms', 'uint64']],
  // The token lock's pool, only the fields the splitter reads (same numbers as tools/token-lock/contract/messages.js).
  lock_pool: [
    [1, 'id', 'uint64'], [2, 'admin', 'address'], [4, 'reward_token', 'address'], [7, 'rate_hi', 'uint64'], [8, 'rate_lo', 'uint64'],
    [9, 'period_end_ms', 'uint64'],
    [18, 'start_ms', 'uint64'], [19, 'schedule', 'uint32'],
  ],

  // One part of the tax. kind 1 = send to a wallet (to), 2 = rewards for a staking pool (to = the token lock,
  // pool_id; paid out over duration_ms, or, while a payout is running, over the longest time up to duration_ms that
  // does not slow it down), 3 = burn (to empty).
  // bps = its share in hundredths of a percent; all parts add up to 10,000.
  part: [[1, 'kind', 'uint32'], [2, 'to', 'address'], [3, 'pool_id', 'uint64'], [4, 'duration_ms', 'uint64'], [5, 'bps', 'uint32']],
  initialize_args: [[1, 'name', 'string'], [2, 'token', 'address'], [3, 'parts', 'list:part']],
  splitter_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'token', 'address'], [4, 'parts', 'list:part'],
    [5, 'runs', 'uint64'], [6, 'total_split', 'uint64'], [7, 'last_run_ms', 'uint64'], [8, 'min_gap_ms', 'uint64'],
    [9, 'setup_transaction', 'bytes'], [10, 'setup_height', 'uint64'],
  ],
  // amounts[i] = what part i got in this run
  run_event: [[1, 'run', 'uint64'], [2, 'amount', 'uint64'], [3, 'amounts', 'list:uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'splitter_info', true, 'The token, the parts and their shares, the runs so far and when the last one was'],
  ['run', 'empty_object', 'uint64', false, 'Anyone: split all the token held here into the parts (at most once an hour); returns the amount split'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the token and the parts once, right after upload (signed by the splitter address); locks the code forever'],
];

export const EVENTS = {
  'tax_splitter.run_event': 'run_event',
};
