// The fair sale contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/fair-sale/contract`
// writes assembly/index.ts, assembly/proto.ts, fair-sale.proto, fair-sale-abi.json and ../src/abi.js from this
// file, and tools/fair-sale/test/contract.test.js checks they are up to date.

export const DIR = 'tools/fair-sale/contract';
export const TITLE = 'Koinos Tools fair sale (koinos-tools-fair-sale/1)';
export const PACKAGE = 'sale';
export const CLASS = 'FairSale';
export const NAME = 'fair-sale';
export const ABI_EXPORT = 'FAIR_SALE_ABI';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  uint32: [[1, 'value', 'uint32']],
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  // Set once, in the deploy transaction; nobody can change them afterwards. Prices are in base units of
  // pay_token for one whole sale token (10^decimals base units). The supply is sold in `steps` equal parts;
  // part k costs start_price + (end_price - start_price) * k / (steps - 1).
  initialize_args: [
    [1, 'name', 'string'], [2, 'creator', 'address'], [3, 'sale_token', 'address'], [4, 'pay_token', 'address'],
    [5, 'supply', 'uint64'], [6, 'steps', 'uint32'], [7, 'start_price', 'uint64'], [8, 'end_price', 'uint64'],
    [9, 'start_delay_hours', 'uint32'], [10, 'days', 'uint32'],
  ],
  // state: 0 = waiting for the creator's tokens, 1 = funded (open between start and end), 2 = finished
  info: [
    [1, 'name', 'string'], [2, 'creator', 'address'], [3, 'sale_token', 'address'], [4, 'pay_token', 'address'],
    [5, 'supply', 'uint64'], [6, 'steps', 'uint32'], [7, 'start_price', 'uint64'], [8, 'end_price', 'uint64'],
    [9, 'start', 'uint64'], [10, 'end', 'uint64'], [11, 'decimals', 'uint32'], [12, 'template', 'string'],
    [13, 'state', 'uint32'], [14, 'sold', 'uint64'], [15, 'reserve', 'uint64'], [16, 'raise_if_sold_out', 'uint64'],
  ],
  amount_args: [[1, 'amount', 'uint64']],
  account_args: [[1, 'account', 'address']],
  // buy: pay at most max_cost; sell: get at least min_refund (the price can move between reading and sending)
  buy_args: [[1, 'buyer', 'address'], [2, 'amount', 'uint64'], [3, 'max_cost', 'uint64']],
  sell_args: [[1, 'seller', 'address'], [2, 'amount', 'uint64'], [3, 'min_refund', 'uint64']],
  trade_event: [[1, 'account', 'address'], [2, 'amount', 'uint64'], [3, 'value', 'uint64'], [4, 'sold', 'uint64'], [5, 'reserve', 'uint64']],
  finish_event: [[1, 'creator', 'address'], [2, 'raised', 'uint64'], [3, 'unsold', 'uint64']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'The sale\'s fixed rules, how much is sold and the money it holds'],
  ['quote_buy', 'amount_args', 'uint64', true, 'What buying this many base units costs now, in base units of the pay token'],
  ['quote_sell', 'amount_args', 'uint64', true, 'What selling this many base units back pays now'],
  ['get_bought', 'account_args', 'uint64', true, 'How many base units this wallet bought here and can still sell back'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set the rules once, in the deploy transaction (signed by the sale address)'],
  ['fund', 'empty_object', 'empty_object', false, 'The creator puts the whole supply in; the sale opens at its start time'],
  ['buy', 'buy_args', 'uint64', false, 'Buy sale tokens on the curve; returns what was paid'],
  ['sell', 'sell_args', 'uint64', false, 'Sell tokens bought here back to the curve before the end; returns what was paid out'],
  ['finish', 'empty_object', 'empty_object', false, 'After the end, anyone: the money raised and unsold tokens go to the creator'],
];

export const EVENTS = {
  'sale.buy_event': 'trade_event',
  'sale.sell_event': 'trade_event',
  'sale.finish_event': 'finish_event',
};
