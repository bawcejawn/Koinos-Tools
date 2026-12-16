// The egg hunt contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/egg-hunt/contract`
// writes assembly/index.ts, assembly/proto.ts, egg-hunt.proto, egg-hunt-abi.json and ../src/abi.js from this file,
// and tools/egg-hunt/test/contract.test.js checks they are up to date.

export const DIR = 'tools/egg-hunt/contract';
export const TITLE = 'Koinos Tools egg hunt (koinos-tools-egg-hunt/2)';
export const PACKAGE = 'egghunt';
export const CLASS = 'EggHunt';
export const NAME = 'egg-hunt';
export const ABI_EXPORT = 'EGG_HUNT_ABI';
// The shared upgrade rule (scripts/contract-upgrade/Upgrade.ts.tmpl): an upgrade wallet set at set up may upload
// new code only after a 2-day public notice; no upgrade wallet = sealed for good (every basket other people make).
export const UPGRADEABLE = true;

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  boole: [[1, 'value', 'bool']],
  uint64: [[1, 'value', 'uint64']],
  address: [[1, 'value', 'address']],

  // set once, in the deploy transaction (signed by the basket's own address)
  // upgrader: the separate upgrade wallet (only Koinos Tools' own basket), or empty to seal the code for good
  initialize_args: [[1, 'name', 'string'], [2, 'owner', 'address'], [3, 'upgrader', 'address']],
  // eggs: how many eggs were ever made (ids 1 .. eggs). sealed: read from the chain, true once nobody can change the code.
  settings: [
    [1, 'name', 'string'], [2, 'owner', 'address'], [3, 'pending_owner', 'address'], [4, 'template', 'string'],
    [5, 'eggs', 'uint64'], [6, 'sealed', 'bool'],
  ],

  // mode 0 = the same reward every find (amount); 1 = shrinking: amount, then step less each find, never below floor;
  //   2 = a share: rate_ppm millionths of what the egg holds now, never below floor.
  // max_finds: 0 = no limit. ends: block time in ms (0 = never). budget: tokens set aside for this egg now;
  // paid: every token it ever gave out. code_hash: empty = no magic word; else sha256 of the word (lower case, trimmed).
  // page: where on the site the egg hides (a path like /mana-calculator/); clue: a hint shown on the hunt page.
  egg: [
    [1, 'id', 'uint64'], [2, 'token', 'address'], [3, 'title', 'string'], [4, 'clue', 'string'], [5, 'page', 'string'],
    [6, 'mode', 'uint32'], [7, 'amount', 'uint64'], [8, 'step', 'uint64'], [9, 'floor', 'uint64'], [10, 'rate_ppm', 'uint32'],
    [11, 'max_finds', 'uint32'], [12, 'finds', 'uint32'], [13, 'budget', 'uint64'], [14, 'paid', 'uint64'],
    [15, 'ends', 'uint64'], [16, 'paused', 'bool'], [17, 'code_hash', 'hex'], [18, 'created', 'uint64'],
  ],
  // add_egg: id 0, token set. set_egg: the egg's id; token empty or the same (an egg never changes token).
  // finds, budget and paid are never set here.
  egg_args: [
    [1, 'id', 'uint64'], [2, 'token', 'address'], [3, 'title', 'string'], [4, 'clue', 'string'], [5, 'page', 'string'],
    [6, 'mode', 'uint32'], [7, 'amount', 'uint64'], [8, 'step', 'uint64'], [9, 'floor', 'uint64'], [10, 'rate_ppm', 'uint32'],
    [11, 'max_finds', 'uint32'], [12, 'ends', 'uint64'], [13, 'paused', 'bool'], [14, 'code_hash', 'hex'],
  ],
  id_args: [[1, 'id', 'uint64']],
  get_eggs_args: [[1, 'after_id', 'uint64'], [2, 'limit', 'uint32']],
  egg_list: [[1, 'eggs', 'list:egg']],
  // fund: move amount of the basket's free tokens into the egg; unfund: move it back out to free.
  amount_args: [[1, 'id', 'uint64'], [2, 'amount', 'uint64']],
  token_args: [[1, 'token', 'address']],
  // balance: what the basket holds; owed: every egg's budget added up; free = balance - owed (send-ins wait here).
  token_info: [[1, 'token', 'address'], [2, 'balance', 'uint64'], [3, 'owed', 'uint64'], [4, 'free', 'uint64']],
  // withdraw: free tokens back to the owner (never what an egg holds).
  withdraw_args: [[1, 'token', 'address'], [2, 'amount', 'uint64']],

  // code: the magic word as typed (empty if the egg has none). min_amount: refuse if the reward is now smaller.
  find_args: [[1, 'id', 'uint64'], [2, 'finder', 'address'], [3, 'code', 'string'], [4, 'min_amount', 'uint64']],
  finder_args: [[1, 'id', 'uint64'], [2, 'finder', 'address']],
  // found: this wallet already found it (got = what it got). next: what a find would pay now (0 = none: see the egg).
  find_info: [[1, 'egg', 'msg:egg'], [2, 'found', 'bool'], [3, 'got', 'uint64'], [4, 'next', 'uint64']],

  // KCS-4 arguments this contract sends to a token
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],

  // events
  found_event: [[1, 'id', 'uint64'], [2, 'finder', 'address'], [3, 'amount', 'uint64'], [4, 'token', 'address'], [5, 'finds', 'uint32']],
  funds_event: [[1, 'id', 'uint64'], [2, 'token', 'address'], [3, 'amount', 'uint64'], [4, 'budget', 'uint64'], [5, 'added', 'bool']],
  withdraw_event: [[1, 'token', 'address'], [2, 'amount', 'uint64'], [3, 'to', 'address']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_settings', 'empty_object', 'settings', true, 'The basket\'s name, owner, how many eggs and whether its code is sealed'],
  ['get_egg', 'id_args', 'egg', true, 'One egg: token, reward rules, finds, what it holds now'],
  ['get_eggs', 'get_eggs_args', 'egg_list', true, 'Eggs in order after an id (0 = from the start), up to 50'],
  ['get_find', 'finder_args', 'find_info', true, 'Whether a wallet found an egg, what it got, and what a find pays now'],
  ['get_token', 'token_args', 'token_info', true, 'What the basket holds of a token, what its eggs hold, and what is free'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the name and owner once, in the deploy transaction (signed by the basket address)'],
  ['add_egg', 'egg_args', 'egg', false, 'Owner: make a new egg for a token, with its reward rules (it starts empty: fund it)'],
  ['set_egg', 'egg_args', 'egg', false, 'Owner: change an egg\'s reward, rules, clue, page, end, magic word or pause (not its token)'],
  ['fund', 'amount_args', 'egg', false, 'Owner: move free tokens the basket holds into an egg (send tokens to the basket first)'],
  ['unfund', 'amount_args', 'egg', false, 'Owner: move tokens out of an egg back to free'],
  ['withdraw', 'withdraw_args', 'token_info', false, 'Owner: send free tokens (none an egg holds) back to the owner'],
  ['find', 'find_args', 'find_info', false, 'A wallet finds an egg: once per wallet, signed and paid by that wallet, directly'],
  ['propose_owner', 'address', 'settings', false, 'Owner: offer the owner role to another wallet (empty cancels)'],
  ['accept_owner', 'empty_object', 'settings', false, 'The offered wallet takes the owner role'],
];

export const EVENTS = {
  'egghunt.egg_event': 'egg',
  'egghunt.found_event': 'found_event',
  'egghunt.funds_event': 'funds_event',
  'egghunt.withdraw_event': 'withdraw_event',
  'egghunt.settings_event': 'settings',
};
