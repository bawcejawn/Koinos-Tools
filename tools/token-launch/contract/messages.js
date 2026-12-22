// The launch token's messages and methods, in one place. `npm run build:token-contract` does not need
// protoc: scripts/generate.js writes assembly/proto.ts (the contract's encoders), launch-token.proto
// (for people) and launch-token-abi.json (for koilib, Kondor and explorers) from this file, and a test
// checks the three files are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'token';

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

  // Launch template.
  initialize_args: [
    [1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'decimals', 'uint32'], [4, 'supply', 'uint64'],
    [5, 'owner', 'address'], [6, 'buy_tax_bps', 'uint32'], [7, 'sell_tax_bps', 'uint32'], [8, 'tax_to', 'address'],
    [9, 'lock_code', 'bool'],
    // Options added in template /2 (all optional: 0 or empty = off).
    [10, 'mint_cap', 'uint64'], [11, 'mint_end_ms', 'uint64'], [12, 'tax_burn_bps', 'uint32'],
    [13, 'max_wallet', 'uint64'], [14, 'max_tx', 'uint64'], [15, 'limits_end_ms', 'uint64'],
    [16, 'trading_start_ms', 'uint64'], [17, 'team_wallet', 'address'], [18, 'team_amount', 'uint64'],
    [19, 'team_cliff_ms', 'uint64'], [20, 'team_end_ms', 'uint64'], [21, 'logo_url', 'string'],
    [22, 'website', 'string'], [23, 'description', 'string'],
  ],
  token_settings: [
    [1, 'name', 'string'], [2, 'symbol', 'string'], [3, 'decimals', 'uint32'], [4, 'owner', 'address'],
    [5, 'buy_tax_bps', 'uint32'], [6, 'sell_tax_bps', 'uint32'], [7, 'tax_to', 'address'], [8, 'code_locked', 'bool'],
    [9, 'initial_supply', 'uint64'], [10, 'template', 'string'], [11, 'pool_count', 'uint32'],
    [12, 'exempt_count', 'uint32'], [13, 'max_tax_bps', 'uint32'],
    // Template /2.
    [14, 'mint_cap', 'uint64'], [15, 'minted', 'uint64'], [16, 'mint_end_ms', 'uint64'], [17, 'tax_burn_bps', 'uint32'],
    [18, 'max_wallet', 'uint64'], [19, 'max_tx', 'uint64'], [20, 'limits_end_ms', 'uint64'], [21, 'trading_start_ms', 'uint64'],
    [22, 'team_wallet', 'address'], [23, 'team_amount', 'uint64'], [24, 'team_claimed', 'uint64'], [25, 'team_start_ms', 'uint64'],
    [26, 'team_cliff_ms', 'uint64'], [27, 'team_end_ms', 'uint64'], [28, 'logo_url', 'string'], [29, 'website', 'string'],
    [30, 'description', 'string'], [31, 'launched_ms', 'uint64'], [32, 'metadata_changes', 'uint32'],
    // Template /3: the set-up transaction (its id) and the height it ran at, so anyone can check the launch was clean.
    [33, 'setup_transaction', 'bytes'], [34, 'setup_height', 'uint64'],
  ],
  limit_minting_args: [[1, 'mint_cap', 'uint64'], [2, 'mint_end_ms', 'uint64']],
  tax_burn_args: [[1, 'tax_burn_bps', 'uint32']],
  limits_args: [[1, 'max_wallet', 'uint64'], [2, 'max_tx', 'uint64'], [3, 'limits_end_ms', 'uint64']],
  time_args: [[1, 'time_ms', 'uint64']],
  metadata_args: [[1, 'logo_url', 'string'], [2, 'website', 'string'], [3, 'description', 'string']],
  set_taxes_args: [[1, 'buy_tax_bps', 'uint32'], [2, 'sell_tax_bps', 'uint32']],
  address_args: [[1, 'address', 'address']],
  address_flag_args: [[1, 'address', 'address'], [2, 'enabled', 'bool']],
  list_args: [[1, 'start', 'address'], [2, 'limit', 'uint32']],
  address_list: [[1, 'addresses', 'list:address']],
};

