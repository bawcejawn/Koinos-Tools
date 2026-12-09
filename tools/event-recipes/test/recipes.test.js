// The recipes against a stand-in node: what each one finds, and what it refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KOIN, READ_METHODS, UNLIMITED, decodeApprove, decodeTransfer, parseSettings, plain, runRecipe, toUnits, watchId } from '../src/recipes.js';
import { approveEvent, burnEvent, fakeChain, mintEvent, randomAddress, transferEvent, txId } from './fakes.js';

const NOW = Date.UTC(2026, 11, 5, 12);
const H = 3600_000;

test('only read methods', () => {
  for (const m of READ_METHODS) assert.doesNotMatch(m, /submit|send|sign|upload/);
});

test('parseSettings checks everything people type', async () => {
  const a = randomAddress();
  await assert.rejects(parseSettings({ recipe: 'nope', address: a }), /recipe must be/);
  await assert.rejects(parseSettings({ recipe: 'activity', address: '1abc' }), /address/);
  // A typo in the last letters fails the checksum.
  const typo = a.slice(0, -1) + (a.at(-1) === 'a' ? 'b' : 'a');
  await assert.rejects(parseSettings({ recipe: 'activity', address: typo }), /address/);
  await assert.rejects(parseSettings({ recipe: 'activity', address: a, hours: '25' }), /hours/);
  await assert.rejects(parseSettings({ recipe: 'activity', address: a, hours: '1.5' }), /hours/);
  await assert.rejects(parseSettings({ recipe: 'producer-quiet', address: a, hours: '5' }), /1 to 4/);
  await assert.rejects(parseSettings({ recipe: 'transfers', address: a, 'min-amount': '5' }), /needs a token/);
  await assert.rejects(parseSettings({ recipe: 'transfers', address: a, direction: 'sideways' }), /direction/);
  await assert.rejects(parseSettings({ recipe: 'balance-below', address: a, below: '0' }), /below/);
  await assert.rejects(parseSettings({ recipe: 'mana-below', address: a, below: '1e5' }), /below/);
  await assert.rejects(parseSettings({ recipe: 'code-changed', address: a, 'code-sha256': 'abc' }), /64-letter/);
  await assert.rejects(parseSettings({ recipe: 'activity', address: a, node: 'http://evil.example' }), /https/);
  const s = await parseSettings({ recipe: 'balance-below', address: a, below: '2.5', hours: '99' });
  assert.deepEqual(s, { recipe: 'balance-below', node: 'https://api.koinos.io', address: a, token: KOIN, below: '2.5' });
  assert.equal((await parseSettings({ recipe: 'activity', address: a })).hours, 2);
  assert.equal((await parseSettings({ recipe: 'code-changed', address: a, 'code-sha256': 'AB'.repeat(32) })).codeSha256, 'ab'.repeat(32));
  assert.notEqual(watchId(await parseSettings({ recipe: 'mana-below', address: a, below: '1' })), watchId(await parseSettings({ recipe: 'mana-below', address: a, below: '2' })));
});

test('toUnits is exact, plain() leaves no Markdown or mentions', () => {
  assert.equal(toUnits('2.5', 8), 250000000n);
  assert.equal(toUnits('10', 0), 10n);
  assert.equal(toUnits('0.00000001', 8), 1n);
  assert.throws(() => toUnits('0.123', 2), /more than 2 decimals/);
  assert.equal(plain('@bawcejawn [click](https://x) <img>`\nhi'), 'bawcejawn clickhttpsx imghi');
  assert.equal(plain(''), '?');
  assert.equal(plain('a'.repeat(100)).length, 40);
});

test('decodeTransfer reads KCS transfer events, mints and burns', () => {
  const [t, a, b] = [randomAddress(), randomAddress(), randomAddress()];
  assert.deepEqual(decodeTransfer(transferEvent(t, a, b, 123n)), { from: a, to: b, value: 123n });
  assert.deepEqual(decodeTransfer(transferEvent(t, null, b, 5n)), { from: null, to: b, value: 5n });
  assert.deepEqual(decodeTransfer(mintEvent(t, b, 9n)), { from: null, to: b, value: 9n });
  assert.deepEqual(decodeTransfer(burnEvent(t, a, 4n)), { from: a, to: null, value: 4n });
  assert.equal(decodeTransfer({ name: 'token.approve_event', data: '' }), null);
  assert.equal(decodeTransfer({ name: 'x.transfer_event', data: '!!!' }), null);
});

