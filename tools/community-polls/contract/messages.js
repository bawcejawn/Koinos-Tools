// The community polls contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/community-polls/contract`
// writes assembly/index.ts, assembly/proto.ts, community-polls.proto, community-polls-abi.json and ../src/abi.js from
// this file, and tools/community-polls/test/contract.test.js checks they are up to date.

export const DIR = 'tools/community-polls/contract';
export const TITLE = 'Koinos Tools community polls (koinos-tools-polls/1)';
export const PACKAGE = 'polls';
export const CLASS = 'Polls';
export const NAME = 'community-polls';
export const ABI_EXPORT = 'POLLS_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],
  address: [[1, 'value', 'address']],
  balance_of_args: [[1, 'owner', 'address']],

  // set once, in the deploy transaction (signed by the poll's own address)
  initialize_args: [[1, 'name', 'string'], [2, 'owner', 'address']],
  settings: [[1, 'name', 'string'], [2, 'owner', 'address'], [3, 'pending_owner', 'address'], [4, 'template', 'string'], [5, 'item_count', 'uint64']],

  // mode 0 = one wallet, one vote; mode 1 = a vote counts the voter's balance of `token` (advisory: anyone can recount)
  open_args: [[1, 'question', 'string'], [2, 'link', 'string'], [3, 'mode', 'uint32'], [4, 'token', 'address']],
  rule_args: [[1, 'item', 'uint64'], [2, 'mode', 'uint32'], [3, 'token', 'address']],
  // locked: someone has voted on it at least once, so its rule can never change again
  item: [
    [1, 'id', 'uint64'], [2, 'question', 'string'], [3, 'link', 'string'], [4, 'mode', 'uint32'], [5, 'token', 'address'],
    [6, 'up', 'uint64'], [7, 'down', 'uint64'], [8, 'voters', 'uint32'], [9, 'locked', 'bool'], [10, 'opened_at', 'uint64'],
  ],
  id_args: [[1, 'id', 'uint64']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  items: [[1, 'items', 'list:item']],
  // choice: 0 = no vote (take it back), 1 = thumbs up, 2 = thumbs down
  vote_args: [[1, 'item', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32']],
  voter_args: [[1, 'item', 'uint64'], [2, 'voter', 'address']],
  // one wallet's vote: value 0, 1 or 2; weight = how much it counts (1 in mode 0)
  choice: [[1, 'value', 'uint32'], [2, 'weight', 'uint64']],
  vote_event: [[1, 'item', 'uint64'], [2, 'voter', 'address'], [3, 'choice', 'uint32'], [4, 'weight', 'uint64']],
  upgrade_info: [[1, 'announced_at', 'uint64'], [2, 'allowed_until', 'uint64'], [3, 'allowed_from', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_settings', 'empty_object', 'settings', true, 'The poll\'s name, owner and number of questions'],
  ['get_item', 'id_args', 'item', true, 'One question, its rule and its thumbs up and down'],
  ['get_items', 'list_args', 'items', true, 'Questions by number (up to 50); start 0 = from the first or the newest'],
  ['get_vote', 'voter_args', 'choice', true, 'One wallet\'s vote on a question and how much it counts'],
  ['get_upgrade', 'empty_object', 'upgrade_info', true, 'When the owner announced new code, and until when it may be uploaded (0 = none)'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the name and owner once, in the deploy transaction (signed by the poll address)'],
  ['open_item', 'open_args', 'item', false, 'Owner: open a new question for votes, with its rule'],
  ['set_rule', 'rule_args', 'item', false, 'Owner: change a question\'s rule, only before its first vote'],
  ['vote', 'vote_args', 'choice', false, 'Thumbs up (1), thumbs down (2) or take your vote back (0), signed by the voter'],
  ['recount', 'voter_args', 'choice', false, 'Anyone: read a voter\'s token balance again on a token-weighted question'],
  ['propose_owner', 'address', 'settings', false, 'Owner: offer the owner role to another wallet (empty cancels)'],
  ['accept_owner', 'empty_object', 'settings', false, 'The offered wallet takes the owner role'],
  ['announce_upgrade', 'empty_object', 'upgrade_info', false, 'Owner: allow ONE upload of new code from 24 hours from now, for 24 hours, which also needs the poll address\'s signature'],
  ['cancel_upgrade', 'empty_object', 'upgrade_info', false, 'Owner: close the upload window'],
];

export const EVENTS = {
  'polls.item_event': 'item',
  'polls.vote_event': 'vote_event',
  'polls.settings_event': 'settings',
  'polls.upgrade_event': 'upgrade_info',
};
