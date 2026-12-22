// The game kit contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/game-kit/contract`
// writes assembly/index.ts, assembly/proto.ts, game-kit.proto, game-kit-abi.json and ../src/abi.js from this file,
// and tools/game-kit/test/contract.test.js checks they are up to date.

export const DIR = 'tools/game-kit/contract';
export const TITLE = 'Koinos Tools game kit (koinos-tools-game-kit/2)';
export const PACKAGE = 'gamekit';
export const CLASS = 'GameKit';
export const NAME = 'game-kit';
export const ABI_EXPORT = 'GAME_KIT_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  address: [[1, 'value', 'address']],

  // set once, in the deploy transaction (signed by the game's own address).
  // owner_scores: true = only the owner posts scores (it checks them first); false = each player posts their own.
  // max_score: the highest score a board takes (0 = no limit), so a made-up huge score can't sit on top for good.
  // setup_transaction / setup_height: the transaction that set the game up and its block, so anyone can check it.
  initialize_args: [[1, 'name', 'string'], [2, 'owner', 'address'], [3, 'owner_scores', 'bool'], [4, 'max_score', 'uint64']],
  settings: [
    [1, 'name', 'string'], [2, 'owner', 'address'], [3, 'pending_owner', 'address'], [4, 'template', 'string'],
    [5, 'owner_scores', 'bool'], [6, 'players', 'uint64'], [7, 'max_score', 'uint64'],
    [8, 'setup_transaction', 'bytes'], [9, 'setup_height', 'uint64'],
  ],

  player_args: [[1, 'player', 'address']],
  // day = UTC day number (block time / 86,400,000); badges = bit N set = badge N earned (1-4: streak badges)
  player: [
    [1, 'checkins', 'uint64'], [2, 'streak', 'uint32'], [3, 'best_streak', 'uint32'], [4, 'last_day', 'uint64'],
    [5, 'first_day', 'uint64'], [6, 'badges', 'uint64'],
  ],
  check_in_event: [[1, 'player', 'address'], [2, 'day', 'uint64'], [3, 'streak', 'uint32'], [4, 'badges', 'uint64']],

  badge: [[1, 'id', 'uint32'], [2, 'name', 'string']],
  badges: [[1, 'badges', 'list:badge']],
  // on: true gives the badge, false takes it back (owner badges only)
  badge_award_args: [[1, 'player', 'address'], [2, 'id', 'uint32'], [3, 'on', 'bool']],
  badge_event: [[1, 'player', 'address'], [2, 'id', 'uint32'], [3, 'on', 'bool']],

  // a board is any number the game picks (a week number, a level); higher scores are better
  score_args: [[1, 'board', 'uint64'], [2, 'player', 'address'], [3, 'score', 'uint64']],
  entry: [[1, 'player', 'address'], [2, 'score', 'uint64'], [3, 'at', 'uint64']],
  board_args: [[1, 'board', 'uint64']],
  board: [[1, 'board', 'uint64'], [2, 'entries', 'list:entry']],
  board_player_args: [[1, 'board', 'uint64'], [2, 'player', 'address']],
  // rank: place on the board's top 10 after this score (0 = not in the top 10)
  score_event: [[1, 'board', 'uint64'], [2, 'player', 'address'], [3, 'score', 'uint64'], [4, 'rank', 'uint32']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_settings', 'empty_object', 'settings', true, 'The game\'s name, owner, who posts scores and how many players checked in'],
  ['get_player', 'player_args', 'player', true, 'One wallet\'s check-ins, streak, best streak and badges'],
  ['get_board', 'board_args', 'board', true, 'The top 10 scores on one board, best first'],
  ['get_score', 'board_player_args', 'entry', true, 'One wallet\'s best score on one board'],
  ['get_badges', 'empty_object', 'badges', true, 'Every badge: 1-4 are the streak badges, the rest the owner named'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the name, owner, who posts scores and the highest score once, in the deploy transaction (signed by the game address)'],
  ['check_in', 'player_args', 'player', false, 'The player checks in once per UTC day; days in a row grow the streak and earn streak badges'],
  ['post_score', 'score_args', 'entry', false, 'Post a score higher than the player\'s best on a board (by the player, or by the owner if the owner posts scores)'],
  ['clear_score', 'board_player_args', 'board', false, 'Owner: remove one wallet\'s score from a board (a cheat or a typo); the wallet can post again'],
  ['define_badge', 'badge', 'badge', false, 'Owner: name badge 5 to 63 (or rename it)'],
  ['set_badge', 'badge_award_args', 'player', false, 'Owner: give or take back a named badge (5 to 63)'],
  ['propose_owner', 'address', 'settings', false, 'Owner: offer the owner role to another wallet (empty cancels)'],
  ['accept_owner', 'empty_object', 'settings', false, 'The offered wallet takes the owner role'],
];

export const EVENTS = {
  'gamekit.check_in_event': 'check_in_event',
  'gamekit.score_event': 'score_event',
  'gamekit.badge_event': 'badge_event',
  'gamekit.badge_defined_event': 'badge',
  'gamekit.clear_event': 'board_player_args',
  'gamekit.settings_event': 'settings',
};
