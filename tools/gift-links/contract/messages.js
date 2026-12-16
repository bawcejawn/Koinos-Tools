// The gift contract's messages and methods, in one place. `node scripts/contract-codegen.js tools/gift-links/contract`
// writes assembly/index.ts, assembly/proto.ts, gifts.proto, gifts-abi.json and ../src/abi.js from this file,
// and tools/gift-links/test/contract.test.js checks they are up to date.

export const DIR = 'tools/gift-links/contract';
export const TITLE = 'Koinos Tools gift links (koinos-tools-gifts/2)';
export const PACKAGE = 'gifts';
export const CLASS = 'Gifts';
export const NAME = 'gifts';
export const ABI_EXPORT = 'GIFTS_ABI';
// The shared upgrade rule (scripts/contract-upgrade/Upgrade.ts.tmpl): an upgrade wallet set at set up may upload
// new code only after a 2-day public notice; no upgrade wallet = sealed for good.
export const UPGRADEABLE = true;

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  uint64: [[1, 'value', 'uint64']],
  str: [[1, 'value', 'string']],
  busy_lock: [[1, 'transaction', 'bytes']],
  // the standard token calls the contract makes
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64'], [4, 'memo', 'string']],

  // mana_koin: KOIN (base units) the giver adds so the gift pays its own claim's Mana: then a friend with NO KOIN
  // can claim with just the link. 0 = none (the claimer pays their own Mana).
  // claim_key: the address of the gift's one-time key (only the gift link holds the key itself).
  // key_proof: the gift key's signature of create_digest (giver, token, amount, expires), so nobody can
  // attach a gift to a key they don't hold.
  create_args: [
    [1, 'giver', 'address'], [2, 'token', 'address'], [3, 'amount', 'uint64'],
    [4, 'claim_key', 'address'], [5, 'expires', 'uint64'], [6, 'note', 'string'], [7, 'key_proof', 'bytes'],
    [8, 'mana_koin', 'uint64'],
  ],
  // mana_used: the gift's KOIN paid for a claim's Mana (then it stays in the contract as Mana; unused, it goes
  // back to the giver when the gift is claimed or taken back).
  // state: 1 = open, 2 = claimed, 3 = returned to the giver
  gift: [
    [1, 'id', 'uint64'], [2, 'giver', 'address'], [3, 'token', 'address'], [4, 'amount', 'uint64'],
    [5, 'claim_key', 'address'], [6, 'expires', 'uint64'], [7, 'note', 'string'], [8, 'state', 'uint32'],
    [9, 'created_at', 'uint64'], [10, 'closed_at', 'uint64'], [11, 'claimed_by', 'address'],
    [12, 'mana_koin', 'uint64'], [13, 'mana_used', 'bool'],
  ],
  // signature: the gift key's signature of claim_digest(chain, this contract, id, to)
  claim_args: [[1, 'id', 'uint64'], [2, 'to', 'address'], [3, 'signature', 'bytes']],
  gift_id_args: [[1, 'id', 'uint64']],
  key_args: [[1, 'key', 'address']],
  list_args: [[1, 'start', 'uint64'], [2, 'limit', 'uint32'], [3, 'descending', 'bool']],
  account_list_args: [[1, 'account', 'address'], [2, 'start', 'uint64'], [3, 'limit', 'uint32'], [4, 'descending', 'bool']],
  gifts: [[1, 'gifts', 'list:gift']],
  // koin: the KOIN contract (set once, at set up). min_rc / max_rc: the Mana limit a claim the gift pays for may
  // set; min_mana_koin: the least KOIN a giver adds for it. setup_*: the proof of a clean start.
  info: [
    [1, 'template', 'string'], [2, 'gift_count', 'uint64'], [3, 'max_days', 'uint32'], [4, 'koin', 'address'],
    [5, 'min_rc', 'uint64'], [6, 'max_rc', 'uint64'], [7, 'min_mana_koin', 'uint64'],
    [8, 'setup_transaction', 'bytes'], [9, 'setup_height', 'uint64'],
  ],
  // upgrader: the separate upgrade wallet, or empty to seal the code for good
  initialize_args: [[1, 'koin', 'address'], [2, 'upgrader', 'address']],
};

// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'info', true, 'Template name and number of gifts so far'],
  ['get_gift', 'gift_id_args', 'gift', true, 'One gift by its number'],
  ['get_gift_by_key', 'key_args', 'gift', true, 'The gift a gift key\'s address opens (empty if none): one read, junk gifts sent to that address can\'t hide it'],
  ['get_gifts', 'list_args', 'gifts', true, 'Gifts by number (up to 50); start 0 = from the first or the newest'],
  ['get_account_gifts', 'account_list_args', 'gifts', true, 'Gifts an account gave or claimed, or the gift locked to a gift key\'s address (up to 50)'],
  ['create', 'create_args', 'gift', false, 'Giver: put tokens in a gift that the holder of its link can claim until it expires'],
  ['claim', 'claim_args', 'gift', false, 'Send a gift to the wallet its key signed for (anyone may send the claim; only that wallet gets the tokens)'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Set up once, right after upload (signed by the contract address): the KOIN contract and the upgrade wallet (none = sealed for good)'],
  ['take_back', 'gift_id_args', 'gift', false, 'Give the giver back their tokens: the giver any time before it is claimed, anyone after it expires'],
];

export const EVENTS = {
  'gifts.created_event': 'gift',
  'gifts.claimed_event': 'gift',
  'gifts.returned_event': 'gift',
};
