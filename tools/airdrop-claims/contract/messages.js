// The airdrop claims contract's messages and methods, in one place. `node scripts/contract-codegen.js
// tools/airdrop-claims/contract` writes assembly/index.ts, assembly/proto.ts, assembly/Upgrade.ts,
// airdrop-claims.proto, airdrop-claims-abi.json and ../src/abi.js from this file, and a test checks they are up to
// date (no protoc download needed to build).
//
// Field types: string, bytes, address (bytes shown as a Koinos address), uint32, uint64, bool,
// msg:<name> (one message), list:<name> (repeated message), list:address (repeated address).

export const DIR = 'tools/airdrop-claims/contract';
export const TITLE = 'Koinos Tools airdrop claims (koinos-tools-airdrop-claims/6)';
export const PACKAGE = 'claims';
export const CLASS = 'AirdropClaims';
export const NAME = 'airdrop-claims';
export const ABI_EXPORT = 'CLAIMS_ABI';
// Room for 100 addresses in one add_recipients call (the SDK's default is 1 KB).
export const BUFFER_SIZE = 16384;
// The shared upgrade rule (scripts/contract-upgrade/Upgrade.ts.tmpl): an upgrade wallet set at set up may upload
// new code only after a 2-day public notice; no upgrade wallet = sealed for good.
export const UPGRADEABLE = true;

// [field number, name, type]
export const MESSAGES = {
  empty_object: [],
  boole: [[1, 'value', 'bool']],
  uint64: [[1, 'value', 'uint64']],
  contract_info: [
    [1, 'template', 'string'], [2, 'code_locked', 'bool'], [3, 'next_id', 'uint64'],
    [4, 'max_recipients_per_call', 'uint32'], [5, 'min_expiry_ms', 'uint64'], [6, 'max_expiry_ms', 'uint64'],
    [7, 'max_claims', 'uint32'], [8, 'max_rate_ppm', 'uint32'],
    // the set-up proof (AB-125): the transaction that uploaded the code and called initialize, and its height
    [9, 'setup_transaction', 'bytes'], [10, 'setup_height', 'uint64'],
  ],
  setup_info: [[1, 'setup_transaction', 'bytes'], [2, 'setup_height', 'uint64']],
  // the transaction inside an action right now (see txId in AirdropClaims.ts)
  busy_lock: [[1, 'transaction', 'bytes']],
  // status: 0 = being filled (only the creator sees it as a draft), 1 = open for claims, 2 = cancelled (refunded)
  // mode: 0 = a fixed list of addresses and amounts; 1 = first come, shrinking: max_claims claims, the first gets
  //   first_amount and each one after gets about the same step less, the last the least, adding up to total exactly;
  //   2 = first come, a share: each claim gets rate_ppm millionths of what is left (max_claims 0 = no limit).
  // Modes 1 and 2: any wallet claims once, for itself, signing directly; eligible_token set = only wallets holding
  //   at least min_holding of that token may claim.
  campaign: [
    [1, 'id', 'uint64'], [2, 'creator', 'address'], [3, 'token', 'address'], [4, 'title', 'string'],
    [5, 'total', 'uint64'], [6, 'assigned', 'uint64'], [7, 'claimed', 'uint64'], [8, 'burned', 'uint64'],
    [9, 'recipients', 'uint32'], [10, 'claims', 'uint32'], [11, 'expires', 'uint64'], [12, 'status', 'uint32'],
    [13, 'created', 'uint64'], [14, 'opened', 'uint64'],
    [15, 'mode', 'uint32'], [16, 'first_amount', 'uint64'], [17, 'max_claims', 'uint32'], [18, 'rate_ppm', 'uint32'],
    [19, 'eligible_token', 'address'], [20, 'min_holding', 'uint64'], [21, 'opened_tx', 'bytes'],
  ],
  // expected_id: the number this airdrop must get (get_info.next_id), so a plan can never add to another one.
  // mode, first_amount, max_claims, rate_ppm, eligible_token, min_holding: as in campaign (all 0 or empty for a list).
  create_args: [
    [1, 'creator', 'address'], [2, 'token', 'address'], [3, 'total', 'uint64'], [4, 'expires', 'uint64'], [5, 'title', 'string'], [6, 'expected_id', 'uint64'],
    [7, 'mode', 'uint32'], [8, 'first_amount', 'uint64'], [9, 'max_claims', 'uint32'], [10, 'rate_ppm', 'uint32'],
    [11, 'eligible_token', 'address'], [12, 'min_holding', 'uint64'],
  ],
  recipient: [[1, 'address', 'address'], [2, 'amount', 'uint64']],
  add_recipients_args: [[1, 'id', 'uint64'], [2, 'recipients', 'list:recipient']],
  id_args: [[1, 'id', 'uint64']],
  // min_amount (first come only, 0 = any): refuse if the claim would get less (someone else claimed first).
  claim_args: [[1, 'id', 'uint64'], [2, 'address', 'address'], [3, 'min_amount', 'uint64']],
  // amount stays after a claim (claimed = true), so a person can see what they got.
  claim_entry: [[1, 'amount', 'uint64'], [2, 'claimed', 'bool']],
  // In a first-come airdrop (mode 1 or 2) an address that has not claimed sees the NEXT claim's amount (0 = none left).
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
  // upgrader: the separate upgrade wallet, or empty to seal the code for good
  initialize_args: [[1, 'upgrader', 'address']],
  // events
  recipients_event: [[1, 'id', 'uint64'], [2, 'recipients', 'list:recipient']],
  claimed_event: [[1, 'id', 'uint64'], [2, 'address', 'address'], [3, 'amount', 'uint64'], [4, 'token', 'address']],
  burned_event: [[1, 'id', 'uint64'], [2, 'amount', 'uint64'], [3, 'token', 'address']],
};

