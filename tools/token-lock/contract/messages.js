// The token lock's messages and methods, in one place. `node scripts/contract-codegen.js tools/token-lock/contract`
// writes assembly/index.ts, assembly/proto.ts, token-lock.proto, token-lock-abi.json and ../src/abi.js from
// this file, and tools/token-lock/test/contract.test.js checks they are up to date.
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'token_lock';
export const CLASS = 'TokenLock';
export const DIR = 'tools/token-lock/contract';
export const NAME = 'token-lock';
export const ABI_EXPORT = 'TOKEN_LOCK_ABI';
export const TITLE = 'Koinos Tools token lock';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  busy_lock: [[1, 'transaction', 'bytes']],
  // Token calls made by the lock itself (read with a System.require/revert, never the SDK's catchable System.fail).
  balance_of_args: [[1, 'account', 'address']], // field 1 of the token's balance_of (the token calls it owner)
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],
  initialize_args: [[1, 'name', 'string']],
  lock_info: [
    [1, 'template', 'string'], [2, 'name', 'string'], [3, 'lock_count', 'uint64'], [4, 'pool_count', 'uint64'],
    [5, 'max_lock_ms', 'uint64'], [6, 'min_reward_ms', 'uint64'], [7, 'max_reward_ms', 'uint64'],
    [8, 'setup_transaction', 'bytes'], [9, 'setup_height', 'uint64'],
  ],

  // Locks and vesting.
  create_lock_args: [
    [1, 'token', 'address'], [2, 'beneficiary', 'address'], [3, 'amount', 'uint64'], [4, 'start_ms', 'uint64'],
    [5, 'cliff_ms', 'uint64'], [6, 'end_ms', 'uint64'], [7, 'title', 'string'], [8, 'creator', 'address'],
  ],
  lock: [
    [1, 'id', 'uint64'], [2, 'token', 'address'], [3, 'creator', 'address'], [4, 'beneficiary', 'address'],
    [5, 'amount', 'uint64'], [6, 'claimed', 'uint64'], [7, 'start_ms', 'uint64'], [8, 'cliff_ms', 'uint64'],
    [9, 'end_ms', 'uint64'], [10, 'title', 'string'], [11, 'created_ms', 'uint64'], [12, 'claimable', 'uint64'],
  ],
  id_args: [[1, 'id', 'uint64']],
  address_args: [[1, 'address', 'address']],
  set_beneficiary_args: [[1, 'id', 'uint64'], [2, 'beneficiary', 'address']],
  extend_lock_args: [[1, 'id', 'uint64'], [2, 'end_ms', 'uint64']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32']],
  list_by_args: [[1, 'address', 'address'], [2, 'start', 'uint64'], [3, 'limit', 'uint32']],
  lock_list: [[1, 'locks', 'list:lock']],

  // Staking pools with rewards.
  create_pool_args: [
    [1, 'admin', 'address'], [2, 'stake_token', 'address'], [3, 'reward_token', 'address'], [4, 'title', 'string'],
    // Options added in template /2 (0 or empty = off). Fixed when the pool starts, except the limits, which
    // the admin can only loosen.
    [5, 'start_ms', 'uint64'], [6, 'schedule', 'uint32'], [7, 'decay_steps', 'uint32'], [8, 'lock_ms', 'uint64'],
    [9, 'early_exit', 'bool'], [10, 'min_stake', 'uint64'], [11, 'max_per_wallet', 'uint64'], [12, 'max_total', 'uint64'],
    [13, 'bonus_token', 'address'],
  ],
  pool: [
    [1, 'id', 'uint64'], [2, 'admin', 'address'], [3, 'stake_token', 'address'], [4, 'reward_token', 'address'],
    [5, 'title', 'string'], [6, 'total_staked', 'uint64'], [7, 'rate_hi', 'uint64'], [8, 'rate_lo', 'uint64'],
    [9, 'period_end_ms', 'uint64'], [10, 'last_update_ms', 'uint64'], [11, 'rpt_hi', 'uint64'], [12, 'rpt_lo', 'uint64'],
    [13, 'reward_reserve', 'uint64'], [14, 'rewards_funded', 'uint64'], [15, 'rewards_paid', 'uint64'],
    [16, 'created_ms', 'uint64'], [17, 'stakers', 'uint64'],
    // Template /2.
    [18, 'start_ms', 'uint64'], [19, 'schedule', 'uint32'], [20, 'decay_steps', 'uint32'], [21, 'step_ms', 'uint64'],
    [22, 'next_step_ms', 'uint64'], [23, 'lock_ms', 'uint64'], [24, 'early_exit', 'bool'], [25, 'min_stake', 'uint64'],
    [26, 'max_per_wallet', 'uint64'], [27, 'max_total', 'uint64'], [28, 'unallocated', 'uint64'], [29, 'recycled', 'uint64'],
    [30, 'bonus_token', 'address'], [31, 'bonus_rate_hi', 'uint64'], [32, 'bonus_rate_lo', 'uint64'], [33, 'bonus_period_end_ms', 'uint64'],
    [34, 'bonus_rpt_hi', 'uint64'], [35, 'bonus_rpt_lo', 'uint64'], [36, 'bonus_reserve', 'uint64'], [37, 'bonus_funded', 'uint64'],
    [38, 'bonus_paid', 'uint64'], [39, 'bonus_unallocated', 'uint64'], [40, 'bonus_recycled', 'uint64'],
  ],
  fund_pool_args: [[1, 'id', 'uint64'], [2, 'amount', 'uint64'], [3, 'duration_ms', 'uint64']],
  stake_args: [[1, 'id', 'uint64'], [2, 'staker', 'address'], [3, 'amount', 'uint64']],
  // Template /2: an early exit must say it gives up the unclaimed rewards.
  unstake_args: [[1, 'id', 'uint64'], [2, 'staker', 'address'], [3, 'amount', 'uint64'], [4, 'accept_forfeit', 'bool']],
  staker_args: [[1, 'id', 'uint64'], [2, 'staker', 'address']],
  stake: [
    [1, 'pool_id', 'uint64'], [2, 'staker', 'address'], [3, 'staked', 'uint64'], [4, 'paid_hi', 'uint64'],
    [5, 'paid_lo', 'uint64'], [6, 'owed', 'uint64'], [7, 'earned', 'uint64'],
    // Template /2.
    [8, 'unlock_ms', 'uint64'], [9, 'bonus_paid_hi', 'uint64'], [10, 'bonus_paid_lo', 'uint64'], [11, 'bonus_owed', 'uint64'],
    [12, 'bonus_earned', 'uint64'],
  ],
  pool_limits_args: [[1, 'id', 'uint64'], [2, 'min_stake', 'uint64'], [3, 'max_per_wallet', 'uint64'], [4, 'max_total', 'uint64']],
  set_admin_args: [[1, 'id', 'uint64'], [2, 'admin', 'address']],
  pool_list: [[1, 'pools', 'list:pool']],

  // Events.
  payout_event: [[1, 'kind', 'string'], [2, 'id', 'uint64'], [3, 'token', 'address'], [4, 'to', 'address'], [5, 'amount', 'uint64']],
  deposit_event: [[1, 'kind', 'string'], [2, 'id', 'uint64'], [3, 'token', 'address'], [4, 'from', 'address'], [5, 'amount', 'uint64']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'lock_info', true, 'Template, name, counts and limits of this token lock'],
  ['get_lock', 'id_args', 'lock', true, 'One lock, with what can be claimed now'],
  ['get_locks', 'list_args', 'lock_list', true, 'Locks in id order, from start (0 = first)'],
  ['get_locks_by_token', 'list_by_args', 'lock_list', true, 'Locks of one token (or pool share), from lock id start'],
  ['get_locks_by_beneficiary', 'list_by_args', 'lock_list', true, 'Locks that pay one wallet, from lock id start'],
  ['get_pool', 'id_args', 'pool', true, 'One staking pool'],
  ['get_pools', 'list_args', 'pool_list', true, 'Staking pools in id order, from start (0 = first)'],
  ['get_stake', 'staker_args', 'stake', true, 'What a wallet has staked in a pool, and the rewards it has earned now'],
  ['held', 'address_args', 'uint64', true, 'How much of a token this contract owes to locks and pools (the token address)'],
  ['create_lock', 'create_lock_args', 'uint64', false, 'Lock tokens sent to this contract in the same transaction; returns the lock id'],
  ['claim_lock', 'id_args', 'uint64', false, 'Send what has unlocked to the lock\'s wallet (anyone may ask); returns the amount'],
  ['set_beneficiary', 'set_beneficiary_args', 'empty_object', false, 'Lock\'s wallet: hand the lock to another wallet'],
  ['extend_lock', 'extend_lock_args', 'empty_object', false, 'Lock\'s wallet: keep an all-at-once lock locked for longer (never shorter)'],
  ['create_pool', 'create_pool_args', 'uint64', false, 'Start a staking pool (signed by its admin); returns the pool id'],
  ['fund_pool', 'fund_pool_args', 'empty_object', false, 'Admin: add rewards sent in the same transaction, paid out evenly over a time'],
  ['set_pool_admin', 'set_admin_args', 'empty_object', false, 'Admin: hand the pool to another admin'],
  ['stake', 'stake_args', 'empty_object', false, 'Stake tokens sent to this contract in the same transaction (in a pool with a lock time, only the staker\'s own wallet may stake, since a stake restarts the lock)'],
  ['unstake', 'unstake_args', 'empty_object', false, 'Take staked tokens back (signed by the staker); before the lock time ends only in a pool with early exit and with accept_forfeit set, giving up unclaimed rewards to the others'],
  ['claim_rewards', 'staker_args', 'uint64', false, 'Send a staker the rewards earned (anyone may ask; in a pool with early exit, only once the stake\'s lock time is over); returns the amount'],
  ['fund_bonus', 'fund_pool_args', 'empty_object', false, 'Admin: add bonus rewards (the pool\'s second reward token) sent in the same transaction, paid out evenly over a time'],
  ['claim_bonus', 'staker_args', 'uint64', false, 'Send a staker the bonus rewards earned (same rules as claim_rewards); returns the amount'],
  ['loosen_pool_limits', 'pool_limits_args', 'empty_object', false, 'Admin: lower the minimum stake, or raise or remove the most per wallet and in all (never tighter)'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up once, right after upload (signed by the lock address); locks the code forever'],
];

export const EVENTS = {
  'token_lock.lock_event': 'lock',
  'token_lock.pool_event': 'pool',
  'token_lock.deposit_event': 'deposit_event',
  'token_lock.payout_event': 'payout_event',
};