function wallet() {
  const me = randomAddress();
  const other = randomAddress();
  const koin = KOIN;
  const tkn = randomAddress();
  const ids = [txId(), txId(), txId(), txId(), txId()];
  const chain = fakeChain({
    now: NOW,
    tokens: { [koin]: { symbol: 'KOIN', decimals: 8, balances: { [me]: 150000000n } }, [tkn]: { symbol: '@evil[x](y)', decimals: 2 } },
    history: {
      [me]: [
        { id: ids[0], time: NOW - 5 * H, events: [transferEvent(koin, other, me, 100000000000n)] }, // too old
        { id: ids[1], time: NOW - 90 * 60_000, events: [transferEvent(koin, other, me, 2500000000n)] }, // 25 KOIN in
        { id: ids[2], time: NOW - 60 * 60_000, events: [transferEvent(tkn, me, other, 700n)] }, // 7 TKN out
        { id: ids[3], time: NOW - 30 * 60_000, events: [{ source: other, name: 'game.played_event', data: '' }] },
        { id: ids[4], time: NOW - 10 * 60_000, events: [transferEvent(koin, other, me, 999n)], reverted: true },
      ],
    },
    rc: { [me]: 500000000n },
    code: { [other]: 'cd'.repeat(32) },
  });
  return { me, other, koin, tkn, ids, chain };
}

test('activity: every transaction in the window, newest first, described in plain words', async () => {
  const w = wallet();
  const s = await parseSettings({ recipe: 'activity', address: w.me });
  const r = await runRecipe(s, { now: NOW, options: { fetchFn: w.chain.fetchFn } });
  assert.equal(r.kind, 'events');
  assert.deepEqual(r.findings.map((f) => f.key), [w.ids[4], w.ids[3], w.ids[2], w.ids[1]]);
  assert.match(r.findings[3].lines[0], new RegExp(`^Received 25 KOIN from ${w.other}$`));
  assert.match(r.findings[2].lines[0], /^Sent 7 evilxy to /);
  assert.match(r.findings[1].lines[0], /^Event game.played_event from contract /);
  assert.match(r.findings[0].lines[0], /reverted/);
  assert.match(r.findings[0].link, /^https:\/\/koinosscan\.com\/tx\/0x1220/);
});

test('transfers: direction, token and smallest amount filters', async () => {
  const w = wallet();
  const run = async (extra) => runRecipe(await parseSettings({ recipe: 'transfers', address: w.me, ...extra }), { now: NOW, options: { fetchFn: w.chain.fetchFn } });
  assert.deepEqual((await run({})).findings.map((f) => f.title), ['Sent 7 evilxy', 'Received 25 KOIN']);
  assert.deepEqual((await run({ direction: 'in' })).findings.map((f) => f.title), ['Received 25 KOIN']);
  assert.deepEqual((await run({ direction: 'out' })).findings.map((f) => f.key), [`${w.ids[2]}:0`]);
  assert.deepEqual((await run({ token: w.koin, 'min-amount': '25' })).findings.length, 1);
  assert.deepEqual((await run({ token: w.koin, 'min-amount': '25.00000001' })).findings.length, 0);
  assert.deepEqual((await run({ hours: '24' })).findings.length, 3);
});

test('code-changed: same code is quiet, other code or no code alerts', async () => {
  const w = wallet();
  const run = async (sha, address = w.other) => runRecipe(await parseSettings({ recipe: 'code-changed', address, 'code-sha256': sha }), { options: { fetchFn: w.chain.fetchFn } });
  assert.deepEqual((await run('cd'.repeat(32))).findings, []);
  const changed = await run('ab'.repeat(32));
  assert.equal(changed.findings[0].key, `code:${'cd'.repeat(32)}`);
  assert.equal((await run('cd'.repeat(32), w.me)).findings[0].key, 'code:none');
});

test('balance-below and mana-below', async () => {
  const w = wallet();
  const run = async (raw) => runRecipe(await parseSettings({ address: w.me, ...raw }), { options: { fetchFn: w.chain.fetchFn } });
  assert.deepEqual((await run({ recipe: 'balance-below', below: '1.5' })).findings, []);
  const low = await run({ recipe: 'balance-below', below: '1.50000001' });
  assert.equal(low.findings[0].title, 'Balance is low: 1.5 KOIN');
  assert.deepEqual((await run({ recipe: 'mana-below', below: '5' })).findings, []);
  assert.equal((await run({ recipe: 'mana-below', below: '6' })).findings[0].title, 'Mana is low: 5 Mana');
});

