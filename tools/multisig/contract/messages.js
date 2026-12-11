// The 2-of-3 multisig wallet's messages and methods, in one place. `node scripts/contract-codegen.js tools/multisig/contract`
// writes assembly/index.ts, assembly/proto.ts, multisig.proto, multisig-abi.json and ../src/abi.js from
// this file, and tools/multisig/test/contract.test.js checks they are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'multisig';
export const CLASS = 'Multisig';
export const DIR = 'tools/multisig/contract';
export const NAME = 'multisig';
export const ABI_EXPORT = 'MULTISIG_ABI';
export const TITLE = 'Koinos Tools 2-of-3 multisig wallet';
// The SDK reads arguments and stored records into a 1 KB buffer by default: a proposal with up to 4096 bytes of
// call arguments needs more, or it could be stored but never read back.
export const BUFFER_SIZE = 16384;

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  initialize_args: [[1, 'name', 'string'], [2, 'owners', 'list:address']],
  wallet_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'owners', 'list:address'], [4, 'threshold', 'uint32'],
    [5, 'proposal_count', 'uint64'], [6, 'min_life_ms', 'uint64'], [7, 'max_life_ms', 'uint64'],
    [8, 'max_calls', 'uint32'], [9, 'setup_transaction', 'bytes'], [10, 'setup_height', 'uint64'],
    [11, 'owners_version', 'uint64'],
  ],
  // One contract call the wallet makes when a proposal passes (for example a token's transfer).
  call: [[1, 'contract_id', 'address'], [2, 'entry_point', 'uint32'], [3, 'args', 'bytes']],
  propose_args: [[1, 'proposer', 'address'], [2, 'title', 'string'], [3, 'calls', 'list:call'], [4, 'life_ms', 'uint64']],
  // The calls of a proposal, as the approve hash covers them: sha256 of this message, encoded (audit AB-121).
  call_list: [[1, 'calls', 'list:call']],
  // status: 0 = waiting (for approvals, or with 2 approvals ready to run), 1 = done (the calls ran), 2 = cancelled.
  // owners_version: the wallet's owners_version when it was proposed; after an owner swap it can not run.
  // last_try_ms: when the wallet last agreed to pay for a run of it (one try per 2 minutes, so nobody can burn the
  // wallet's Mana by sending runs that fail).
  proposal: [
    [1, 'id', 'uint64'], [2, 'proposer', 'address'], [3, 'title', 'string'], [4, 'calls', 'list:call'],
    [5, 'approvals', 'list:address'], [6, 'status', 'uint32'], [7, 'created_ms', 'uint64'], [8, 'expires_ms', 'uint64'],
    [9, 'done_ms', 'uint64'], [10, 'done_by', 'address'], [11, 'owners_version', 'uint64'], [12, 'last_try_ms', 'uint64'],
  ],
  owner_args: [[1, 'id', 'uint64'], [2, 'owner', 'address']],
  // calls_hash: sha256 of the proposal's calls (call_list) that this owner reviewed (audit AB-121).
  approve_args: [[1, 'id', 'uint64'], [2, 'owner', 'address'], [3, 'calls_hash', 'bytes']],
  id_args: [[1, 'id', 'uint64']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32']],
  proposal_list: [[1, 'proposals', 'list:proposal']],
  replace_owner_args: [[1, 'old_owner', 'address'], [2, 'new_owner', 'address']],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],

  // Events.
  proposal_event: [[1, 'kind', 'string'], [2, 'id', 'uint64'], [3, 'owner', 'address']],
  owner_event: [[1, 'old_owner', 'address'], [2, 'new_owner', 'address']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'wallet_info', true, 'Template, name, the 3 owners and the limits of this wallet'],
  ['get_proposal', 'id_args', 'proposal', true, 'One proposal'],
  ['get_proposals', 'list_args', 'proposal_list', true, 'Proposals, newest first, from id start (0 = newest)'],
  ['propose', 'propose_args', 'uint64', false, 'An owner proposes calls for the wallet to make; counts as their approval; returns the id'],
  ['approve', 'approve_args', 'empty_object', false, 'An owner approves the exact calls of a proposal (their hash); with 2 approvals it is ready to run'],
  ['execute', 'id_args', 'empty_object', false, 'Run a proposal with 2 approvals: in a transaction the wallet pays for, signed by a throwaway key, never an owner'],
  ['revoke', 'owner_args', 'empty_object', false, 'An owner takes back their approval of a waiting proposal'],
  ['cancel', 'owner_args', 'empty_object', false, 'The owner who proposed it cancels a waiting proposal'],
  ['replace_owner', 'replace_owner_args', 'empty_object', false, 'Swap one owner for another: only the wallet itself, through an approved proposal'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up a new wallet once: its name and its 3 owners (signed by the new address)'],
];

// Events the wallet emits: [event name]: message.
export const EVENTS = {
  'multisig.proposal_event': 'proposal_event',
  'multisig.owner_event': 'owner_event',
};
