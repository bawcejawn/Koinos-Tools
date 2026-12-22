// Counts a token-weighted question again, from what every voter holds now. Only reads: nothing is signed or sent.
// The poll contract reads a wallet's balance when it votes, so tokens passed on after a vote can count twice until
// each wallet is recounted. This finds every voter in the poll's own history, checks the list against the totals on
// the chain, and adds up today's balances.

import { base58Encode, base64urlToBytes, addressBytes, bytesField, concatBytes, readFields, uint64Field } from '../../kit/src/chain-read.js';
import { formatAmount } from '../../escrow/src/escrow.js';
import { ENTRY } from './abi.js';

const NAMES = Object.freeze({ 1: 'up', 2: 'down' });
export const LIMITS = Object.freeze({ page: 100, entries: 10_000, voters: 1_000 });

/** The votes on one question in a list of history entries: [{ seq, voter, choice (0, 1 or 2) }], newest first. */
export function votesIn(values, poll, itemId) {
  const out = [];
  for (const v of values ?? []) {
    const receipt = v?.trx?.receipt;
    if (!receipt || receipt.reverted) continue;
    const events = (receipt.events ?? []).filter((e) => e?.source === poll && e?.name === 'polls.vote_event');
    // the last event of a transaction is the newest
    for (const e of events.reverse()) {
      let f;
      try { f = readFields(base64urlToBytes(e.data)); } catch { continue; }
      const voter = f[2]?.[0];
      if ((f[1]?.[0] ?? 0n) !== BigInt(itemId) || !(voter instanceof Uint8Array) || voter.length !== 25) continue;
      out.push({ seq: Number(v.seq_num ?? 0), voter: base58Encode(voter), choice: Number(f[3]?.[0] ?? 0n) });
    }
  }
  return out.sort((a, b) => b.seq - a.seq);
}

/**
 * reader: createReader from the kit. readItem: () => the question as the chain has it now.
 * -> { up, down, voters, recorded: { up, down }, changed: [{ voter, choice, was, now }] }, or throws in plain words when
 * it can't be sure it found every vote, or when tokens moved while it was reading.
 */
export async function countAgain({ reader, poll, readItem, limits = LIMITS, onStep = () => {} }) {
  const item = await readItem();
  if (item.mode !== 1) throw new Error('Only questions that count a token need a recount.');
  if (item.voters > limits.voters) throw new Error(`More than ${limits.voters} wallets voted: too many to recount on this page.`);
  // Newest first, so the first vote seen for a wallet is its last one.
  const last = new Map();
  let next = null;
  let read = 0;
  let ended = false;
  const active = () => [...last.values()].filter((c) => c !== 0).length;
  while (active() < item.voters && read < limits.entries) {
    onStep(`Finding the voters: ${active()} of ${item.voters}…`);
    const params = { address: poll, limit: limits.page, ascending: false, irreversible: false };
    if (next !== null) params.seq_num = String(next - 1);
    const values = (await reader.call('account_history.get_account_history', params))?.values ?? [];
    if (!values.length) { ended = true; break; }
    for (const v of votesIn(values, poll, item.id)) if (!last.has(v.voter)) last.set(v.voter, v.choice);
    read += values.length;
    const lowest = Math.min(...values.map((v) => Number(v?.seq_num ?? 0)));
    if (lowest === 0 || (next !== null && lowest >= next)) { ended = true; break; }
    next = lowest;
  }
  if (active() < item.voters && !ended) {
    throw new Error(`This poll has a very long history, and some votes on this question are older than the newest ${limits.entries} entries this page reads. It can't count everyone, so there is no recount to show.`);
  }
  const voters = [...last].filter(([, c]) => c !== 0).map(([voter]) => voter);
  let done = 0;
  const rows = await Promise.all(voters.map(async (voter) => {
    const who = bytesField(2, await addressBytes(voter));
    const vote = readFields(await reader.readContract(poll, ENTRY.get_vote, concatBytes(uint64Field(1, item.id), who)));
    const now = await reader.balanceOf(item.token, voter);
    done += 1;
    onStep(`Reading balances: ${done} of ${voters.length}…`);
    return { voter, choice: NAMES[Number(vote[1]?.[0] ?? 0n)] ?? 'none', was: vote[2]?.[0] ?? 0n, now };
  }));
  const sum = (choice, field) => rows.filter((r) => r.choice === choice).reduce((n, r) => n + r[field], 0n);
  // Balances are read one after another, so tokens passed on meanwhile could show in two wallets. Read them all again:
  // the count stands only when nothing moved.
  onStep('Checking that nothing moved meanwhile…');
  const again = await Promise.all(rows.map((r) => reader.balanceOf(item.token, r.voter)));
  if (rows.some((r, i) => r.now !== again[i])) throw new Error('Tokens moved between voters while this page was counting, so there is no recount to show. Try again in a minute.');
  const after = await readItem();
  // The votes found must add up to exactly what the contract has, or one was missed or cast meanwhile.
  if (rows.length !== after.voters || rows.some((r) => r.choice === 'none') || sum('up', 'was') !== after.up || sum('down', 'was') !== after.down) {
    throw new Error('Not every vote was found, or someone voted while this page was counting, so there is no recount to show. Try again in a minute.');
  }
  return {
    up: sum('up', 'now'), down: sum('down', 'now'), voters: rows.filter((r) => r.now > 0n).length,
    recorded: { up: after.up, down: after.down, voters: after.voters },
    changed: rows.filter((r) => r.now !== r.was),
  };
}

/**
 * The recount in plain words: { same, lines, amount }. meta: the token's { symbol, decimals }, or nothing when it can't be
 * read. shown: the question as the page shows it, { up, down, voters }: votes may have come in since.
 */
export function describeRecount(r, meta, shown) {
  const symbol = String(meta?.symbol ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 12);
  const amount = (v) => (meta ? `${formatAmount(v, meta.decimals)} ${symbol}` : `${v} base units`);
  const lead = (a, b) => (a > b ? 'thumbs up is ahead' : a < b ? 'thumbs down is ahead' : 'it is a tie');
  const moved = shown.up !== r.recorded.up || shown.down !== r.recorded.down || shown.voters !== r.recorded.voters;
  const same = !moved && r.changed.length === 0;
  const lines = [`Counted again just now: 👍 ${amount(r.up)}, 👎 ${amount(r.down)}, so ${lead(r.up, r.down)}. ${r.voters} wallet${r.voters === 1 ? '' : 's'} still hold${r.voters === 1 ? 's' : ''} the token.`];
  if (same) lines.push('Every voter still holds what was counted, so the total above was right when this page counted. It can change with the next vote or transfer.');
  else {
    const n = r.changed.length;
    if (moved) lines.push('Votes changed since this question was shown.');
    if (n > 0) lines.push(`${n} vote${n === 1 ? ' is' : 's are'} out of date.`);
    lines.push(`Go by this count, not the total above${lead(r.up, r.down) !== lead(shown.up, shown.down) ? ': the outcome is different' : ''}.`);
  }
  return { same, lines, amount };
}
