// The book sponsor's messages and methods, in one place. `node scripts/contract-codegen.js tools/book-sponsor/contract`
// writes assembly/index.ts, assembly/proto.ts, book-sponsor.proto, book-sponsor-abi.json and ../src/abi.js from
// this file, and tools/book-sponsor/test/contract.test.js checks they are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'sponsor';
export const CLASS = 'BookSponsor';
export const DIR = 'tools/book-sponsor/contract';
export const NAME = 'book-sponsor';
export const ABI_EXPORT = 'BOOK_SPONSOR_ABI';
export const TITLE = 'Koinos Tools book sponsor (pays the Mana for book reward claims only)';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  // Rules, fixed forever at set up.
  //  koin: the KOIN contract (only used to send KOIN back to the owner).
  //  owner: the only wallet that can take KOIN back out (withdraw). It can not change the rules.
  //  tokens: the reward tokens whose claims it pays for (1 to 10).
  //  min_rc / max_rc: the Mana a sponsored transaction may set as its limit (base units of KOIN). min_rc stops
  //  a transaction that would run out of Mana and fail (the sponsor would still pay for it); max_rc caps the cost.
  initialize_args: [[1, 'koin', 'address'], [2, 'owner', 'address'], [3, 'tokens', 'list:address'], [4, 'min_rc', 'uint64'], [5, 'max_rc', 'uint64']],
  sponsor_info: [
    [1, 'template', 'string'], [2, 'koin', 'address'], [3, 'owner', 'address'], [4, 'tokens', 'list:address'],
    [5, 'min_rc', 'uint64'], [6, 'max_rc', 'uint64'], [7, 'setup_transaction', 'bytes'], [8, 'setup_height', 'uint64'],
  ],
  check_args: [[1, 'token', 'address'], [2, 'account', 'address'], [3, 'drop', 'string']],
  withdraw_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  // The reward token's own messages this contract reads (same field numbers as tools/book-rewards).
  claim_args: [[1, 'account', 'address'], [2, 'drop', 'string']],
  boole: [[1, 'value', 'bool']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  drop: [[1, 'id', 'string'], [2, 'amount', 'uint64'], [3, 'needs_balance', 'uint64'], [4, 'max_claims', 'uint64'], [5, 'claims', 'uint64']],
  reward_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'symbol', 'string'], [4, 'decimals', 'uint32'],
    [5, 'drops', 'list:drop'], [6, 'setup_transaction', 'bytes'], [7, 'setup_height', 'uint64'],
  ],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  withdraw_event: [[1, 'to', 'address'], [2, 'value', 'uint64']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_sponsor_info', 'empty_object', 'sponsor_info', true, 'The rules: which tokens\' claims it pays for, the Mana limits, the owner, and the set-up proof'],
  ['would_sponsor', 'check_args', 'boole', true, 'Whether a claim by this wallet would be paid for right now'],
  ['withdraw', 'withdraw_args', 'empty_object', false, 'Owner only: send KOIN from the sponsor back to a wallet'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up the sponsor once, right after upload (signed by the sponsor address)'],
];

// Events the contract emits: [event name]: message.
export const EVENTS = {
  'book_sponsor.withdraw_event': 'withdraw_event',
};
