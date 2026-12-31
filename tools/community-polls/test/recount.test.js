// Counting a token question again: every voter found once, today's balances, and a refusal when a vote is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base58Encode, bytesField, bytesToBase64url, concatBytes, uint64Field } from '../../kit/src/chain-read.js';
import { countAgain, describeRecount, votesIn } from '../src/recount.js';

// A made-up address with a right checksum.
const sha = (b) => createHash('sha256').update(b).digest();
const [POLL, TOKEN, ANN, BEN, CAT] = [1, 2, 3, 4, 5].map((n) => {
  const body = Uint8Array.from([0, ...new Uint8Array(20).fill(n)]);
  const bytes = Uint8Array.from([...body, ...sha(sha(body)).subarray(0, 4)]);
  return { bytes, text: base58Encode(bytes) };
});

const event = async (item, voter, choice, { source = POLL.text, name = 'polls.vote_event' } = {}) => ({
  source, name, data: bytesToBase64url(concatBytes(uint64Field(1, item), bytesField(2, voter.bytes), uint64Field(3, choice))),
});
const entry = (seq, events, reverted) => ({ seq_num: String(seq), trx: { transaction: { id: `0x${seq}` }, receipt: { events, ...(reverted ? { reverted } : {}) } } });

// A pretend node: the poll's history, each wallet's recorded vote and each wallet's balance now.
function node({ history, votes, balances, item }) {
  const calls = [];
  return {
    calls,
    item: { id: 2n, mode: 1, token: TOKEN.text, ...item },
    reader: {
      async call(method, params) {
        calls.push(method);
        const top = params.seq_num === undefined ? Infinity : Number(params.seq_num);
        return { values: history.filter((h) => Number(h.seq_num) <= top).sort((a, b) => b.seq_num - a.seq_num).slice(0, params.limit) };
      },
      async readContract(id, entryPoint, args) {
        const who = base58Encode(args.slice(-25));
        const v = votes[who] ?? { choice: 0, weight: 0n };
        return concatBytes(uint64Field(1, v.choice), uint64Field(2, v.weight));
      },
      balanceOf: async (token, who) => balances[who] ?? 0n,
    },
  };
}
const count = (n, extra) => countAgain({ reader: n.reader, poll: POLL.text, readItem: async () => n.item, ...extra });

test('coins walked through three wallets count once, across pages of history', async () => {
  const n = node({
    history: [
      entry(0, []), entry(1, [await event(2, ANN, 1)]), entry(2, [await event(2, BEN, 1)]), entry(3, [await event(1, CAT, 2)]), entry(4, [await event(2, CAT, 1)]), entry(5, []),
    ],
    votes: { [ANN.text]: { choice: 1, weight: 100n }, [BEN.text]: { choice: 1, weight: 100n }, [CAT.text]: { choice: 1, weight: 100n } },
    balances: { [CAT.text]: 100n },
    item: { up: 300n, down: 0n, voters: 3 },
  });
  const r = await count(n, { limits: { page: 2, entries: 100, voters: 100 } });
  assert.deepEqual([r.up, r.down, r.voters], [100n, 0n, 1]);
  assert.deepEqual(r.changed.map((c) => c.voter).sort(), [ANN.text, BEN.text].sort());
  const words = describeRecount(r, { symbol: 'CLUB', decimals: 0 }, n.item);
  assert.equal(words.same, false);
  assert.match(words.lines.join(' '), /👍 100 CLUB, 👎 0 CLUB.*2 votes are out of date\. Go by this count, not the total above\./);
});