// Entry point = the first 4 bytes of sha256(method name), the rule koinos-precompiler-as uses.
// [name, argument, return, read only, description]
export const METHODS = [
  ['name', 'empty_object', 'str', true, 'Name of the token'],
  ['symbol', 'empty_object', 'str', true, 'Symbol of the token'],
  ['decimals', 'empty_object', 'uint32', true, 'Decimals of the token'],
  ['get_info', 'empty_object', 'info', true, 'Name, symbol and decimals'],
  ['total_supply', 'empty_object', 'uint64', true, 'Total supply (falls when tokens are burned)'],
  ['balance_of', 'balance_of_args', 'uint64', true, 'Balance of an account'],
  ['allowance', 'allowance_args', 'uint64', true, 'Allowance an owner gave a spender'],
  ['get_allowances', 'get_allowances_args', 'get_allowances_return', true, 'Allowances an owner gave'],
  ['get_token_settings', 'empty_object', 'token_settings', true, 'Owner, taxes, tax wallet, code lock and counts of this launch token'],
  ['get_pools', 'list_args', 'address_list', true, 'Pool addresses whose buys and sells are taxed'],
  ['get_tax_exempt', 'list_args', 'address_list', true, 'Addresses that never pay the tax'],
  ['approve', 'approve_args', 'empty_object', false, 'Let another account move some of your tokens'],
  ['transfer', 'transfer_args', 'empty_object', false, 'Send tokens (a buy or sell with a listed pool pays the tax)'],
  ['burn', 'burn_args', 'empty_object', false, 'Destroy some of your own tokens'],
  ['mint', 'mint_args', 'empty_object', false, 'Owner: make new tokens, only if the token was launched mintable, up to its cap and before its end date'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up the token once, right after upload (signed by the token address)'],
  ['set_taxes', 'set_taxes_args', 'empty_object', false, 'Owner: lower the buy and sell tax (they can never go up)'],
  ['set_pool', 'address_flag_args', 'empty_object', false, 'Owner: mark or unmark a pool address'],
  ['set_tax_exempt', 'address_flag_args', 'empty_object', false, 'Owner: add or remove a tax-free address'],
  ['set_tax_to', 'address_args', 'empty_object', false, 'Owner: change the tax wallet (empty = burn the tax)'],
  ['lock_code', 'empty_object', 'empty_object', false, 'Owner: lock the code forever (one way)'],
  ['transfer_ownership', 'address_args', 'empty_object', false, 'Owner: hand over ownership (empty = give it up forever)'],
  ['claim_team', 'empty_object', 'uint64', false, 'Send the team share that has unlocked to the team wallet (anyone may ask); returns the amount'],
  ['limit_minting', 'limit_minting_args', 'empty_object', false, 'Owner: lower the mint cap or end minting sooner (never higher or later)'],
  ['set_tax_burn', 'tax_burn_args', 'empty_object', false, 'Owner: burn a bigger share of the tax (never smaller)'],
  ['loosen_limits', 'limits_args', 'empty_object', false, 'Owner: raise or remove the wallet and trade limits, or end them sooner (never tighter)'],
  ['set_trading_start', 'time_args', 'empty_object', false, 'Owner: open trading sooner (never later)'],
  ['set_metadata', 'metadata_args', 'empty_object', false, 'Owner: change the logo link, website and description (each change is public)'],
];

export const EVENTS = {
  'token.transfer_event': 'transfer_args',
  'token.burn_event': 'burn_args',
  'token.mint_event': 'mint_args',
  'token.approve_event': 'approve_args',
  'launch_token.settings_event': 'token_settings',
  'launch_token.pool_event': 'address_flag_args',
  'launch_token.exempt_event': 'address_flag_args',
};