// Entry point = the first 4 bytes of sha256(method name).
// [name, argument, return, read only, description]
export const METHODS = [
  ['get_info', 'empty_object', 'contract_info', true, 'Template name, whether the contract key is locked out (all three authorizes on), and the limits'],
  ['get_campaign', 'id_args', 'campaign', true, 'One airdrop: token, totals, expiry and status'],
  ['get_campaigns', 'get_campaigns_args', 'campaign_list', true, 'Airdrops in order, after an id (0 = from the start)'],
  ['get_claim', 'claim_args', 'claim_info', true, 'What one address can claim from one airdrop'],
  ['get_claims', 'get_claims_args', 'claim_list', true, 'Every airdrop an address is in, after an airdrop id (0 = from the start)'],
  ['initialize', 'initialize_args', 'empty_object', false, 'Once, in the upload transaction: refuses an address that holds data from other code, records the set-up (AB-125) and the upgrade wallet (none = sealed for good)'],
  ['create', 'create_args', 'uint64', false, 'Start an airdrop with tokens already sent to this contract in the same transaction'],
  ['add_recipients', 'add_recipients_args', 'empty_object', false, 'Creator: add addresses and amounts (before it opens)'],
  ['open', 'id_args', 'empty_object', false, 'Creator: open it for claims once every token is given to someone (no changes after this)'],
  ['cancel', 'id_args', 'empty_object', false, 'Creator: cancel before it opens; every token goes back to the creator'],
  ['claim', 'claim_args', 'empty_object', false, 'Send an address its tokens (list: anyone can pay for it, the tokens only go to that address; first come: the address itself, once)'],
  ['burn_expired', 'id_args', 'empty_object', false, 'After the end date (or once a first-come airdrop has no claims left): burn what is left with the token\'s own burn (anyone can call)'],
];

export const EVENTS = {
  'airdrop_claims.created': 'campaign',
  'airdrop_claims.recipients_added': 'recipients_event',
  'airdrop_claims.opened': 'campaign',
  'airdrop_claims.cancelled': 'campaign',
  'airdrop_claims.claimed': 'claimed_event',
  'airdrop_claims.burned': 'burned_event',
};
