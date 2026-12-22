// The DAO voting contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/dao-voting/contract`
// writes assembly/index.ts, assembly/proto.ts, dao-voting.proto, dao-voting-abi.json and ../src/abi.js from this
// file, and tools/dao-voting/test/contract.test.js checks they are up to date.

export const DIR = 'tools/dao-voting/contract';
export const TITLE = 'Koinos Tools shared DAO voting (koinos-tools-dao-voting/3)';
export const PACKAGE = 'dao';
export const CLASS = 'DaoVoting';
export const NAME = 'dao-voting';
export const ABI_EXPORT = 'DAO_VOTING_ABI';

// One shared contract holds every DAO (Carl, 2026-12-08): it is uploaded once, then anyone makes a DAO in it with
// one cheap call. Each DAO has its own number, token and fixed rules.
// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  info: [[1, 'template', 'string'], [2, 'dao_count', 'uint64'], [3, 'setup_transaction', 'bytes'], [4, 'setup_height', 'uint64']],
  // the set-up proof (AB-125): the transaction that uploaded the code and called initialize, and its block height
  setup_info: [[1, 'setup_transaction', 'bytes'], [2, 'setup_height', 'uint64']],
  // a DAO's rules, fixed when it is made; nobody can change them afterwards
  create_args: [
    [1, 'creator', 'address'], [2, 'name', 'string'], [3, 'token', 'address'], [4, 'proposal_threshold', 'uint64'],
    [5, 'quorum', 'uint64'], [6, 'min_days', 'uint32'], [7, 'max_days', 'uint32'], [8, 'pass_bps', 'uint32'],
  ],
  dao_record: [
    [1, 'id', 'uint64'], [2, 'name', 'string'], [3, 'token', 'address'], [4, 'proposal_threshold', 'uint64'],
    [5, 'quorum', 'uint64'], [6, 'min_days', 'uint32'], [7, 'max_days', 'uint32'], [8, 'pass_bps', 'uint32'],
    [9, 'proposal_count', 'uint64'], [10, 'creator', 'address'], [11, 'created_at', 'uint64'],
  ],
  dao_args: [[1, 'dao', 'uint64']],
  dao_list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  daos: [[1, 'daos', 'list:dao_record']],
  propose_args: [
    [1, 'dao', 'uint64'], [2, 'proposer', 'address'], [3, 'title', 'string'], [4, 'link', 'string'],
    [5, 'start_delay_hours', 'uint32'], [6, 'days', 'uint32'],
  ],
  // result: 0 = not started, 1 = voting, 2 = passed, 3 = rejected, 4 = turnout too low
  proposal: [
    [1, 'id', 'uint64'], [2, 'proposer', 'address'], [3, 'title', 'string'], [4, 'link', 'string'],
    [5, 'start', 'uint64'], [6, 'end', 'uint64'], [7, 'yes', 'uint64'], [8, 'no', 'uint64'], [9, 'abstain', 'uint64'],
    [10, 'voters', 'uint32'], [11, 'result', 'uint32'], [12, 'created_at', 'uint64'], [13, 'dao', 'uint64'], [14, 'first_end', 'uint64'],
  ],
  // choice: 1 = yes, 2 = no, 3 = abstain
  vote_args: [[1, 'dao', 'uint64'], [2, 'proposal', 'uint64'], [3, 'voter', 'address'], [4, 'choice', 'uint32'], [5, 'add', 'uint64']],
  voter_args: [[1, 'dao', 'uint64'], [2, 'proposal', 'uint64'], [3, 'voter', 'address']],
  // locked: tokens the contract holds for this wallet on this proposal; weight: how much its vote counts
  ballot: [[1, 'choice', 'uint32'], [2, 'locked', 'uint64'], [3, 'weight', 'uint64']],
  proposal_args: [[1, 'dao', 'uint64'], [2, 'id', 'uint64']],
  list_args: [[1, 'dao', 'uint64'], [2, 'start', 'uint64'], [3, 'limit', 'uint32'], [4, 'descending', 'bool']],
  proposals: [[1, 'proposals', 'list:proposal']],
  vote_event: [[1, 'proposal', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'locked', 'uint64'], [5, 'dao', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'The template name and how many DAOs this contract holds'],
  ['get_dao', 'dao_args', 'dao_record', true, 'One DAO: its fixed rules and number of proposals'],
  ['get_daos', 'dao_list_args', 'daos', true, 'DAOs by number (up to 50); start 0 = from the first or the newest'],
  ['get_proposal', 'proposal_args', 'proposal', true, 'One proposal, its votes and its result now'],
  ['get_proposals', 'list_args', 'proposals', true, 'A DAO\'s proposals by number (up to 50); start 0 = from the first or the newest'],
  ['get_ballot', 'voter_args', 'ballot', true, 'One wallet\'s vote on a proposal and the tokens it locked'],
  ['initialize', 'empty_object', 'empty_object', false, 'Once, in the upload transaction: refuses an address that holds data from other code, and records the set-up (AB-125)'],
  ['create_dao', 'create_args', 'dao_record', false, 'Make a new DAO with fixed rules (signed by its creator, who gets no special powers)'],
  ['propose', 'propose_args', 'proposal', false, 'Holders of at least the threshold: start a yes/no vote'],
  ['vote', 'vote_args', 'ballot', false, 'Lock tokens on a proposal and vote yes, no or abstain (change it while voting is open; a change of result in the last hour adds an hour, up to 72 hours; past that a vote that makes it pass is refused)'],
  ['withdraw', 'voter_args', 'ballot', false, 'Take your locked tokens back: before the last hour (this also takes your vote back), or from 24 hours after the end'],
];

export const EVENTS = {
  'dao.dao_event': 'dao_record',
  'dao.proposal_event': 'proposal',
  'dao.vote_event': 'vote_event',
};
