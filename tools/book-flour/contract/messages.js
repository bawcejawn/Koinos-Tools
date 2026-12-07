// FLOUR's messages and methods, in one place. `node scripts/contract-codegen.js tools/book-flour/contract` writes
// assembly/index.ts, assembly/proto.ts, flour-token.proto, flour-token-abi.json and ../src/abi.js from this file, and
// tools/book-flour/test/contract.test.js checks they are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'token';
export const CLASS = 'FlourToken';
export const DIR = 'tools/book-flour/contract';
export const NAME = 'flour-token';
export const ABI_EXPORT = 'FLOUR_TOKEN_ABI';
export const TITLE = 'Koinos Tools taxed reward token (FLOUR: claim-only coins; a tax on marked pools is added to the FLOUR/BUN pool, locked forever)';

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

  // Airdrops: the SAME layout as the reward token (BUN), so the book sponsor and the book read FLOUR the same way.
  drop: [[1, 'id', 'string'], [2, 'amount', 'uint64'], [3, 'needs_balance', 'uint64'], [4, 'max_claims', 'uint64'], [5, 'claims', 'uint64']],
  reward_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'symbol', 'string'], [4, 'decimals', 'uint32'],
    [5, 'drops', 'list:drop'], [6, 'setup_transaction', 'bytes'], [7, 'setup_height', 'uint64'],
  ],
  claim_args: [[1, 'account', 'address'], [2, 'drop', 'string']],

  // The tax. buy/sell_tax_bps: of each trade with a marked pool (at most 10%; only ever lowered). All of it goes into
  // the FLOUR/pair pool. pool: the A Few Pools pool contract (fixed forever). pair: the other coin of the pool (BUN).
  initialize_args: [
    [1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'decimals', 'uint32'], [4, 'drops', 'list:drop'],
    [5, 'owner', 'address'], [6, 'pool', 'address'], [7, 'pair', 'address'],
    [8, 'buy_tax_bps', 'uint32'], [9, 'sell_tax_bps', 'uint32'],
  ],
  // Everything about the tax, readable by anyone. owner empty = nobody (given up).
  //  marked: pools whose trades are taxed (contracts only, at most 10). waiting: FLOUR taxed, not added to the pool yet.
  //  pair_left: pair coins (BUN) bought by a run that the pool did not take yet (added at the next run).
  //  The totals count what every run did so far. lp_shares: pool shares the token holds; nobody can take them out.
  tax_info: [
    [1, 'owner', 'address'], [2, 'pool', 'address'], [3, 'pair', 'address'],
    [4, 'buy_tax_bps', 'uint32'], [5, 'sell_tax_bps', 'uint32'], [6, 'max_tax_bps', 'uint32'], [7, 'max_run_bps', 'uint32'],
    [8, 'marked', 'list:address'], [9, 'waiting', 'uint64'], [10, 'pair_left', 'uint64'],
    [11, 'runs', 'uint64'], [12, 'flour_taxed', 'uint64'], [13, 'flour_swapped', 'uint64'], [14, 'pair_bought', 'uint64'],
    [15, 'lp_shares', 'uint64'], [16, 'flour_to_lp', 'uint64'], [17, 'pair_to_lp', 'uint64'],
    // The block of the last run: one run per block, so a price trick can never stack many runs at one moved price.
    [18, 'last_run_height', 'uint64'],
  ],
  set_taxes_args: [[1, 'buy_tax_bps', 'uint32'], [2, 'sell_tax_bps', 'uint32']],
  mark_args: [[1, 'pool', 'address'], [2, 'marked', 'bool']],
  owner_args: [[1, 'owner', 'address']],

  // A Few Pools' pool calls (field numbers as its published ABI; the token only calls swap, add_liquidity, get_pool).
  afp_pair_args: [[1, 'token_a', 'address'], [2, 'token_b', 'address']],
  afp_pool: [
    [1, 'exists', 'bool'], [2, 'token_a', 'address'], [3, 'token_b', 'address'], [4, 'reserve_a', 'uint64'], [5, 'reserve_b', 'uint64'],
    [6, 'fee_bps', 'uint32'], [7, 'owner_share_bps', 'uint32'], [8, 'total_shares', 'uint64'], [9, 'owner_fees_a', 'uint64'], [10, 'owner_fees_b', 'uint64'],
  ],
  afp_swap_args: [[1, 'from', 'address'], [2, 'token_in', 'address'], [3, 'token_out', 'address'], [4, 'amount_in', 'uint64'], [5, 'min_out', 'uint64'], [6, 'receiver', 'address']],
  afp_add_args: [[1, 'from', 'address'], [2, 'token_a', 'address'], [3, 'token_b', 'address'], [4, 'amount_a', 'uint64'], [5, 'amount_b', 'uint64'], [6, 'min_shares', 'uint64'], [7, 'shares_to', 'address']],
  afp_add_result: [[1, 'shares', 'uint64'], [2, 'amount_a', 'uint64'], [3, 'amount_b', 'uint64']],

  // Events.
  claim_event: [[1, 'account', 'address'], [2, 'drop', 'string'], [3, 'value', 'uint64']],
  run_event: [
    [1, 'caller', 'address'], [2, 'flour_swapped', 'uint64'], [3, 'pair_out', 'uint64'],
    [4, 'flour_to_lp', 'uint64'], [5, 'pair_to_lp', 'uint64'], [6, 'shares', 'uint64'],
  ],
  taxes_event: [[1, 'buy_tax_bps', 'uint32'], [2, 'sell_tax_bps', 'uint32']],
  mark_event: [[1, 'pool', 'address'], [2, 'marked', 'bool']],
  owner_event: [[1, 'from', 'address'], [2, 'to', 'address']],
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
  ['get_tax_info', 'empty_object', 'tax_info', true, 'The taxes, the marked pools, what waits for the next run and what every run did'],
  ['approve', 'approve_args', 'empty_object', false, 'Let another account move some of your tokens'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send tokens (a trade with a marked pool pays the tax)'],
  ['burn', 'burn_args', 'empty_object', false, 'Destroy some of your own tokens'],
  ['mint', 'mint_args', 'empty_object', false, 'Always refused: coins are made only by claiming an airdrop'],
  ['claim', 'claim_args', 'empty_object', false, 'Claim an airdrop for your own wallet, once'],
  ['run', 'empty_object', 'empty_object', false, 'Anyone: add the waiting tax to the FLOUR/BUN pool (half swapped for BUN; a small part each time; the shares stay locked)'],
  ['set_taxes', 'set_taxes_args', 'empty_object', false, 'Owner: lower the taxes (never raise them)'],
  ['mark_pool', 'mark_args', 'empty_object', false, 'Owner: tax trades with a pool contract, or stop'],
  ['set_owner', 'owner_args', 'empty_object', false, 'Owner: hand the owner role to another wallet, or give it up (empty)'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up the token once, right after upload (signed by the token address)'],
];

// Events the token emits: [event name]: message.
export const EVENTS = {
  'token.transfer_event': 'transfer_args',
  'token.burn_event': 'burn_args',
  'token.mint_event': 'mint_args',
  'token.approve_event': 'approve_args',
  'reward_token.claim_event': 'claim_event',
  'flour.run_event': 'run_event',
  'flour.taxes_event': 'taxes_event',
  'flour.mark_event': 'mark_event',
  'flour.owner_event': 'owner_event',
};
