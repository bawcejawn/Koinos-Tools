// The Koinos side of cross-chain swaps: a hash time lock (HTLC). Messages and methods in one place.
// `node scripts/contract-codegen.js tools/cross-chain-swap/contract` writes assembly/index.ts, assembly/proto.ts,
// htlc.proto, htlc-abi.json and ../src/abi.js from this file; tools/cross-chain-swap/test/contract.test.js checks
// they are up to date.

export const DIR = 'tools/cross-chain-swap/contract';
export const TITLE = 'Koinos Tools hash time lock for cross-chain swaps (koinos-tools-htlc/2)';
export const PACKAGE = 'htlc';
export const CLASS = 'Htlc';
export const NAME = 'htlc';
export const ABI_EXPORT = 'HTLC_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  // the busy lock holds the id of the transaction that took it (AB-113)
  busy_lock: [[1, 'transaction', 'bytes']],
  uint64: [[1, 'value', 'uint64']],
  // the standard token calls the contract makes
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  // hashlock: SHA-256 of the 32-byte secret; deadline: chain time in ms
  lock_args: [
    [1, 'sender', 'address'], [2, 'receiver', 'address'], [3, 'token', 'address'], [4, 'amount', 'uint64'],
    [5, 'hashlock', 'hex'], [6, 'deadline', 'uint64'],
  ],
  // state: 1 = locked, 2 = claimed (receiver paid; the secret is public), 3 = refunded (sender paid back)
  lock: [
    [1, 'id', 'uint64'], [2, 'sender', 'address'], [3, 'receiver', 'address'], [4, 'token', 'address'],
    [5, 'amount', 'uint64'], [6, 'hashlock', 'hex'], [7, 'deadline', 'uint64'], [8, 'state', 'uint32'],
    [9, 'created_at', 'uint64'], [10, 'closed_at', 'uint64'], [11, 'secret', 'hex'],
    // claimed locks: what the receiver's balance really went up by (AB-115); less than amount only for a token that
    // taxes or holds back transfers (pages only allow listed tokens on mainnet)
    [12, 'received', 'uint64'],
    // a refund the sender sent to another wallet of theirs (refund_to, AB-115); empty for a refund to the sender
    [13, 'refunded_to', 'address'],
    // a claim the receiver sent to another wallet of theirs (claim_to, AB-136); empty when the receiver was paid
    [14, 'claimed_to', 'address'],
  ],
  claim_args: [[1, 'id', 'uint64'], [2, 'secret', 'hex']],
  lock_id_args: [[1, 'id', 'uint64']],
  refund_to_args: [[1, 'id', 'uint64'], [2, 'to', 'address']],
  claim_to_args: [[1, 'id', 'uint64'], [2, 'secret', 'hex'], [3, 'to', 'address']],
  info: [[1, 'template', 'string'], [2, 'lock_count', 'uint64'], [3, 'max_days', 'uint32']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'Template name and number of locks so far'],
  ['get_lock', 'lock_id_args', 'lock', true, 'One lock by its number (with the secret once claimed)'],
  ['lock', 'lock_args', 'lock', false, 'Sender: lock tokens for the receiver until the deadline, opened by the secret whose SHA-256 is hashlock'],
  ['claim', 'claim_args', 'lock', false, 'Anyone, before the deadline: show the secret; the receiver gets the tokens and the secret becomes public'],
  ['refund', 'lock_id_args', 'lock', false, 'Anyone, from the deadline on: the sender gets the tokens back'],
  ['refund_to', 'refund_to_args', 'lock', false, 'The sender only, from the deadline on: the tokens go back to another wallet of theirs (AB-115)'],
  ['claim_to', 'claim_to_args', 'lock', false, 'The receiver only, before the deadline: show the secret and get the tokens in another wallet of theirs (AB-136)'],
];

export const EVENTS = {
  'htlc.locked_event': 'lock',
  'htlc.claimed_event': 'lock',
  'htlc.refunded_event': 'lock',
};
