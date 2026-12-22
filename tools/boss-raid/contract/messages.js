// The boss raid contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/boss-raid/contract`
// writes assembly/index.ts, assembly/proto.ts, boss-raid.proto, boss-raid-abi.json and ../src/abi.js from this file,
// and tools/boss-raid/test/contract.test.js checks they are up to date.

export const DIR = 'tools/boss-raid/contract';
export const TITLE = 'Koinos Tools boss raid (koinos-tools-boss-raid/4)';
export const PACKAGE = 'bossraid';
export const CLASS = 'BossRaid';
export const NAME = 'boss-raid';
export const ABI_EXPORT = 'BOSS_RAID_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],

  // set once, in the deploy transaction (signed by the raid's own address). There is no owner.
  // health: each boss's health points; max_hit: a hit does 1 to max_hit damage; min_rc: the smallest Mana limit a hit
  // may carry, set well above what any hit uses, so a tight limit can't be used to undo the costlier outcomes.
  // setup_transaction / setup_height: the transaction that set the raid up and its block, so anyone can check it.
  initialize_args: [[1, 'name', 'string'], [2, 'health', 'uint64'], [3, 'max_hit', 'uint64'], [4, 'min_rc', 'uint64']],
  settings: [
    [1, 'name', 'string'], [2, 'template', 'string'], [3, 'health', 'uint64'], [4, 'max_hit', 'uint64'],
    [5, 'players', 'uint64'], [6, 'min_rc', 'uint64'], [7, 'strike_blocks', 'uint64'],
    [8, 'setup_transaction', 'bytes'], [9, 'setup_height', 'uint64'],
  ],

  // the boss being fought now. round counts from 1; left = health left.
  boss: [[1, 'round', 'uint64'], [2, 'health', 'uint64'], [3, 'left', 'uint64'], [4, 'hits', 'uint64'], [5, 'started', 'uint64']],

  player_args: [[1, 'player', 'address']],
  // last_day = UTC day number of the last aim (an aim uses up that day's turn); slain = bosses this wallet gave the last
  // hit to. aim_height / aim_day / aim_seed: the open aim (block height, day and block id it landed in), 0 / empty when
  // none; aims = aims made in all (struck or not).
  player: [
    [1, 'hits', 'uint64'], [2, 'damage', 'uint64'], [3, 'last_day', 'uint64'], [4, 'slain', 'uint32'], [5, 'best_hit', 'uint64'],
    [6, 'aim_height', 'uint64'], [7, 'aim_day', 'uint64'], [8, 'aim_seed', 'hex'], [9, 'aims', 'uint64'],
  ],
  // height = the block the aim landed in; the hit lands with its roll in one of the next 2 blocks, and as a glancing blow up to strike_blocks after it
  aim_event: [[1, 'player', 'address'], [2, 'day', 'uint64'], [3, 'height', 'uint64'], [4, 'seed', 'hex']],
  // the damage came from aim_seed ++ seed: the ids of the block the aim landed in and the block right after it. glancing:
  // the hit landed in neither of the two blocks after its aim, so it did max_hit / 4 with no roll (seed is then empty)
  hit_event: [
    [1, 'player', 'address'], [2, 'round', 'uint64'], [3, 'day', 'uint64'], [4, 'damage', 'uint64'], [5, 'left', 'uint64'],
    [6, 'slain', 'bool'], [7, 'seed', 'hex'], [8, 'aim_seed', 'hex'], [9, 'glancing', 'bool'],
  ],

  entry: [[1, 'player', 'address'], [2, 'damage', 'uint64']],
  round_args: [[1, 'round', 'uint64']],
  // one boss: who hit the most (top 10, most first; on a tie the earlier keeps its place), and who slew it
  round: [
    [1, 'round', 'uint64'], [2, 'slayer', 'address'], [3, 'ended', 'uint64'], [4, 'hits', 'uint64'], [5, 'top', 'list:entry'],
  ],
  round_player_args: [[1, 'round', 'uint64'], [2, 'player', 'address']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_settings', 'empty_object', 'settings', true, 'The raid\'s name, boss health, biggest hit and how many wallets have hit'],
  ['get_boss', 'empty_object', 'boss', true, 'The boss being fought now: round, health left and hits so far'],
  ['get_player', 'player_args', 'player', true, 'One wallet\'s hits, damage, last hit day and bosses slain'],
  ['get_round', 'round_args', 'round', true, 'One boss: the top 10 hitters and who gave the last hit'],
  ['get_damage', 'round_player_args', 'entry', true, 'One wallet\'s damage to one boss'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the name, boss health, biggest hit and smallest Mana limit for a hit once, in the deploy transaction (signed by the raid address)'],
  ['aim', 'player_args', 'aim_event', false, 'Step 1 of the day\'s hit: uses up the day\'s turn and records the block it lands in; no damage is rolled yet'],
  ['hit', 'player_args', 'hit_event', false, 'Step 2: in the 2 blocks after the aim, damage from the ids of the aim\'s block and the next one; later (up to strike_blocks) a fixed glancing blow; the last hit slays the boss and the next one appears'],
];

export const EVENTS = {
  'bossraid.aim_event': 'aim_event',
  'bossraid.hit_event': 'hit_event',
  'bossraid.settings_event': 'settings',
};
