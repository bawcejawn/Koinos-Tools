// The Mana sponsor's messages and methods, in one place. `node scripts/contract-codegen.js tools/mana-sponsor/contract`
// writes assembly/index.ts, assembly/proto.ts, mana-sponsor.proto, mana-sponsor-abi.json and ../src/abi.js from
// this file, and tools/mana-sponsor/test/contract.test.js checks they are up to date.
//
// Amounts of Mana are in base units, like KOIN (1 Mana = 100000000). Prices are in the payment token's base units.
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'sponsor';
export const CLASS = 'ManaSponsor';
export const DIR = 'tools/mana-sponsor/contract';
export const NAME = 'mana-sponsor';
export const ABI_EXPORT = 'MANA_SPONSOR_ABI';
// The shared upgrade rule (scripts/contract-upgrade/Upgrade.ts.tmpl): an upgrade wallet set at set up may upload
// new code only after a 2-day public notice; no upgrade wallet = sealed for good (every station other people make).
export const UPGRADEABLE = true;
export const TITLE = 'Koinos Tools Mana sponsor (pays the Mana for registered senders, up to a daily limit each, and in open mode for any wallet on listed contracts)';
export const BUFFER_SIZE = 16384;

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  // The station's limits (the owner can change them later with set_rules).
  //  max_rc: the most Mana one sponsored transaction may set as its limit.
  //  free_day_cap: the most Mana a day for all FREE senders together (senders the owner added); 0 = none free.
  //  keep_mana: Mana the station always keeps for itself (sponsoring stops above it).
  //  sell_cap: the most Mana a day that can be SOLD as plans at one time (all open plans together); 0 = no sales.
  //  big_cap: the most Mana that big-upload tickets may hold at one time; 0 = no tickets.
  //  treasury: where payments go (empty = the owner's wallet). Never the station itself: it never holds money.
  //  min_plan_mana: the smallest Mana a day one plan may buy (so nobody can fill every plan slot for pennies).
  //  gift_day_cap: the most Mana a day all gifts together may use (gifts never share the free senders' Mana a day).
  rules: [
    [1, 'max_rc', 'uint64'], [2, 'free_day_cap', 'uint64'], [3, 'keep_mana', 'uint64'], [4, 'sell_cap', 'uint64'],
    [5, 'big_cap', 'uint64'], [6, 'treasury', 'address'], [7, 'min_plan_mana', 'uint64'], [8, 'gift_day_cap', 'uint64'],
  ],
  // upgrader: the separate upgrade wallet (only Carl's own station), or empty to seal the code for good
  initialize_args: [[1, 'koin', 'address'], [2, 'owner', 'address'], [3, 'rules', 'msg:rules'], [4, 'upgrader', 'address']],
  station_info: [
    [1, 'template', 'string'], [2, 'koin', 'address'], [3, 'owner', 'address'], [4, 'rules', 'msg:rules'],
    [5, 'paused', 'bool'], [6, 'sold', 'uint64'], [7, 'big_open', 'uint64'], [8, 'free_day', 'uint64'],
    [9, 'free_used', 'uint64'], [10, 'paid_senders', 'list:address'], [11, 'setup_transaction', 'bytes'],
    [12, 'setup_height', 'uint64'], [13, 'gift_used', 'uint64'], [14, 'offered_owner', 'address'],
  ],
  // A payment token's prices. price_1d / price_7d / price_30d: what 1,000 Mana a day costs for the whole term
  // (0 = that term is not offered). big_per_1000: what 1,000 Mana of a big-upload ticket costs; big_min_mana: the
  // smallest ticket (Mana base units). max_per_purchase: the most one purchase may cost (0 = no limit).
  price: [
    [1, 'token', 'address'], [2, 'price_1d', 'uint64'], [3, 'price_7d', 'uint64'], [4, 'price_30d', 'uint64'],
    [5, 'big_per_1000', 'uint64'], [6, 'big_min_mana', 'uint64'], [7, 'max_per_purchase', 'uint64'], [8, 'active', 'bool'],
  ],
  price_list: [[1, 'prices', 'list:price']],
  // Running totals, kept apart from the settings so a sponsored transaction writes only a small record.
  //  sold: Mana a day of all open plans; big_open: Mana still held by open tickets; paid_senders: senders with a plan.
  counters: [
    [1, 'free_day', 'uint64'], [2, 'free_used', 'uint64'], [3, 'sold', 'uint64'], [4, 'big_open', 'uint64'],
    [5, 'paid_senders', 'list:address'], [6, 'gift_used', 'uint64'],
  ],
  // One sender: the wallet whose transactions the station pays for, up to mana_per_day each day (UTC).
  //  paid: bought as a plan (until = when it ends); otherwise added free by the owner (until 0 = no end).
  //  contracts: if not empty, only calls to these contracts are paid for. allow_transfers: token transfers,
  //  approvals and burns are paid for too (off by default: a stolen key can't sweep a wallet on the station's Mana).
  //  gift_per_day / gift_until: extra Mana a day the owner gave for free, until then (on top of the plan, or alone).
  //  gift_used_today: the part of used_today that came from the gift (the rest came from the plan or free Mana).
  plan: [
    [1, 'sender', 'address'], [2, 'buyer', 'address'], [3, 'label', 'string'], [4, 'mana_per_day', 'uint64'],
    [5, 'until', 'uint64'], [6, 'allow_transfers', 'bool'], [7, 'contracts', 'list:address'], [8, 'paid', 'bool'],
    [9, 'token', 'address'], [10, 'paid_total', 'uint64'], [11, 'day', 'uint64'], [12, 'used_today', 'uint64'],
    [13, 'used_total', 'uint64'], [14, 'tx_count', 'uint64'], [15, 'added_at', 'uint64'],
    [16, 'gift_per_day', 'uint64'], [17, 'gift_until', 'uint64'], [18, 'gift_used_today', 'uint64'],
  ],
  plan_list: [[1, 'plans', 'list:plan']],
  set_sender_args: [
    [1, 'sender', 'address'], [2, 'mana_per_day', 'uint64'], [3, 'until', 'uint64'], [4, 'allow_transfers', 'bool'],
    [5, 'contracts', 'list:address'], [6, 'label', 'string'],
  ],
  address_arg: [[1, 'address', 'address']],
  // A gift from the owner: gift_per_day more Mana a day for `days` days (0 days = end the gift now).
  gift_args: [[1, 'sender', 'address'], [2, 'mana_per_day', 'uint64'], [3, 'days', 'uint32']],
  list_args: [[1, 'start', 'address'], [2, 'limit', 'uint32']],
  buy_plan_args: [
    [1, 'buyer', 'address'], [2, 'sender', 'address'], [3, 'mana_per_day', 'uint64'], [4, 'days', 'uint32'],
    [5, 'token', 'address'], [6, 'max_price', 'uint64'], [7, 'contracts', 'list:address'], [8, 'label', 'string'],
  ],
  quote_args: [[1, 'sender', 'address'], [2, 'mana_per_day', 'uint64'], [3, 'days', 'uint32'], [4, 'token', 'address']],
  quote_big_args: [[1, 'payee', 'address'], [2, 'mana', 'uint64'], [3, 'token', 'address']],
  quote_result: [[1, 'ok', 'bool'], [2, 'reason', 'string'], [3, 'price', 'uint64'], [4, 'until', 'uint64'], [5, 'terms', 'string']],
  buy_big_args: [[1, 'buyer', 'address'], [2, 'payee', 'address'], [3, 'mana', 'uint64'], [4, 'token', 'address'], [5, 'max_price', 'uint64']],
  // A big-upload ticket: up to `remaining` Mana for the payee's own contract (upload it, or call it) until `until`.
  ticket: [
    [1, 'payee', 'address'], [2, 'buyer', 'address'], [3, 'mana', 'uint64'], [4, 'remaining', 'uint64'], [5, 'until', 'uint64'],
    [6, 'token', 'address'], [7, 'paid', 'uint64'],
  ],
  // would_pay for one call. For a paired approval (template /5): contract = the token, entry_point = approve, and
  // pair_contract / pair_entry_point / amount = the call that must come right after it and the amount approved.
  check_args: [
    [1, 'sender', 'address'], [2, 'rc', 'uint64'], [3, 'contract', 'address'], [4, 'entry_point', 'uint32'],
    [5, 'pair_contract', 'address'], [6, 'pair_entry_point', 'uint32'], [7, 'amount', 'uint64'],
  ],
  // kind: who would pay: "sender" (its plan, free Mana or gift), "ticket" (a big-upload ticket) or "open" (open mode).
  // left_week: for open mode, Mana this wallet has left this week (the same as left_today when no weekly limit is set).
  check_result: [[1, 'ok', 'bool'], [2, 'reason', 'string'], [3, 'left_today', 'uint64'], [4, 'left_week', 'uint64'], [5, 'kind', 'string']],
  // Open mode (off by default): the station also pays for ANY wallet that has no running plan, free Mana or gift on
  // its list, with no sign-up, within these limits. The owner changes them any time (set_open); new values count
  // from the next transaction.
  //  on: open mode is on. wallet_day: the most Mana one wallet may use a day (UTC). wallet_week: the most a week
  //  (weeks start Monday 00:00 UTC; 0 = no weekly limit). pool_day: the most Mana all open wallets together may use a
  //  day. hour_pct: 1 to 100 = at most this share of pool_day in one UTC hour (against a burst); 0 = no hourly pace.
  //  targets: the only calls open wallets get paid for (up to 32): a contract, and one method of it (entry_point) or
  //  any method (entry_point 0). Token transfers, approvals and burns are never paid for in open mode.
  open_target: [[1, 'contract', 'address'], [2, 'entry_point', 'uint32']],
  open_rules: [
    [1, 'on', 'bool'], [2, 'wallet_day', 'uint64'], [3, 'wallet_week', 'uint64'], [4, 'pool_day', 'uint64'],
    [5, 'hour_pct', 'uint32'], [6, 'targets', 'list:open_target'],
  ],
  // What all open wallets used: today (day = UTC day number), this hour (hour = UTC hour number) and ever.
  open_counters: [
    [1, 'day', 'uint64'], [2, 'used_day', 'uint64'], [3, 'hour', 'uint64'], [4, 'used_hour', 'uint64'],
    [5, 'used_total', 'uint64'], [6, 'tx_count', 'uint64'],
  ],
  open_info: [[1, 'rules', 'msg:open_rules'], [2, 'counters', 'msg:open_counters']],
  // One open wallet's counters, made by its first paid transaction. week = Monday-based week number ((day + 3) / 7).
  // blocked: the owner stopped open play for this wallet (set_open_block), for abuse.
  open_wallet: [
    [1, 'wallet', 'address'], [2, 'day', 'uint64'], [3, 'used_day', 'uint64'], [4, 'week', 'uint64'], [5, 'used_week', 'uint64'],
    [6, 'used_total', 'uint64'], [7, 'tx_count', 'uint64'], [8, 'first_at', 'uint64'], [9, 'blocked', 'bool'],
  ],
  open_block_args: [[1, 'wallet', 'address'], [2, 'blocked', 'bool']],
  // Paired approvals (template /5, Carl 2026-12-20: staking with free Mana). Off while the list is empty. The station
  // pays for ONE token approve in a transaction only when ALL of these hold: the approve is on `token`, its owner is
  // the payee (who signs), its spender is `spender`, its value is more than 0, and the very next operation calls
  // `spender`'s `entry_point` with that same value in the call's top-level uint64 field `amount_field` (exactly once).
  // That next call must itself be one the station pays for (covered in open mode, or allowed for the sender).
  // Transfers and burns are never paid for, and no other approve is.
  // wires: the paired method's argument layout, one byte per top-level field 1..N (N <= 32): its protobuf wire type
  // (0 varint, 1 fixed64, 2 bytes/string/message, 5 fixed32). The station refuses any field outside 1..N or sent with
  // another wire type, so it reads the arguments exactly as the contract's own decoder will. The amount's byte is 0 (uint64).
  pair_rule: [[1, 'token', 'address'], [2, 'spender', 'address'], [3, 'entry_point', 'uint32'], [4, 'amount_field', 'uint32'], [5, 'wires', 'hex']],
  pair_rules: [[1, 'rules', 'list:pair_rule']],
  // KCS-4 approve arguments (read strictly by the station, never trusted loosely).
  approve_args: [[1, 'owner', 'address'], [2, 'spender', 'address'], [3, 'value', 'uint64']],
  // Koinos Tools' share of every sale (template /4): basis points (1,000 = 10%) and where it goes.
  fee_info: [[1, 'fee_bps', 'uint32'], [2, 'fee_to', 'address'], [3, 'setup_fee', 'uint64']],
  paused_args: [[1, 'paused', 'bool']],
  withdraw_args: [[1, 'to', 'address'], [2, 'value', 'uint64']],
  // KCS-4 token messages it uses (same field numbers as KOIN and every KCS-4 token).
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],
  balance_of_args: [[1, 'owner', 'address']],
  uint64: [[1, 'value', 'uint64']],
  // Events.
  sender_event: [[1, 'sender', 'address'], [2, 'mana_per_day', 'uint64'], [3, 'until', 'uint64'], [4, 'by', 'address']],
  plan_event: [
    [1, 'buyer', 'address'], [2, 'sender', 'address'], [3, 'mana_per_day', 'uint64'], [4, 'days', 'uint32'],
    [5, 'token', 'address'], [6, 'price', 'uint64'], [7, 'until', 'uint64'], [8, 'terms', 'string'],
  ],
  ticket_event: [[1, 'buyer', 'address'], [2, 'payee', 'address'], [3, 'mana', 'uint64'], [4, 'token', 'address'], [5, 'price', 'uint64'], [6, 'until', 'uint64']],
  withdraw_event: [[1, 'to', 'address'], [2, 'value', 'uint64']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_station_info', 'empty_object', 'station_info', true, 'The station: owner, limits, Mana sold, free Mana used today, the set-up proof'],
  ['get_prices', 'empty_object', 'price_list', true, 'What plans and big-upload tickets cost, per payment token'],
  ['get_sender', 'address_arg', 'plan', true, 'One sender: its daily Mana, what it used today, when its plan ends'],
  ['list_senders', 'list_args', 'plan_list', true, 'Senders in address order, from start (up to 50)'],
  ['get_ticket', 'address_arg', 'ticket', true, 'A big-upload ticket, by the wallet it is for'],
  ['would_pay', 'check_args', 'check_result', true, 'Would the station pay for this wallet\'s call right now (a sender, a ticket or open mode), why not, and Mana left today and this week'],
  ['get_open', 'empty_object', 'open_info', true, 'Open mode: its limits, covered contracts, and what all open wallets used today and this hour'],
  ['get_open_wallet', 'address_arg', 'open_wallet', true, 'Open mode: what one wallet used today and this week'],
  ['get_pairs', 'empty_object', 'pair_rules', true, 'Paired approvals: the token approve + call pairs the station pays for (empty = none)'],
  ['get_fee', 'empty_object', 'fee_info', true, 'Koinos Tools\' share of every plan and ticket sale (basis points), the address it goes to, and the one-time set-up fee in KOIN base units'],
  ['quote_plan', 'quote_args', 'quote_result', true, 'What a plan costs, and whether it can be bought now'],
  ['quote_big_upload', 'quote_big_args', 'quote_result', true, 'What a big-upload ticket costs, and whether it can be bought now'],
  ['buy_plan', 'buy_plan_args', 'plan', false, 'Buy (or extend) a plan: the station pays a sender\'s Mana up to a daily amount for 1, 7 or 30 days'],
  ['buy_big_upload', 'buy_big_args', 'ticket', false, 'Buy a big-upload ticket: Mana for uploading or calling the payee\'s own contract, for 24 hours'],
  ['close_ticket', 'address_arg', 'empty_object', false, 'Anyone: close a ticket that ended, so its unused Mana is free again'],
  ['set_sender', 'set_sender_args', 'plan', false, 'Owner only: add or change a free sender'],
  ['gift_mana', 'gift_args', 'plan', false, 'Owner only: give a wallet extra Mana a day for some days (free, on top of any plan)'],
  ['remove_sender', 'address_arg', 'empty_object', false, 'The owner, or the sender itself: stop paying for a sender'],
  ['set_rules', 'rules', 'empty_object', false, 'Owner only: change the station\'s limits'],
  ['set_price', 'price', 'empty_object', false, 'Owner only: set a payment token\'s prices (new purchases only)'],
  ['set_open', 'open_rules', 'empty_object', false, 'Owner only: turn open mode on or off, and set its limits and covered contracts'],
  ['set_pairs', 'pair_rules', 'empty_object', false, 'Owner only: list the token approve + call pairs the station pays for (up to 8; empty = none)'],
  ['set_open_block', 'open_block_args', 'open_wallet', false, 'Owner only: stop (or allow again) open play for one wallet, for abuse'],
  ['set_paused', 'paused_args', 'empty_object', false, 'Owner only: stop (or restart) paying for anything and selling'],
  ['set_owner', 'address_arg', 'empty_object', false, 'Owner only: offer the station to another wallet (it takes it with accept_owner); no address cancels the offer'],
  ['accept_owner', 'empty_object', 'empty_object', false, 'The offered wallet takes the station (signed by that wallet)'],
  ['withdraw', 'withdraw_args', 'empty_object', false, 'Owner only: send KOIN from the station back to a wallet'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up the station once, right after upload (signed by the station address); upgrade wallet or none (sealed for good)'],
];

// Events the contract emits: [event name]: message.
export const EVENTS = {
  'mana_sponsor.sender_set': 'sender_event',
  'mana_sponsor.sender_removed': 'sender_event',
  'mana_sponsor.mana_gifted': 'sender_event',
  'mana_sponsor.plan_bought': 'plan_event',
  'mana_sponsor.ticket_bought': 'ticket_event',
  'mana_sponsor.withdraw_event': 'withdraw_event',
  'mana_sponsor.rules_set': 'rules',
  'mana_sponsor.price_set': 'price',
  'mana_sponsor.paused_set': 'paused_args',
  'mana_sponsor.open_set': 'open_rules',
  'mana_sponsor.pairs_set': 'pair_rules',
  'mana_sponsor.open_blocked': 'open_block_args',
  'mana_sponsor.owner_offered': 'address_arg',
  'mana_sponsor.owner_set': 'address_arg',
};
