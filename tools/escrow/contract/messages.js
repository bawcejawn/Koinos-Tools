// The escrow contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/escrow/contract`
// writes assembly/index.ts, assembly/proto.ts, escrow.proto, escrow-abi.json and ../src/abi.js from this file,
// and tools/escrow/test/contract.test.js checks they are up to date.

export const DIR = 'tools/escrow/contract';
export const TITLE = 'Koinos Tools escrow (koinos-tools-escrow/2)';
export const PACKAGE = 'escrow';
export const CLASS = 'Escrow';
export const NAME = 'escrow';
export const ABI_EXPORT = 'ESCROW_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  // the busy lock holds the id of the transaction that took it (AB-113)
  busy_lock: [[1, 'transaction', 'bytes']],
  uint64: [[1, 'value', 'uint64']],
  str: [[1, 'value', 'string']],
  // the standard token calls the contract makes
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  create_args: [
    [1, 'maker', 'address'], [2, 'taker', 'address'],
    [3, 'give_token', 'address'], [4, 'give_amount', 'uint64'],
    [5, 'get_token', 'address'], [6, 'get_amount', 'uint64'],
    [7, 'deadline', 'uint64'], [8, 'note', 'string'],
  ],
  // state: 1 = open, 2 = done (swapped), 3 = cancelled (the maker's tokens went back)
  deal: [
    [1, 'id', 'uint64'], [2, 'maker', 'address'], [3, 'taker', 'address'],
    [4, 'give_token', 'address'], [5, 'give_amount', 'uint64'],
    [6, 'get_token', 'address'], [7, 'get_amount', 'uint64'],
    [8, 'deadline', 'uint64'], [9, 'note', 'string'], [10, 'state', 'uint32'],
    [11, 'created_at', 'uint64'], [12, 'closed_at', 'uint64'], [13, 'taken_by', 'address'],
    // where a cancelled deal's tokens went (the maker, or the wallet cancel_to named): in the deal and its event (AB-154)
    [14, 'cancelled_to', 'address'],
  ],
  // the terms the taker reviewed (AB-114): the contract refuses the take unless they match the deal on chain, so a
  // lying node can't make a taker pay more or get less than what they saw
  take_args: [
    [1, 'id', 'uint64'], [2, 'taker', 'address'],
    [3, 'give_token', 'address'], [4, 'give_amount', 'uint64'],
    [5, 'get_token', 'address'], [6, 'get_amount', 'uint64'],
    // the maker the taker reviewed (AB-154): a deal number can't point the taker at another maker's deal
    [7, 'maker', 'address'],
  ],
  deal_id_args: [[1, 'id', 'uint64']],
  cancel_to_args: [[1, 'id', 'uint64'], [2, 'to', 'address']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  account_list_args: [[1, 'account', 'address'], [2, 'start', 'uint64'], [3, 'limit', 'uint32'], [4, 'descending', 'bool']],
  deals: [[1, 'deals', 'list:deal']],
  info: [[1, 'template', 'string'], [2, 'deal_count', 'uint64'], [3, 'max_days', 'uint32']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'Template name and number of deals so far'],
  ['get_deal', 'deal_id_args', 'deal', true, 'One deal by its number'],
  ['get_deals', 'list_args', 'deals', true, 'Deals by number (up to 50); start 0 = from the first or the newest'],
  ['get_account_deals', 'account_list_args', 'deals', true, 'Deals an account made or took (up to 50)'],
  ['create', 'create_args', 'deal', false, 'Maker: put tokens in and say what you want for them, who may take it and until when'],
  ['take', 'take_args', 'deal', false, 'Taker: pay what the maker asked; both sides get their tokens at once'],
  ['cancel', 'deal_id_args', 'deal', false, 'Give the maker back their tokens: the maker any time, anyone after the deadline'],
  ['cancel_to', 'cancel_to_args', 'deal', false, 'Maker only: cancel and send the tokens to another wallet of yours (when your own address can not receive them)'],
];

export const EVENTS = {
  'escrow.created_event': 'deal',
  'escrow.taken_event': 'deal',
  'escrow.cancelled_event': 'deal',
};
