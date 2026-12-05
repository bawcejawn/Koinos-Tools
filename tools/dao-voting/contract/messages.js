// The DAO voting contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/dao-voting/contract`
// writes assembly/index.ts, assembly/proto.ts, dao-voting.proto, dao-voting-abi.json and ../src/abi.js from this
// file, and tools/dao-voting/test/contract.test.js checks they are up to date.

export const DIR = 'tools/dao-voting/contract';
export const TITLE = 'Koinos Tools DAO voting (koinos-tools-dao-voting/1)';
export const PACKAGE = 'dao';
export const CLASS = 'DaoVoting';
export const NAME = 'dao-voting';
export const ABI_EXPORT = 'DAO_VOTING_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  // set once, in the deploy transaction; nobody can change them afterwards
  initialize_args: [
    [1, 'name', 'string'], [2, 'token', 'address'], [3, 'proposal_threshold', 'uint64'], [4, 'quorum', 'uint64'],
    [5, 'min_days', 'uint32'], [6, 'max_days', 'uint32'], [7, 'pass_bps', 'uint32'],
  ],
  settings: [
    [1, 'name', 'string'], [2, 'token', 'address'], [3, 'proposal_threshold', 'uint64'], [4, 'quorum', 'uint64'],
    [5, 'min_days', 'uint32'], [6, 'max_days', 'uint32'], [7, 'pass_bps', 'uint32'], [8, 'template', 'string'],
    [9, 'proposal_count', 'uint64'],
  ],
  propose_args: [[1, 'proposer', 'address'], [2, 'title', 'string'], [3, 'link', 'string'], [4, 'start_delay_hours', 'uint32'], [5, 'days', 'uint32']],
  // result: 0 = not started, 1 = voting, 2 = passed, 3 = rejected, 4 = turnout too low
  proposal: [
    [1, 'id', 'uint64'], [2, 'proposer', 'address'], [3, 'title', 'string'], [4, 'link', 'string'],
    [5, 'start', 'uint64'], [6, 'end', 'uint64'], [7, 'yes', 'uint64'], [8, 'no', 'uint64'], [9, 'abstain', 'uint64'],
    [10, 'voters', 'uint32'], [11, 'result', 'uint32'], [12, 'created_at', 'uint64'],
  ],
  // choice: 1 = yes, 2 = no, 3 = abstain
  vote_args: [[1, 'proposal', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'add', 'uint64']],
  voter_args: [[1, 'proposal', 'uint64'], [2, 'voter', 'address']],
  // locked: tokens the contract holds for this wallet on this proposal; weight: how much its vote counts
  ballot: [[1, 'choice', 'uint32'], [2, 'locked', 'uint64'], [3, 'weight', 'uint64']],
  id_args: [[1, 'id', 'uint64']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  proposals: [[1, 'proposals', 'list:proposal']],
  vote_event: [[1, 'proposal', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'locked', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_settings', 'empty_object', 'settings', true, 'The DAO\'s fixed rules and number of proposals'],
  ['get_proposal', 'id_args', 'proposal', true, 'One proposal, its votes and its result now'],
  ['get_proposals', 'list_args', 'proposals', true, 'Proposals by number (up to 50); start 0 = from the first or the newest'],
  ['get_ballot', 'voter_args', 'ballot', true, 'One wallet\'s vote on a proposal and the tokens it locked'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the rules once, in the deploy transaction (signed by the DAO address)'],
  ['propose', 'propose_args', 'proposal', false, 'Holders of at least the threshold: start a yes/no vote'],
  ['vote', 'vote_args', 'ballot', false, 'Lock tokens on a proposal and vote yes, no or abstain (change it any time while voting is open)'],
  ['withdraw', 'voter_args', 'ballot', false, 'Take your locked tokens back (before the end this also takes your vote back)'],
];

export const EVENTS = {
  'dao.proposal_event': 'proposal',
  'dao.vote_event': 'vote_event',
};
