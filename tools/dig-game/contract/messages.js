// The Big Dig token contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/dig-game/contract`
// writes assembly/index.ts, assembly/proto.ts, dig-token.proto, dig-token-abi.json and ../src/abi.js from this file,
// and tools/dig-game/test/contract.test.js checks they are up to date.

export const DIR = 'tools/dig-game/contract';
export const TITLE = 'The Big Dig token (koinos-tools-dig-token/1)';
export const PACKAGE = 'dig';
export const CLASS = 'DigToken';
export const NAME = 'dig-token';
export const ABI_EXPORT = 'DIG_TOKEN_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  player_args: [[1, 'player', 'address']],

  // set once, in the deploy transaction. checkers: the independent people whose programs recheck every round;
  // threshold: how many of them must sign a list of finds.
  initialize_args: [[1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'checkers', 'list:address'], [4, 'threshold', 'uint32']],
  info: [
    [1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'checkers', 'list:address'], [4, 'threshold', 'uint32'],
    [5, 'template', 'string'], [6, 'start', 'uint64'], [7, 'setup_transaction', 'bytes'], [8, 'setup_height', 'uint64'],
  ],
  // posts: signed actions so far (the next one is posts + 1). root: the newest list's Merkle root. found: every token
  // found so far, by that list. minted: moved to wallets. burned: spent, gone for good.
  // allowed (filled in by get_state): the most the release curve lets out by now.
  state: [
    [1, 'posts', 'uint64'], [2, 'root', 'hex'], [3, 'found', 'uint64'], [4, 'minted', 'uint64'], [5, 'burned', 'uint64'],
    [6, 'allowed', 'uint64'],
  ],
  signature: [[1, 'value', 'bytes']],
  post_args: [[1, 'post', 'uint64'], [2, 'root', 'hex'], [3, 'found', 'uint64'], [4, 'signatures', 'list:signature']],
  change_args: [[1, 'post', 'uint64'], [2, 'checkers', 'list:address'], [3, 'threshold', 'uint32'], [4, 'signatures', 'list:signature']],

  // found: everything this player ever found, as in the newest list; proof: the Merkle path, 32 bytes a step
  claim_args: [[1, 'player', 'address'], [2, 'found', 'uint64'], [3, 'proof', 'hex']],
  // spend: 1 for the player's first spend, then 2, 3...; until: no longer good after this time (ms); signature: the player's own key over all of it
  burn_args: [[1, 'from', 'address'], [2, 'value', 'uint64'], [3, 'item', 'uint32'], [4, 'spend', 'uint64'], [5, 'until', 'uint64'], [6, 'signature', 'bytes']],
  // a player's newest spend: its number, tokens and item
  spend: [[1, 'spend', 'uint64'], [2, 'value', 'uint64'], [3, 'item', 'uint32']],
  // a round's list of rocks, locked on the chain before the block that opens it exists. by: the game's own wallet.
  commit_args: [[1, 'by', 'address'], [2, 'round', 'uint64'], [3, 'root', 'hex']],
  commit: [[1, 'by', 'address'], [2, 'round', 'uint64'], [3, 'root', 'hex'], [4, 'height', 'uint64']],
  commit_of_args: [[1, 'by', 'address']],
  mint_event: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  burn_event: [[1, 'from', 'address'], [2, 'value', 'uint64']],
  post_event: [[1, 'post', 'uint64'], [2, 'root', 'hex'], [3, 'found', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'The token\'s name'],
  ['symbol', 'empty_object', 'str', true, 'The token\'s short name'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimal places (8)'],
  ['total_supply', 'empty_object', 'uint64', true, 'Tokens in wallets now: moved to wallets, minus spent'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'One wallet\'s tokens'],
  ['get_info', 'empty_object', 'info', true, 'Name, checkers, how many must sign, and when the release started'],
  ['get_state', 'empty_object', 'state', true, 'The newest list of finds, what was found, moved and spent, and the most the curve allows now'],
  ['claimed_by', 'player_args', 'uint64', true, 'Everything a player ever moved to their wallet'],
  ['spends_by', 'player_args', 'spend', true, 'A player\'s newest spend: its number, how much and on what'],
  ['get_commit', 'commit_of_args', 'commit', true, 'The newest round a game wallet locked'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the name, the checkers and how many must sign, once, in the deploy transaction (signed by the token address)'],
  ['post', 'post_args', 'state', false, 'Publish the newest list of finds, signed by enough checkers. Never more than the release curve'],
  ['change_checkers', 'change_args', 'info', false, 'Replace the checkers, signed by enough of the present ones'],
  ['commit_round', 'commit_args', 'commit', false, 'Lock a round\'s list by its fingerprint (signed by the game wallet): each number once, in order. The block two later opens it'],
  ['claim', 'claim_args', 'uint64', false, 'Move a player\'s new finds to that player\'s own wallet. Anyone may send it and pay the Mana'],
  ['burn', 'burn_args', 'empty_object', false, 'Spend tokens in the game: they are gone for good. The player signs the spend itself, so anyone may send it and pay the Mana'],
];

export const EVENTS = {
  'koinos.contracts.token.mint_event': 'mint_event',
  'koinos.contracts.token.burn_event': 'burn_event',
  'dig.post_event': 'post_event',
  'dig.commit_event': 'commit',
  'dig.checkers_event': 'info',
};
