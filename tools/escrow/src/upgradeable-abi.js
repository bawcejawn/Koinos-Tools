// The ABI of A Few Pools' upgradeable escrow (template afp-escrow/1, designed by Carl 2026-12-15), built into this
// repo from Koinos Tools' own escrow ABI (never read from the chain: CLAUDE.md, CVE-2026-41242). Its deals are
// version 2's, plus an owner, a 24-hour upgrade notice, a pause and a fee taken inside the take. Only what this
// repo's pages read or send is here:
//   deal fields 15-17   fee_give (paid out of give_amount at the take), fee_get (paid by the taker on top of
//                       get_amount), fee_to (where the fees went)
//   take_args 8-9       fee_give, fee_get: the fees the taker reviewed (the escrow refuses a take whose fees differ)
//   info fields 4-5     owner, paused
//   get_owner, get_upgrade, get_take_fees (the fees a take by this taker pays now)
//   get_settings (fee wallet, rate and caps in force, and an announced change), get_open_total (open deals an upload
//   still waits for), get_parked_total and get_parked (deals in a frozen token set aside for the announced upgrade)
//   upgrade_event 5-10  the announced code's sha256, its three authorize flags, the next possible announcement, and
//                       applied (true only in the event sent when that code was uploaded)
// Entry points are the first 4 bytes of SHA-256 of the method name, as for every Koinos Tools contract (a test checks).
import { ESCROW_ABI } from './abi.js';

const ADDR = { '(btype)': 'ADDRESS' };
const U64 = { jstype: 'JS_STRING' };
const clone = (x) => JSON.parse(JSON.stringify(x));

const abi = clone(ESCROW_ABI);
const types = abi.koilib_types.nested.escrow.nested;
Object.assign(types.deal.fields, {
  fee_give: { type: 'uint64', id: 15, options: U64 },
  fee_get: { type: 'uint64', id: 16, options: U64 },
  fee_to: { type: 'bytes', id: 17, options: ADDR },
});
Object.assign(types.take_args.fields, {
  fee_give: { type: 'uint64', id: 8, options: U64 },
  fee_get: { type: 'uint64', id: 9, options: U64 },
});
Object.assign(types.info.fields, {
  owner: { type: 'bytes', id: 4, options: ADDR },
  paused: { type: 'bool', id: 5 },
});
Object.assign(types, {
  address: { fields: { value: { type: 'bytes', id: 1, options: ADDR } } },
  upgrade_event: {
    fields: {
      announced_at: { type: 'uint64', id: 1, options: U64 },
      allowed_from: { type: 'uint64', id: 2, options: U64 },
      allowed_until: { type: 'uint64', id: 3, options: U64 },
      cancelled: { type: 'bool', id: 4 },
      code_sha256: { type: 'bytes', id: 5 },
      authorizes_call_contract: { type: 'bool', id: 6 },
      authorizes_transaction_application: { type: 'bool', id: 7 },
      authorizes_upload_contract: { type: 'bool', id: 8 },
      next_announce_at: { type: 'uint64', id: 9, options: U64 },
      applied: { type: 'bool', id: 10 },
    },
  },
  uint64: { fields: { value: { type: 'uint64', id: 1, options: U64 } } },
  bool_value: { fields: { value: { type: 'bool', id: 1 } } },
  fee_cap: { fields: { token: { type: 'bytes', id: 1, options: { '(btype)': 'CONTRACT_ID' } }, cap: { type: 'uint64', id: 2, options: U64 } } },
  fee_settings: {
    fields: {
      fee_to: { type: 'bytes', id: 1, options: ADDR },
      fee_bps: { type: 'uint32', id: 2 },
      caps: { rule: 'repeated', type: 'fee_cap', id: 3 },
    },
  },
  settings_info: {
    fields: {
      current: { type: 'fee_settings', id: 1 },
      pending: { type: 'fee_settings', id: 2 },
      effective_at: { type: 'uint64', id: 3, options: U64 },
    },
  },
  take_fees_args: { fields: { id: { type: 'uint64', id: 1, options: U64 }, taker: { type: 'bytes', id: 2, options: ADDR } } },
  take_fees: {
    fields: {
      fee_give: { type: 'uint64', id: 1, options: U64 },
      fee_get: { type: 'uint64', id: 2, options: U64 },
      fee_to: { type: 'bytes', id: 3, options: ADDR },
    },
  },
});
const read = (argument, ret, entry, description) => ({ argument, return: ret, description, entry_point: entry, read_only: true, 'entry-point': `0x${entry.toString(16).padStart(8, '0')}`, 'read-only': true });
Object.assign(abi.methods, {
  get_owner: read('escrow.empty_object', 'escrow.address', 0xecabdcbb, 'The owner (who may announce an upgrade)'),
  get_upgrade: read('escrow.empty_object', 'escrow.upgrade_event', 0xec69cae1, 'An announced upgrade (announced_at 0 = none)'),
  get_settings: read('escrow.empty_object', 'escrow.settings_info', 0xf2dddcff, 'The fee settings in force, and an announced change'),
  get_open_total: read('escrow.empty_object', 'escrow.uint64', 0xa4fbd770, 'Open deals an announced upgrade still waits for'),
  get_parked_total: read('escrow.empty_object', 'escrow.uint64', 0x29f6abd7, 'Open deals set aside for the announced upgrade (frozen token)'),
  get_parked: read('escrow.deal_id_args', 'escrow.bool_value', 0x7e33ccf0, 'Is this deal set aside for the announced upgrade?'),
  get_take_fees: read('escrow.take_fees_args', 'escrow.take_fees', 0x6b04d032, 'The fees a take of this deal by this taker pays now'),
});

export const UPGRADEABLE_ESCROW_ABI = Object.freeze(abi);
