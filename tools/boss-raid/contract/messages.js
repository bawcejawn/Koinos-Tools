// The boss raid contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/boss-raid/contract`
// writes assembly/index.ts, assembly/proto.ts, boss-raid.proto, boss-raid-abi.json and ../src/abi.js from this file,
// and tools/boss-raid/test/contract.test.js checks they are up to date.

export const DIR = 'tools/boss-raid/contract';
export const TITLE = 'Koinos Tools boss raid (koinos-tools-boss-raid/1)';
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
  initialize_args: [[1, 'name', 'string'], [2, 'health', 'uint64'], [3, 'max_hit', 'uint64'], [4, 'min_rc', 'uint64']],
  settings: [
    [1, 'name', 'string'], [2, 'template', 'string'], [3, 'health', 'uint64'], [4, 'max_hit', 'uint64'],
    [5, 'players', 'uint64'], [6, 'min_rc', 'uint64'],
  ],

  // the boss being fought now. round counts from 1; left = health left.
  boss: [[1, 'round', 'uint64'], [2, 'health', 'uint64'], [3, 'left', 'uint64'], [4, 'hits', 'uint64'], [5, 'started', 'uint64']],

  player_args: [[1, 'player', 'address']],
  // day = UTC day number of the last hit; slain = bosses this wallet gave the last hit to
  player: [
    [1, 'hits', 'uint64'], [2, 'damage', 'uint64'], [3, 'last_day', 'uint64'], [4, 'slain', 'uint32'], [5, 'best_hit', 'uint64'],
  ],
  // seed = the block id the hit's damage came from
  hit_event: [
    [1, 'player', 'address'], [2, 'round', 'uint64'], [3, 'day', 'uint64'], [4, 'damage', 'uint64'], [5, 'left', 'uint64'],
    [6, 'slain', 'bool'], [7, 'seed', 'hex'],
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
  ['hit', 'player_args', 'hit_event', false, 'The player hits the boss once per UTC day; the damage comes from the block id; the last hit slays it and the next boss appears'],
];

export const EVENTS = {
  'bossraid.hit_event': 'hit_event',
  'bossraid.settings_event': 'settings',
};
