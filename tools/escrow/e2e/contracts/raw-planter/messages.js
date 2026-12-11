// TEST ONLY (from audit AB-125): code uploaded to an account BEFORE a shared template (DAO voting, airdrop claims, gift
// links), which writes any bytes into any of the address's storage spaces. Storage survives the next upload, so this
// is how someone would plant fake records. The templates' initialize must refuse such an address, and the pages must
// not trust a copy without the set-up proof. authorize: the address's own signature (so the template can be uploaded
// over it). Never deploy anywhere but a local test chain.
export const DIR = 'tools/escrow/e2e/contracts/raw-planter';
export const TITLE = 'test: plants raw records in any storage space';
export const PACKAGE = 'raw_planter';
export const CLASS = 'RawPlanter';
export const NAME = 'raw-planter';
export const ABI_EXPORT = 'RAW_PLANTER_ABI';
export const ABI_FILE = 'abi.js';
export const MESSAGES = {
  empty_object: [],
  plant_args: [[1, 'space', 'uint32'], [2, 'key', 'bytes'], [3, 'value', 'bytes']],
};
export const METHODS = [
  ['plant', 'plant_args', 'empty_object', false, 'Write `value` under `key` in storage space `space` of this address'],
];
export const EVENTS = {};
