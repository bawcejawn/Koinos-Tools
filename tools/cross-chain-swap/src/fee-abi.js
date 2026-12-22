// The ABI of A Few Pools' sealed Koinos lock with a fee (template afp-htlc/1, Carl 2026-12-15), built into this repo
// from Koinos Tools' own lock ABI (never read from the chain: CLAUDE.md, CVE-2026-41242). Its locks are
// koinos-tools-htlc/3's plus:
//   lock field 15   fee: kept for the fee wallet at the claim (the receiver gets amount - fee)
//   info field 4    settings { fee_to, fee_bps (at most 15 = 0.15%), caps [{ token, cap }], tokens (the ones that can
//                   be locked) }, fixed at upload
// The methods this repo calls (get_info, get_lock, lock, claim, claim_to, refund, refund_to) have the same names and
// arguments, so the same entry points (the first 4 bytes of SHA-256 of the name; a test checks).
import { HTLC_ABI } from './abi.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const abi = clone(HTLC_ABI);
const types = abi.koilib_types.nested.htlc.nested;
types.lock.fields.fee = { type: 'uint64', id: 15, options: { jstype: 'JS_STRING' } };
Object.assign(types, {
  fee_cap: {
    fields: {
      token: { type: 'bytes', id: 1, options: { '(btype)': 'ADDRESS' } },
      cap: { type: 'uint64', id: 2, options: { jstype: 'JS_STRING' } },
    },
  },
  fee_settings: {
    fields: {
      fee_to: { type: 'bytes', id: 1, options: { '(btype)': 'ADDRESS' } },
      fee_bps: { type: 'uint32', id: 2 },
      caps: { rule: 'repeated', type: 'fee_cap', id: 3 },
      tokens: { rule: 'repeated', type: 'bytes', id: 4, options: { '(btype)': 'ADDRESS' } },
    },
  },
});
types.info.fields.settings = { type: 'fee_settings', id: 4 };

export const FEE_HTLC_ABI = Object.freeze(abi);
