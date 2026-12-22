import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recheck } from '../src/recheck.js';
import { MAINNET_CHAIN_ID, NOTICE_STANDARD, WATCHLIST_STANDARD } from '../src/upgrades.js';
import { KOIN, SHA_A, SHA_B, TOKEN, VHP, fakeNode, transferEntry, uploadEntry } from './helpers.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';

const OFF = { call: false, transaction: false, upload: false };
const ON = { call: true, transaction: true, upload: true };
const list = () => ({
  standard: WATCHLIST_STANDARD, network: 'mainnet', chainId: MAINNET_CHAIN_ID, updated: '2026-12-05',
  contracts: [
    { address: KOIN, name: 'KOIN token', group: 'system', systemName: 'koin', known: { codeSha256: SHA_A, system: true, flags: ON, checked: '2026-12-05' } },
    { address: TOKEN, name: 'KOINDX token', group: 'token', known: { codeSha256: SHA_B, system: false, flags: OFF, checked: '2026-12-05' } },
  ],
});
const notices = (extra = {}) => ({
  standard: NOTICE_STANDARD, network: 'mainnet', chainId: MAINNET_CHAIN_ID, updated: '2026-12-05',
  notices: [{ id: 'xx', kind: 'upgrade', name: 'X', project: 'P', summary: 'S', contract: TOKEN, status: 'announced', announced: '2026-12-05',
    notBefore: '2026-12-05T06:00Z', from: { codeSha256: SHA_B }, to: { codeSha256: SHA_A }, links: { announcement: 'https://example.com/x' }, ...extra }],
});
const chain = (extra = {}) => fakeNode({
  contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: SHA_B, flags: OFF } },
  names: { koin: KOIN },
  ...extra,
});
const quiet = () => {};

test('recheck passes when everything is as recorded, and reports where notices stand', async () => {
  const node = chain();
  const r = await recheck({ list: list(), notices: notices(), nodes: ['https://n.example'], options: { fetchFn: node.fetchFn }, log: quiet });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
  assert.ok(r.notes.some((n) => /notice xx: Announced/.test(n)));
  assert.ok(r.notes.some((n) => /only 6 hours of notice/.test(n)), r.notes.join('\n'));
  // Only read calls were made.
  assert.ok(node.calls.every((c) => /^(chain\.get_chain_id|chain\.invoke_system_call)$/.test(c.method)));
});

test('recheck catches a code change, a moved system name, a new system contract and an unexpected upload', async () => {
  const node = chain({
    contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: 'c'.repeat(64), flags: { ...OFF, upload: true } } },
    names: { koin: VHP, governance: VHP },
  });
  const r = await recheck({ list: list(), notices: notices(), nodes: ['https://n.example'], options: { fetchFn: node.fetchFn }, log: quiet });
  const all = r.problems.join('\n');
  assert.match(all, /system name "koin" now points to 12Y5/);
  assert.match(all, /KOINDX token .*: code changed/);
  assert.match(all, /authorizes_upload_contract turned on/);
  assert.match(all, /system contract "governance" is at 12Y5.*not on the watch list/);
  assert.match(all, /notice xx: Warning/);
  assert.deepEqual(r.updates.map((u) => [u.address, u.known.codeSha256]), [[TOKEN, 'c'.repeat(64)]]);
});

test('recheck: nothing recorded, a node that fails, a bad file and a wrong chain', async (t) => {
  skipWaits(t);
  const fresh = list();
  fresh.contracts[1].known = null;
  const r = await recheck({ list: fresh, nodes: ['https://n.example'], options: { fetchFn: chain().fetchFn }, log: quiet });
  assert.match(r.problems.join(), /nothing recorded yet/);
  assert.equal(r.updates[0].known.codeSha256, SHA_B);
  const broken = chain({ fail: { 'chain.invoke_system_call': 'down' } });
  const b = await recheck({ list: list(), nodes: ['https://n.example'], options: { fetchFn: broken.fetchFn }, log: quiet });
  assert.match(b.problems.join(), /could not read its code and permissions \(the node said: down\)/);
  const bad = await recheck({ list: { ...list(), contracts: [] }, nodes: ['https://n.example'], log: quiet });
  assert.match(bad.problems.join(), /non-empty/);
  const other = fakeNode({ chainId: 'other' });
  await assert.rejects(recheck({ list: list(), nodes: ['https://n.example'], options: { fetchFn: other.fetchFn }, log: quiet }), /no node/);
});