test('producer-quiet: alerts only when the producer made no block in the window', async () => {
  const p = randomAddress();
  const other = randomAddress();
  const blocks = Array.from({ length: 3000 }, () => other);
  const quiet = fakeChain({ blocks: [p, ...blocks] }); // its only block is older than 2 h (2400 blocks)
  const s = await parseSettings({ recipe: 'producer-quiet', address: p, hours: '2' });
  const r = await runRecipe(s, { options: { fetchFn: quiet.fetchFn } });
  assert.equal(r.findings[0].key, 'quiet');
  assert.match(r.findings[0].lines[0], /last 2400 blocks/);
  blocks[2900] = p;
  const busy = fakeChain({ blocks });
  assert.deepEqual((await runRecipe(s, { options: { fetchFn: busy.fetchFn } })).findings, []);
});

test('a node that cannot say when a transaction happened still gives its transactions', async () => {
  const w = wallet();
  const noStore = async (url, init) => (JSON.parse(init.body).method === 'transaction_store.get_transactions_by_id'
    ? { ok: true, status: 200, json: async () => ({ error: { message: 'An internal server error has occurred' } }) }
    : w.chain.fetchFn(url, init));
  const r = await runRecipe(await parseSettings({ recipe: 'activity', address: w.me }), { now: NOW, options: { fetchFn: noStore } });
  assert.equal(r.findings.length, 5);
  assert.match(r.findings[0].title, /time unknown/);
});

test('approvals (item 75): new approvals this address gave, not cancels, not ones others gave it', async () => {
  const me = randomAddress();
  const app = randomAddress();
  const stranger = randomAddress();
  const tkn = randomAddress();
  const ids = [txId(), txId(), txId(), txId(), txId(), txId()];
  const chain = fakeChain({
    now: NOW,
    tokens: { [KOIN]: { symbol: 'KOIN', decimals: 8 }, [tkn]: { symbol: 'TKN', decimals: 2 } },
    history: {
      [me]: [
        { id: ids[0], time: NOW - 5 * H, events: [approveEvent(KOIN, me, app, 5n)] }, // too old
        { id: ids[1], time: NOW - 90 * 60_000, events: [approveEvent(KOIN, me, app, UNLIMITED)] },
        { id: ids[2], time: NOW - 60 * 60_000, events: [approveEvent(tkn, me, app, 1234n)] },
        { id: ids[3], time: NOW - 50 * 60_000, events: [approveEvent(KOIN, me, app, 0n)] }, // a cancel
        { id: ids[4], time: NOW - 40 * 60_000, events: [approveEvent(KOIN, stranger, me, 9n)] }, // someone approved ME
        { id: ids[5], time: NOW - 30 * 60_000, events: [approveEvent(KOIN, me, stranger, 7n)], reverted: true },
      ],
    },
  });
  const run = async (extra = {}) => runRecipe(await parseSettings({ recipe: 'approvals', address: me, ...extra }), { now: NOW, options: { fetchFn: chain.fetchFn } });
  const all = await run();
  assert.equal(all.kind, 'events');
  assert.deepEqual(all.findings.map((f) => f.key), [`${ids[2]}:0`, `${ids[1]}:0`]);
  assert.match(all.findings[1].title, /New approval: .* may spend your KOIN/);
  assert.match(all.findings[1].lines[0], new RegExp(`Spender ${app} may now move all of your KOIN \\(no limit\\)`));
  assert.match(all.findings[0].lines[0], /up to 12\.34 TKN/);
  assert.ok(all.findings[0].lines.some((l) => l === `Not you, or no longer needed? Cancel it: https://bawcejawn.github.io/Koinos-Tools/allowances/?address=${me}`));
  assert.match(all.findings[0].link, /^https:\/\/koinosscan\.com\/tx\//);
  assert.deepEqual((await run({ token: tkn })).findings.length, 1);
  assert.deepEqual((await run({ hours: '24' })).findings.length, 3);
});

test('decodeApprove: only approve events, with both addresses', () => {
  const a = randomAddress();
  const b = randomAddress();
  assert.deepEqual(decodeApprove(approveEvent(KOIN, a, b, 5n)), { owner: a, spender: b, value: 5n });
  assert.equal(decodeApprove(transferEvent(KOIN, a, b, 5n)), null);
  assert.equal(decodeApprove({ name: 'token.approve_event', data: '' }), null);
  assert.equal(decodeApprove({ name: 'token.approve_event', data: '!!!' }), null);
  assert.equal(decodeApprove(null), null);
});
