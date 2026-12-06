// Shared test helpers: KCS-4 transfer arguments and history entries, the way a node returns them.
import { argsBase64, encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addressBytes } from '../../upgrade-transparency/src/upgrades.js';
import { KOIN, memoFor } from '../src/request.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

export const SAM = addressFrom('pay-sam');
export const JO = addressFrom('pay-jo');
export const ID = 'AbCdEfGh1234';
const E8 = 100000000n;
const enc = (t) => new TextEncoder().encode(t);

export async function transferArgs(from, to, value, memo) {
  const fields = [[1, await addressBytes(from)], [2, await addressBytes(to)], [3, BigInt(value)]];
  if (memo !== undefined && memo !== null) fields.push([4, enc(memo)]);
  return argsBase64(encodeMessage(fields));
}
const eventData = async (from, to, value) => argsBase64(encodeMessage([[1, await addressBytes(from)], [2, await addressBytes(to)], [3, BigInt(value)]]));

/** A history entry: one transfer call with its event (arrived may be less, like a taxed token). */
export async function payEntry(seq, { token = KOIN, from = JO, to = SAM, value = 50n * E8, memo = memoFor(ID), arrived = value, reverted = false, eventName = 'token.transfer_event' } = {}) {
  return {
    seq_num: String(seq),
    trx: {
      transaction: { id: `0x1220${String(seq).padStart(64, '0')}`, header: { payer: from }, operations: [{ call_contract: { contract_id: token, entry_point: 0x27f576ca, args: await transferArgs(from, to, value, memo) } }] },
      receipt: { reverted, events: reverted ? [] : [{ source: token, name: eventName, data: await eventData(from, to, arrived), impacted: [to, from] }] },
    },
  };
}


/** A history entry with several transfer calls and events in one transaction. args overrides a call's arguments. */
export async function txEntry(seq, { token = KOIN, calls = [], events = [], reverted = false } = {}) {
  const ops = [];
  for (const c of calls) ops.push({ call_contract: { contract_id: token, entry_point: 0x27f576ca, args: c.args ?? await transferArgs(c.from, c.to, c.value, c.memo) } });
  const evs = [];
  for (const e of events) evs.push({ source: e.source ?? token, name: 'token.transfer_event', data: argsBase64(encodeMessage([[1, await addressBytes(e.from)], [2, await addressBytes(e.to)], [3, BigInt(e.value)]])) });
  return { seq_num: String(seq), trx: { transaction: { id: `0x1220${String(seq).padStart(64, '0')}`, header: {}, operations: ops }, receipt: { reverted, events: evs } } };
}
