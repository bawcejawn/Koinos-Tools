// The reward token's messages and methods, in one place. `node scripts/contract-codegen.js tools/book-rewards/contract`
// writes assembly/index.ts, assembly/proto.ts, reward-token.proto, reward-token-abi.json and ../src/abi.js from
// this file, and tools/book-rewards/test/contract.test.js checks they are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'token';
export const CLASS = 'RewardToken';
export const DIR = 'tools/book-rewards/contract';
export const NAME = 'reward-token';
export const ABI_EXPORT = 'REWARD_TOKEN_ABI';
export const TITLE = 'Koinos Tools reward token (coins made only by claiming its airdrops)';

// [field number, name, type]
export const MESSAGES = {
  // KCS-4, the same shapes as the Koinos Box token (MIT), so wallets and apps read it unchanged.
  str: [[1, 'value', 'string']],
  uint32: [[1, 'value', 'uint32']],
  uint64: [[1, 'value', 'uint64']],
  boole: [[1, 'value', 'bool']],
  empty_object: [],
  info: [[1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'decimals', 'uint32']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],
  mint_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  burn_args: [[1, 'from', 'address'], [2, 'value', 'uint64']],
  approve_args: [[1, 'owner', 'address'], [2, 'spender', 'address'], [3, 'value', 'uint64']],
  allowance_args: [[1, 'owner', 'address'], [2, 'spender', 'address']],
  get_allowances_args: [[1, 'owner', 'address'], [2, 'start', 'address'], [3, 'limit', 'uint32'], [4, 'descending', 'bool']],
  spender_value: [[1, 'spender', 'address'], [2, 'value', 'uint64']],
  get_allowances_return: [[1, 'owner', 'address'], [2, 'allowances', 'list:spender_value']],

  // Airdrops ("drops"), fixed forever at set up. A wallet claims each one once.
  //  amount: base units each claim makes. needs_balance: the wallet must already hold at least this many of
  //  this token (0 = anyone). max_claims: how many wallets can claim it (0 = no limit). claims: how many have.
  drop: [[1, 'id', 'string'], [2, 'amount', 'uint64'], [3, 'needs_balance', 'uint64'], [4, 'max_claims', 'uint64'], [5, 'claims', 'uint64']],
  initialize_args: [[1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'decimals', 'uint32'], [4, 'drops', 'list:drop']],
  reward_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'symbol', 'string'], [4, 'decimals', 'uint32'],
    [5, 'drops', 'list:drop'], [6, 'setup_transaction', 'bytes'], [7, 'setup_height', 'uint64'],
  ],
  claim_args: [[1, 'account', 'address'], [2, 'drop', 'string']],

  // Events.
  claim_event: [[1, 'account', 'address'], [2, 'drop', 'string'], [3, 'value', 'uint64']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name of the token'],
  ['symbol', 'empty_object', 'str', true, 'Symbol of the token'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals of the token'],
  ['get_info', 'empty_object', 'info', true, 'Name, symbol and decimals'],
  ['total_supply', 'empty_object', 'uint64', true, 'Total supply: every claim adds to it, burns take from it'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance of an account'],
  ['allowance', 'allowance_args', 'uint64', true, 'Allowance an owner gave a spender'],
  ['get_allowances', 'get_allowances_args', 'get_allowances_return', true, 'Allowances an owner gave'],
  ['get_reward_info', 'empty_object', 'reward_info', true, 'Template, the airdrops (with how many claimed each) and the set-up proof'],
  ['has_claimed', 'claim_args', 'boole', true, 'Whether a wallet already claimed an airdrop'],
  ['approve', 'approve_args', 'empty_object', false, 'Let another account move some of your tokens'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send tokens'],
  ['burn', 'burn_args', 'empty_object', false, 'Destroy some of your own tokens'],
  ['mint', 'mint_args', 'empty_object', false, 'Always refused: coins are made only by claiming an airdrop'],
  ['claim', 'claim_args', 'empty_object', false, 'Claim an airdrop for your own wallet, once'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up the token and its airdrops once, right after upload (signed by the token address)'],
];

// Events the token emits: [event name]: message.
export const EVENTS = {
  'token.transfer_event': 'transfer_args',
  'token.burn_event': 'burn_args',
  'token.mint_event': 'mint_args',
  'token.approve_event': 'approve_args',
  'reward_token.claim_event': 'claim_event',
};
