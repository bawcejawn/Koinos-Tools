// Asks a Mana Station (a contract that pays other people's Mana) whether it would pay for a call, before the person signs.
// Read only. What a station is, and how to run your own: https://koinos-tools.pages.dev/mana-sponsor/

import { withLimit } from './koinos.js';

// Just the one read function this app needs. Built in: never use an ABI read from the chain in a browser.
const address = { type: 'bytes', options: { '(btype)': 'ADDRESS' } };
const uint64 = { type: 'uint64', options: { jstype: 'JS_STRING' } };
export const WOULD_PAY_ABI = {
  methods: { would_pay: { argument: 'sponsor.check_args', return: 'sponsor.check_result', entry_point: 0xda1fd8f5, read_only: true } },
  koilib_types: { nested: { sponsor: { nested: {
    check_args: { fields: { sender: { ...address, id: 1 }, rc: { ...uint64, id: 2 }, contract: { ...address, id: 3 }, entry_point: { type: 'uint32', id: 4 } } },
    check_result: { fields: { ok: { type: 'bool', id: 1 }, reason: { type: 'string', id: 2 }, left_today: { ...uint64, id: 3 } } },
  } } } },
};

/**
 * { ok: true } when the station would pay for every one of these calls by `from`, else { ok: false, reason }.
 * Never throws: when the station cannot be asked, the person's own Mana pays, as if there were no station.
 */
export async function stationPays({ Contract, provider, station, from, operations, rcLimit }) {
  try {
    const contract = new Contract({ id: station, abi: WOULD_PAY_ABI, provider });
    for (const { call_contract: call } of operations) {
      if (!call) return { ok: false, reason: 'it only pays for contract calls' };
      const { result } = await withLimit(contract.functions.would_pay({ sender: from, rc: rcLimit, contract: call.contract_id, entry_point: call.entry_point }));
      if (!result?.ok) return { ok: false, reason: String(result?.reason || 'it said no').slice(0, 160) };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'it did not answer' };
  }
}