test('only this question and this poll count, a reverted vote never does, and a taken-back vote is left out', async () => {
  const history = [
    entry(1, [await event(2, ANN, 2)]), entry(2, [await event(2, BEN, 1)]), entry(3, [await event(2, BEN, 0)]),
    entry(4, [await event(2, CAT, 1, { source: TOKEN.text })]), entry(5, [await event(2, CAT, 1)], true), entry(6, [await event(9, CAT, 1)]),
    entry(7, [await event(2, ANN, 1), await event(2, ANN, 2)]),
  ];
  assert.deepEqual(votesIn(history, POLL.text, 2n).map((v) => [v.seq, v.voter, v.choice]), [
    [7, ANN.text, 2], [7, ANN.text, 1], [3, BEN.text, 0], [2, BEN.text, 1], [1, ANN.text, 2],
  ]);
  const n = node({ history, votes: { [ANN.text]: { choice: 2, weight: 7n } }, balances: { [ANN.text]: 7n }, item: { up: 0n, down: 7n, voters: 1 } });
  const r = await count(n);
  assert.deepEqual([r.up, r.down, r.changed], [0n, 7n, []]);
  assert.match(describeRecount(r, undefined, n.item).lines.join(' '), /still holds what was counted.*was right when this page counted/);
});

test('a missing vote, a vote cast meanwhile or a one-wallet question gives no number', async () => {
  const base = { history: [entry(1, [await event(2, ANN, 1)])], votes: { [ANN.text]: { choice: 1, weight: 5n } }, balances: { [ANN.text]: 5n } };
  await assert.rejects(count(node({ ...base, item: { up: 9n, down: 0n, voters: 2 } })), /Not every vote was found/);
  await assert.rejects(count(node({ ...base, item: { up: 6n, down: 0n, voters: 1 } })), /Not every vote was found/);
  await assert.rejects(count(node({ ...base, item: { up: 5n, down: 0n, voters: 1, mode: 0 } })), /Only questions that count a token/);
  await assert.rejects(count(node({ ...base, item: { up: 5n, down: 0n, voters: 1001 } })), /too many to recount/);
});

test('says when the recount changes the outcome', () => {
  const r = { up: 5n, down: 8n, voters: 2, recorded: { up: 20n, down: 8n, voters: 2 }, changed: [{ voter: ANN.text, choice: 'up', was: 20n, now: 5n }] };
  assert.match(describeRecount(r, { symbol: 'CLUB', decimals: 0 }, r.recorded).lines.join(' '), /thumbs down is ahead.*1 vote is out of date\. Go by this count, not the total above: the outcome is different\./);
});

test('votes cast since the question was shown: the total on the page is never called right', () => {
  const r = { up: 100n, down: 900n, voters: 2, recorded: { up: 100n, down: 900n, voters: 2 }, changed: [] };
  const words = describeRecount(r, { symbol: 'CLUB', decimals: 0 }, { up: 100n, down: 0n, voters: 1 });
  assert.equal(words.same, false);
  assert.match(words.lines.join(' '), /Votes changed since this question was shown\. Go by this count, not the total above: the outcome is different\./);
  assert.doesNotMatch(words.lines.join(' '), /right/);
});

test('tokens that move between two voters while the page reads give no number', async () => {
  const n = node({
    history: [entry(1, [await event(2, ANN, 1)]), entry(2, [await event(2, BEN, 1)])],
    votes: { [ANN.text]: { choice: 1, weight: 100n }, [BEN.text]: { choice: 1, weight: 100n } }, item: { up: 200n, down: 0n, voters: 2 },
  });
  // 100 coins: whoever is read first holds them, then passes them to the other
  const holders = [];
  n.reader.balanceOf = async (token, who) => { holders.push(who); return holders.length <= 2 || who === holders[1] ? 100n : 0n; };
  await assert.rejects(count(n), /Tokens moved between voters/);
});

test('votes older than the history this page reads: says so, not "try again"', async () => {
  const n = node({ history: [entry(1, [await event(2, ANN, 1)]), ...[2, 3, 4, 5, 6].map((s) => entry(s, []))], votes: {}, balances: {}, item: { up: 5n, down: 0n, voters: 1 } });
  await assert.rejects(count(n, { limits: { page: 2, entries: 4, voters: 10 } }), /very long history/);
});