test('recheck: a contract that updates often reports new code as a note, but a permission change as a problem', async () => {
  const often = list();
  often.contracts[1] = { ...often.contracts[1], group: 'app', updatesOften: true, changes: 'https://github.com/example/app/commits/main' };
  const newCode = chain({ contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: 'c'.repeat(64), flags: OFF } } });
  const a = await recheck({ list: often, nodes: ['https://n.example'], options: { fetchFn: newCode.fetchFn }, log: quiet });
  assert.deepEqual(a.problems, []);
  assert.ok(a.notes.some((n) => /code changed.*\(it updates often\)/.test(n)), a.notes.join('\n'));
  assert.equal(a.updates.length, 1);
  const newRule = chain({ contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: 'c'.repeat(64), flags: { ...OFF, upload: true } } } });
  const b = await recheck({ list: often, nodes: ['https://n.example'], options: { fetchFn: newRule.fetchFn }, log: quiet });
  assert.deepEqual(b.problems.length, 1);
  assert.match(b.problems[0], /authorizes_upload_contract turned on/);
});

test('a changed contract says who uploaded the new code, when, with which flags, and what else ran', async () => {
  const code = new TextEncoder().encode('new code');
  const { sha256Hex } = await import('../src/upgrades.js');
  const sha = await sha256Hex(code);
  const up = uploadEntry(7, TOKEN, code, { flags: { call: true, transaction: true }, id: '0xup' });
  const node = chain({
    contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: sha, flags: { call: true, transaction: true, upload: false } } },
    history: { [TOKEN]: [transferEntry(8), up, transferEntry(3)] },
    txs: { '0xup': { block: '0xb1', height: 1234, time: Date.parse('2026-12-08T10:00:00Z'), transaction: {
      header: { payer: '1PayerAddressxxxxxxxxxxxxxxxxxxxxx' }, signatures: ['a', 'b'],
      operations: [{ upload_contract: { contract_id: TOKEN } }, { call_contract: { contract_id: TOKEN, entry_point: 42 } }] } } },
  });
  const r = await recheck({ list: list(), nodes: ['https://node.test'], options: { fetchFn: node.fetchFn, retries: 0 }, log: quiet });
  assert.equal(r.ok, false);
  const line = r.notes.find((n) => n.includes('upload 0xup'));
  assert.ok(line, r.notes.join('\n'));
  assert.match(line, /block 1234 \(2026-12-08T10:00:00\.000Z\)/);
  assert.match(line, /flags on: call, transaction;/);
  assert.match(line, /paid by 1PayerAddressx+, 2 signature\(s\), operations: upload 1DdER\w+; call 1DdER\w+ entry 42/);
});

test('when the uploads cannot be read, the change is still reported with a plain note', async (t) => {
  skipWaits(t);
  const node = chain({
    contracts: { [KOIN]: { codeSha256: SHA_A, system: true, flags: ON }, [TOKEN]: { codeSha256: SHA_A, flags: OFF } },
    fail: { 'account_history.get_account_history': 'plugin not enabled' },
  });
  const r = await recheck({ list: list(), nodes: ['https://node.test'], options: { fetchFn: node.fetchFn, retries: 0 }, log: quiet });
  assert.ok(r.problems.some((p) => /code changed/.test(p)));
  assert.ok(r.notes.some((n) => /could not read its uploads \(.*plugin not enabled/.test(n)), r.notes.join('\n'));
});
