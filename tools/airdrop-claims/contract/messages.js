// The airdrop claims contract's messages and methods, in one place. generate.js writes
// assembly/index.ts, assembly/proto.ts, airdrop-claims.proto, airdrop-claims-abi.json and ../src/abi.js
// from this file, and a test checks they are up to date (no protoc download needed to build).
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const PACKAGE = 'claims';

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  boole: [[1, 'value', 'bool']],
  uint64: [[1, 'value', 'uint64']],
  contract_info: [
    [1, 'template', 'string'], [2, 'code_locked', 'bool'], [3, 'next_id', 'uint64'],
    [4, 'max_recipients_per_call', 'uint32'], [5, 'min_expiry_ms', 'uint64'], [6, 'max_expiry_ms', 'uint64'],
  ],
  // status: 0 = being filled (only the creator sees it as a draft), 1 = open for claims, 2 = cancelled (refunded)
  campaign: [
    [1, 'id', 'uint64'], [2, 'creator', 'address'], [3, 'token', 'address'], [4, 'title', 'string'],
    [5, 'total', 'uint64'], [6, 'assigned', 'uint64'], [7, 'claimed', 'uint64'], [8, 'burned', 'uint64'],
    [9, 'recipients', 'uint32'], [10, 'claims', 'uint32'], [11, 'expires', 'uint64'], [12, 'status', 'uint32'],
    [13, 'created', 'uint64'], [14, 'opened', 'uint64'],
  ],
  // expected_id: the number this airdrop must get (get_info.next_id), so a plan can never add to another one.
  create_args: [[1, 'creator', 'address'], [2, 'token', 'address'], [3, 'total', 'uint64'], [4, 'expires', 'uint64'], [5, 'title', 'string'], [6, 'expected_id', 'uint64']],
  recipient: [[1, 'address', 'address'], [2, 'amount', 'uint64']],
  add_recipients_args: [[1, 'id', 'uint64'], [2, 'recipients', 'list:recipient']],
  id_args: [[1, 'id', 'uint64']],
  claim_args: [[1, 'id', 'uint64'], [2, 'address', 'address']],
  // amount stays after a claim (claimed = true), so a person can see what they got.
  claim_entry: [[1, 'amount', 'uint64'], [2, 'claimed', 'bool']],
  claim_info: [[1, 'campaign', 'msg:campaign'], [2, 'amount', 'uint64'], [3, 'claimed', 'bool']],
  // max_scan: entries to look at in this read (0 or more than MAX_SCAN = MAX_SCAN); smaller for a node with tight read limits.
  get_claims_args: [[1, 'address', 'address'], [2, 'after_id', 'uint64'], [3, 'limit', 'uint32'], [4, 'max_scan', 'uint32']],
  // next_after_id: where to go on (0 = nothing more). Each read looks at a limited number of entries.
  claim_list: [[1, 'claims', 'list:claim_info'], [2, 'next_after_id', 'uint64']],
  get_campaigns_args: [[1, 'after_id', 'uint64'], [2, 'limit', 'uint32']],
  campaign_list: [[1, 'campaigns', 'list:campaign']],
  // KCS-4 arguments this contract sends to a token.
  balance_of_args: [[1, 'owner', 'address']],
  transfer_args: [[1, 'from', 'address'], [2, 'to', 'address'], [3, 'value', 'uint64']],
  burn_args: [[1, 'from', 'address'], [2, 'value', 'uint64']],
  // events
  recipients_event: [[1, 'id', 'uint64'], [2, 'recipients', 'list:recipient']],
  claimed_event: [[1, 'id', 'uint64'], [2, 'address', 'address'], [3, 'amount', 'uint64'], [4, 'token', 'address']],
  burned_event: [[1, 'id', 'uint64'], [2, 'amount', 'uint64'], [3, 'token', 'address']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'contract_info', true, 'Template name, whether the code is locked forever, and the limits'],
  ['get_campaign', 'id_args', 'campaign', true, 'One airdrop: token, totals, expiry and status'],
  ['get_campaigns', 'get_campaigns_args', 'campaign_list', true, 'Airdrops in order, after an id (0 = from the start)'],
  ['get_claim', 'claim_args', 'claim_info', true, 'What one address can claim from one airdrop'],
  ['get_claims', 'get_claims_args', 'claim_list', true, 'Every airdrop an address is in, after an airdrop id (0 = from the start)'],
  ['create', 'create_args', 'uint64', false, 'Start an airdrop with tokens already sent to this contract in the same transaction'],
  ['add_recipients', 'add_recipients_args', 'empty_object', false, 'Creator: add addresses and amounts (before it opens)'],
  ['open', 'id_args', 'empty_object', false, 'Creator: open it for claims once every token is given to someone (no changes after this)'],
  ['cancel', 'id_args', 'empty_object', false, 'Creator: cancel before it opens; every token goes back to the creator'],
  ['claim', 'claim_args', 'empty_object', false, 'Send an address its tokens (anyone can pay for it; the tokens only go to that address)'],
  ['burn_expired', 'id_args', 'empty_object', false, 'After the end date: burn the unclaimed tokens with the token\'s own burn (anyone can call)'],
];

export const EVENTS = {
  'airdrop_claims.created': 'campaign',
  'airdrop_claims.recipients_added': 'recipients_event',
  'airdrop_claims.opened': 'campaign',
  'airdrop_claims.cancelled': 'campaign',
  'airdrop_claims.claimed': 'claimed_event',
  'airdrop_claims.burned': 'burned_event',
};
