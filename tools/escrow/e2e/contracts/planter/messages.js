// TEST ONLY (from audit AB-101): code uploaded to an account BEFORE the published escrow, which writes one hidden OPEN
// deal into the escrow's storage (space 0) under a number above the deal count. Storage survives the next upload, so
// the escrow code finds that record later. Version 2 of the escrow only uses numbers it handed out (1..count), so
// the hidden deal can never be cancelled, returned or taken. Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/planter';
export const TITLE = 'escrow test: plants a hidden deal';
export const PACKAGE = 'planter';
export const CLASS = 'Planter';
export const NAME = 'planter';
export const ABI_EXPORT = 'PLANTER_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  // the escrow's deal record (same fields and numbers as tools/escrow/contract/messages.js)
  deal: [
    [1, 'id', 'uint64'], [2, 'maker', 'address'], [3, 'taker', 'address'],
    [4, 'give_token', 'address'], [5, 'give_amount', 'uint64'],
    [6, 'get_token', 'address'], [7, 'get_amount', 'uint64'],
    [8, 'deadline', 'uint64'], [9, 'note', 'string'], [10, 'state', 'uint32'],
    [11, 'created_at', 'uint64'], [12, 'closed_at', 'uint64'], [13, 'taken_by', 'address'],
  ],
  plant_args: [[1, 'id', 'uint64'], [2, 'maker', 'address'], [3, 'give_token', 'address'], [4, 'give_amount', 'uint64'], [5, 'get_token', 'address']],
};
export const METHODS = [
  ['plant', 'plant_args', 'empty_object', false, 'Write one open deal with number `id` into storage space 0'],
];
export const EVENTS = {};
