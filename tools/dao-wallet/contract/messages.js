// The DAO wallet contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/dao-wallet/contract`
// writes assembly/index.ts, assembly/proto.ts, dao-wallet.proto, dao-wallet-abi.json and ../src/abi.js from this
// file, and tools/dao-wallet/test/contract.test.js checks they are up to date.

export const DIR = 'tools/dao-wallet/contract';
export const TITLE = 'Koinos Tools DAO wallet (koinos-tools-dao-wallet/1)';
export const PACKAGE = 'dao_wallet';
export const CLASS = 'DaoWallet';
export const NAME = 'dao-wallet';
export const ABI_EXPORT = 'DAO_WALLET_ABI';

// ONE community per contract (Carl, 2026-12-22): a treasury with no key. Holders lock the DAO's token to vote on a
// proposal that names exactly one payment; after a passed vote and a waiting time anyone can press pay.
// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  address_args: [[1, 'address', 'address']],
  // the rules, fixed at set-up; nobody can change them afterwards
  //   quorum: tokens that must vote (yes + no + abstain) for a result to count; pass_bps: yes must be more than this
  //   share of yes + no (5000 = more than half; 10000 = some yes and no "no"); delay_hours: waiting time after a
  //   passed vote ends, before it can be paid; pay_window_days: then this long to pay it; cap_bps: one payment is at
  //   most this share of the treasury of its token; month_cap_bps: payments of one token in any 30 days are at most this
  //   share of that token's treasury plus what those payments took. A cap below 10000 means the last tokens can only
  //   leave in ever smaller payments: that is on purpose (a bad vote can't empty the wallet), and the page says so.
  initialize_args: [
    [1, 'name', 'string'], [2, 'token', 'address'], [3, 'proposal_threshold', 'uint64'], [4, 'quorum', 'uint64'],
    [5, 'min_days', 'uint32'], [6, 'max_days', 'uint32'], [7, 'pass_bps', 'uint32'], [8, 'delay_hours', 'uint32'],
    [9, 'pay_window_days', 'uint32'], [10, 'cap_bps', 'uint32'], [11, 'month_cap_bps', 'uint32'],
  ],
  info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'token', 'address'], [4, 'proposal_threshold', 'uint64'],
    [5, 'quorum', 'uint64'], [6, 'min_days', 'uint32'], [7, 'max_days', 'uint32'], [8, 'pass_bps', 'uint32'],
    [9, 'delay_hours', 'uint32'], [10, 'pay_window_days', 'uint32'], [11, 'cap_bps', 'uint32'], [12, 'month_cap_bps', 'uint32'],
    [13, 'proposal_count', 'uint64'], [14, 'setup_transaction', 'bytes'], [15, 'setup_height', 'uint64'],
  ],
  propose_args: [
    [1, 'proposer', 'address'], [2, 'title', 'string'], [3, 'link', 'string'], [4, 'start_delay_hours', 'uint32'],
    [5, 'days', 'uint32'], [6, 'pay_token', 'address'], [7, 'pay_to', 'address'], [8, 'pay_amount', 'uint64'],
  ],
  // result: 0 = not started, 1 = voting, 2 = passed, 3 = rejected, 4 = turnout too low
  proposal: [
    [1, 'id', 'uint64'], [2, 'proposer', 'address'], [3, 'title', 'string'], [4, 'link', 'string'],
    [5, 'start', 'uint64'], [6, 'end', 'uint64'], [7, 'yes', 'uint64'], [8, 'no', 'uint64'], [9, 'abstain', 'uint64'],
    [10, 'voters', 'uint32'], [11, 'result', 'uint32'], [12, 'created_at', 'uint64'],
    [13, 'pay_token', 'address'], [14, 'pay_to', 'address'], [15, 'pay_amount', 'uint64'], [16, 'paid', 'bool'], [17, 'paid_at', 'uint64'],
    // bond: the proposer's threshold tokens, locked until the waiting time ends; first_end: the end before any
    // late-flip extension (a vote that flips the result in the last hour moves the end, at most 72 hours past this)
    [18, 'bond', 'uint64'], [19, 'first_end', 'uint64'],
  ],
  // choice: 1 = yes, 2 = no, 3 = abstain
  vote_args: [[1, 'proposal', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'add', 'uint64']],
  voter_args: [[1, 'proposal', 'uint64'], [2, 'voter', 'address']],
  // locked: tokens the contract holds for this wallet on this proposal; weight: how much its vote counts
  // locked_until: a vote cast in the waiting time stays locked until then (0 = no extra time)
  ballot: [[1, 'choice', 'uint32'], [2, 'locked', 'uint64'], [3, 'weight', 'uint64'], [4, 'locked_until', 'uint64']],
  id_args: [[1, 'id', 'uint64']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  proposals: [[1, 'proposals', 'list:proposal']],
  // payments of one token in the last 30 days, one record per day dated the END of that day (each counts 30 to 31 days)
  payment: [[1, 'at', 'uint64'], [2, 'amount', 'uint64']],
  spending: [[1, 'payments', 'list:payment']],
  vote_event: [[1, 'proposal', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'locked', 'uint64']],
  paid_event: [[1, 'proposal', 'uint64'], [2, 'token', 'address'], [3, 'to', 'address'], [4, 'amount', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'The template, the rules and how many proposals there are'],
  ['get_proposal', 'id_args', 'proposal', true, 'One proposal: its payment, its votes and its result now'],
  ['get_proposals', 'list_args', 'proposals', true, 'Proposals by number (up to 50); start 0 = from the first or the newest'],
  ['get_ballot', 'voter_args', 'ballot', true, 'One wallet\'s vote on a proposal and the tokens it locked'],
  ['get_locked', 'address_args', 'uint64', true, 'How much of a token is locked for votes (never part of the treasury)'],
  ['get_spending', 'address_args', 'spending', true, 'Payments of a token in the last 30 days'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Once, in the upload transaction: refuses an address that holds data from other code, fixes the rules and records the set-up'],
  ['propose', 'propose_args', 'proposal', false, 'Holders of at least the threshold: start a vote on one payment'],
  ['vote', 'vote_args', 'ballot', false, 'Lock tokens on a proposal and vote yes, no or abstain while voting is open; during the waiting time after a passed vote, only no (tokens stay locked until the waiting time ends)'],
  ['withdraw', 'voter_args', 'ballot', false, 'Take your locked tokens back: before the end (your vote goes too), or once the waiting time is over (anyone can send them back to you)'],
  ['pay', 'id_args', 'proposal', false, 'Anyone, after a passed vote and its waiting time: send exactly the payment it named, once'],
];

export const EVENTS = {
  'dao_wallet.proposal_event': 'proposal',
  'dao_wallet.vote_event': 'vote_event',
  'dao_wallet.paid_event': 'paid_event',
};
