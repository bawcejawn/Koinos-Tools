import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Serializer, utils } from 'koilib';
import { ProtoError, Reader, Writer, fromBase58, fromBase64, fromHex, toBase58, toBase64url, toHex } from '../src/proto.js';
import {
  ENTRY_POINTS, GOVERNANCE_ADDRESS, MAINNET_PERIODS, READ_METHODS, SUBMIT_PROPOSAL_ENTRY, decodeOperation, decodeProposal, decodeProposalList,
  describeOperation, encodeGetProposals, explain, fingerprint, formatKoin, isProposalId, namesFromWatchlist, normalizeProposalId,
  periods, periodsOf, readFromAny, readGovernance, readProposals, readRecentVotes, rpcCall, shortId, summarize, timeline, voteProgress, voteStats,
} from '../src/governance.js';

const abi = JSON.parse(readFileSync(new URL('../contract/governance.abi', import.meta.url), 'utf8'));
const serializer = new Serializer(abi.types);
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const id = (n) => `0x1220${n.toString(16).padStart(2, '0').repeat(32)}`;
const b64 = (hex) => utils.encodeBase64url(fromHex(hex));

// A proposal_record written by koilib from the official ABI, the way the contract stores it.
const record = (n, extra = {}) => ({
  operations: [{ set_system_contract: { contract_id: KOIN, system_contract: true } }],
  operation_merkle_root: b64(id(n)),
  vote_start_height: '1000',
  vote_tally: '0',
  vote_threshold: '241920',
  status: 0,
  fee: '1234567890',
  ...extra,
});
const encodeList = async (records) => serializer.serialize({ value: records }, 'koinos.contracts.governance.get_proposals_result');

test('proto: base58, hex and base64 round trips', () => {
  const bytes = utils.decodeBase58(KOIN);
  assert.equal(toBase58(bytes), KOIN);
  assert.deepEqual([...fromBase58(KOIN)], [...bytes]);
  assert.equal(toBase58(new Uint8Array([0, 0, 1])), '112');
  assert.equal(toHex(fromHex('0x00ff10')), '0x00ff10');
  assert.equal(toBase64url(new Uint8Array([0x10, 0x14])), 'EBQ=', 'keeps padding: nodes refuse args without it');
  assert.equal(toBase64url(new Uint8Array([0xfb, 0xff])), '-_8=');
  assert.deepEqual([...fromBase64('-_8')], [0xfb, 0xff]);
  assert.deepEqual([...fromBase64('+/8=')], [0xfb, 0xff]);
  assert.throws(() => fromBase64('a'), ProtoError);
  assert.throws(() => fromBase64('<>'), ProtoError);
  assert.throws(() => fromHex('12'), ProtoError);
  assert.throws(() => fromBase58('0OIl'), ProtoError);
});

test('proto: reader refuses broken messages', () => {
  assert.throws(() => new Reader(new Uint8Array([0x80])).varint(), /middle of a number/);
  assert.throws(() => new Reader(new Uint8Array(11).fill(0xff)).varint(), /too long/);
  assert.throws(() => new Reader(new Uint8Array([0x0a, 0x05, 1])).skip(new Reader(new Uint8Array([0x0a])).tag().wire) || new Reader(new Uint8Array([0x05, 1])).bytesField(), /longer than the message/);
  assert.throws(() => new Reader(new Uint8Array([0x03])).skip(3), /unsupported/);
  assert.equal(new Writer().uint64(2, 0).bytes(1, new Uint8Array(0)).finish().length, 0);
  assert.throws(() => new Writer().uint64(1, -1n), /out of range/);
  assert.throws(() => new Writer().uint64(1, 1n << 64n), /out of range/);
});

test('get_proposals arguments match koilib', async () => {
  const mine = encodeGetProposals({ start: id(7), limit: 20 });
  const theirs = await serializer.serialize({ start_proposal: id(7), limit: '20' }, 'koinos.contracts.governance.get_proposals_arguments');
  assert.deepEqual([...mine], [...theirs]);
  assert.deepEqual([...encodeGetProposals({ limit: 20 })], [0x10, 20]);
  assert.equal(ENTRY_POINTS.get_proposals, Number(abi.methods.get_proposals['entry-point']));
  assert.equal(ENTRY_POINTS.get_proposal_by_id, Number(abi.methods.get_proposal_by_id['entry-point']));
  assert.equal(ENTRY_POINTS.get_proposals_by_status, Number(abi.methods.get_proposals_by_status['entry-point']));
  assert.equal(SUBMIT_PROPOSAL_ENTRY, Number(abi.methods.submit_proposal['entry-point']));
  for (const [name, entry] of Object.entries(ENTRY_POINTS)) assert.equal(abi.methods[name]['read-only'], true, name);
});

test('decodes every kind of operation exactly as koilib wrote it', async () => {
  const bytecode = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 9]);
  const ops = [
    { upload_contract: { contract_id: KOIN, bytecode: utils.encodeBase64url(bytecode), abi: '{"methods":{}}', authorizes_call_contract: true, authorizes_upload_contract: true } },
    { call_contract: { contract_id: GOVERNANCE_ADDRESS, entry_point: 0xc3ab8ff1, args: 'AAEC' } },
    { set_system_call: { call_id: 201, target: { system_call_bundle: { contract_id: KOIN, entry_point: 0x2d464aab } } } },
    { set_system_call: { call_id: 112, target: { thunk_id: 112 } } },
    { set_system_contract: { contract_id: KOIN, system_contract: false } },
  ];
  const bytes = await encodeList([record(1, { operations: ops, status: 1, vote_tally: '17', updates_governance: true, vote_threshold: '302400', shall_authorize: true })]);
  const [p] = decodeProposalList(bytes);
  assert.equal(p.id, id(1));
  assert.equal(p.status, 'active');
  assert.equal(p.voteTally, 17);
  assert.equal(p.voteThreshold, 302400);
  assert.equal(p.updatesGovernance, true);
  assert.equal(p.shallAuthorize, true);
  assert.equal(p.fee, '1234567890');
  assert.deepEqual(p.operations[0], { type: 'upload_contract', contractId: KOIN, bytecode, abiLength: 14, authorizes: { call: true, transaction: false, upload: true } });
  assert.deepEqual(p.operations[1], { type: 'call_contract', contractId: GOVERNANCE_ADDRESS, entryPoint: 0xc3ab8ff1, args: '0x000102' });
  assert.deepEqual(p.operations[2], { type: 'set_system_call', callId: 201, target: { contractId: KOIN, entryPoint: 0x2d464aab } });
  assert.deepEqual(p.operations[3], { type: 'set_system_call', callId: 112, target: { thunkId: 112 } });
  assert.deepEqual(p.operations[4], { type: 'set_system_contract', contractId: KOIN, systemContract: false });
  assert.equal(await fingerprint(p.operations[0].bytecode), createHash('sha256').update(bytecode).digest('hex'));
});

test('decoding refuses records that make no sense', async () => {
  // No operations.
  assert.throws(() => decodeProposal(Uint8Array.from([0x12, 34, ...fromHex(id(1))])), /no operations/);
  assert.match(decodeProposalList(await encodeList([record(1, { operations: [] })]))[0].problem, /no operations/);
  // An unknown status number (field 8 = 9).
  const good = await serializer.serialize(record(1), 'koinos.contracts.governance.proposal_record');
  assert.throws(() => decodeProposal(Uint8Array.from([...good, 0x40, 9])), /unknown proposal status/);
  // No id.
  const noId = await serializer.serialize({ ...record(1), operation_merkle_root: '' }, 'koinos.contracts.governance.proposal_record');
  assert.throws(() => decodeProposal(noId), /no valid id/);
  // An operation with nothing in it, and a wrong wire type.
  assert.throws(() => decodeOperation(new Uint8Array(0)), /no action/);
  assert.throws(() => decodeOperation(Uint8Array.from([0x08, 1])), /wrong type/);
  // Cut short.
  assert.throws(() => decodeProposal(good.slice(0, good.length - 3)));
  // Unknown fields are skipped.
  assert.equal(decodeProposal(Uint8Array.from([...good, 0x78, 5])).id, id(1));
});

test('stage lengths come from the vote threshold', () => {
  assert.equal(periodsOf({ voteThreshold: 241920, updatesGovernance: false }).review, 201600);
  assert.equal(periodsOf({ voteThreshold: 302400, updatesGovernance: true }).vote, 403200);
  assert.equal(periodsOf({ voteThreshold: 12, updatesGovernance: false }).review, 10);
  assert.equal(periodsOf({ voteThreshold: 7, updatesGovernance: false }), MAINNET_PERIODS);
  assert.equal(periodsOf({ voteThreshold: 0, updatesGovernance: false }), MAINNET_PERIODS);
});

test('timeline, votes and plain outlook through every stage', () => {
  const per = periods(100); // review 100, vote 200, delay 100
  const p = { id: id(3), status: 'active', voteStartHeight: 1000, voteTally: 50, voteThreshold: 120, updatesGovernance: false, fee: '100000000', operations: [{ type: 'set_system_contract', contractId: KOIN, systemContract: true }] };
  const head = { height: 1100, headTime: 1_000_000_000 };
  const t = timeline(p, { headHeight: head.height, headTime: head.headTime, per });
  assert.deepEqual([t.submitted.height, t.voteStart.height, t.voteEnd.height, t.apply.height], [900, 1000, 1200, 1300]);
  assert.equal(t.voteStart.done, true);
  assert.equal(t.voteEnd.done, false);
  assert.equal(t.voteEnd.time, head.headTime + 100 * 3000);
  let v = voteProgress(p, { headHeight: head.height, per });
  assert.deepEqual([v.needed, v.remaining, v.canStillPass, v.reached, v.thresholdPct], [70, 100, true, false, 60]);
  assert.equal(v.neededShare, 0.7);
  let e = explain(p, { head, per });
  assert.equal(e.stage, 'Voting now');
  assert.match(e.outlook, /needs 70 more yes blocks: 70% of the blocks left/);
  assert.equal(e.next.what, 'Voting ends');
  assert.equal(e.fee, '1');
  // Cannot pass any more.
  e = explain({ ...p, voteTally: 10 }, { head: { ...head, height: 1150 }, per });
  assert.match(e.outlook, /can no longer get enough yes votes/);
  // Already enough.
  e = explain({ ...p, voteTally: 120 }, { head, per });
  assert.match(e.outlook, /already has enough yes votes/);
  // In review: no votes counted yet, all voting blocks still to come.
  v = voteProgress({ ...p, status: 'pending', voteTally: 0 }, { headHeight: 950, per });
  assert.equal(v.remaining, 200);
  e = explain({ ...p, status: 'pending', voteTally: 0 }, { head: { ...head, height: 950 }, per });
  assert.equal(e.stage, 'In review');
  assert.equal(e.next.what, 'Voting starts');
  // Passed.
  e = explain({ ...p, status: 'approved', voteTally: 130 }, { head: { ...head, height: 1250 }, per });
  assert.equal(e.next.what, 'Applied');
  assert.equal(e.votes.remaining, 0);
  assert.match(e.outlook, /applied automatically/);
  // Governance changes need 75%.
  assert.match(summarize({ ...p, updatesGovernance: true }), /75%/);
});

test('describeOperation: plain words for each kind, with known names and code checks', () => {
  const names = namesFromWatchlist({ contracts: [{ address: KOIN, name: 'KOIN token' }, { address: '1BadName1111111111111111111', name: '<script>' }] });
  assert.equal(names[KOIN], 'KOIN token');
  assert.equal(names[GOVERNANCE_ADDRESS], 'Governance');
  assert.equal(Object.keys(names).length, 2, 'names with odd characters are dropped');
  const up = { type: 'upload_contract', contractId: KOIN, bytecode: new Uint8Array(1234), abiLength: 0, authorizes: { call: false, transaction: false, upload: false } };
  let d = describeOperation(up, { names, codeHash: 'ab'.repeat(32), known: { [KOIN]: 'cd'.repeat(32) } });
  assert.equal(d.title, `Replace the code of KOIN token (${KOIN})`);
  assert.match(d.details.join(' '), /1,234 bytes.*different from the code the contract runs now/);
  d = describeOperation(up, { names, codeHash: 'ab'.repeat(32), known: { [KOIN]: 'ab'.repeat(32) } });
  assert.match(d.details.join(' '), /same code/);
  d = describeOperation({ type: 'set_system_call', callId: 201, target: { contractId: KOIN, entryPoint: 1 } }, { names });
  assert.equal(d.title, 'Change system call 201 (get_account_rc)');
  assert.match(d.details[0], /KOIN token .* entry point 0x00000001/);
  d = describeOperation({ type: 'set_system_call', callId: 77, target: { thunkId: 77 } }, { names });
  assert.match(d.title, /77 \(unknown\)/);
  assert.match(d.details[0], /built-in code/);
  assert.match(describeOperation({ type: 'set_system_contract', contractId: '1AAAAAAAAAAAAAAAAAAAAAAAAAA', systemContract: true }).title, /^Make contract 1A+ a system contract$/);
  assert.match(describeOperation({ type: 'call_contract', contractId: KOIN, entryPoint: 5, args: '0x0102' }, { names }).details[0], /2 bytes/);
});

test('small helpers', () => {
  assert.equal(formatKoin('0'), '0');
  assert.equal(formatKoin('1'), '0.00000001');
  assert.equal(formatKoin('123456789000000'), '1,234,567.89');
  assert.throws(() => formatKoin('-1'));
  assert.equal(shortId(id(171)), '0x1220abababab…abab');
  assert.equal(isProposalId(id(1)), true);
  assert.equal(isProposalId('0x1220'), false);
  assert.equal(normalizeProposalId(id(2)), id(2));
  assert.equal(normalizeProposalId(id(2).toUpperCase().replace('0X', '0x')), id(2));
  assert.equal(normalizeProposalId(b64(id(2))), id(2));
  assert.equal(normalizeProposalId('0x1234'), null);
  assert.equal(normalizeProposalId(5), null);
});

// A fake node: answers the read methods from fixed data, and records every call.
function fakeNode({ records = [], head = 5000, approved = () => [], status = 200, chainId = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', pageSize } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (status !== 200) return new Response('busy', { status });
    let result;
    if (body.method === 'chain.get_head_info') result = { head_topology: { id: `0x1220${'11'.repeat(32)}`, height: String(head) }, head_block_time: String(1_700_000_000_000 + head * 3000) };
    else if (body.method === 'chain.get_chain_id') result = { chain_id: chainId };
    else if (body.method === 'chain.read_contract') {
      const args = fromBase64(body.params.args);
      let start = null;
      let limit = 0;
      const r = new Reader(args);
      while (!r.done) {
        const { field } = r.tag();
        if (field === 1) start = toHex(r.bytesField());
        else limit = Number(r.varint());
      }
      const from = start ? records.findIndex((x) => x.operation_merkle_root === b64(start)) + 1 : 0;
      const page = records.slice(from, from + (pageSize ?? limit));
      result = { result: page.length ? utils.encodeBase64url(await encodeList(page)) : undefined };
    } else if (body.method === 'block_store.get_blocks_by_height') {
      const { ancestor_start_height: s, num_blocks: n } = body.params;
      result = { block_items: Array.from({ length: n }, (_, i) => ({ block_height: String(s + i), block: { header: { signer: (s + i) % 2 ? KOIN : GOVERNANCE_ADDRESS, timestamp: String(1_700_000_000_000 + (s + i) * 3000), approved_proposals: approved(s + i) } } })) };
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
  };
  return { fetchImpl, calls };
}

test('readProposals pages through the contract with read-only calls', async () => {
  const records = Array.from({ length: 45 }, (_, i) => record(i + 1));
  const node = fakeNode({ records });
  const list = await readProposals('https://n.example', { fetchImpl: node.fetchImpl });
  assert.equal(list.length, 45);
  assert.deepEqual(list.map((p) => p.id), records.map((_, i) => id(i + 1)));
  assert.equal(node.calls.length, 3);
  for (const c of node.calls) {
    assert.equal(c.method, 'chain.read_contract');
    assert.equal(c.params.contract_id, GOVERNANCE_ADDRESS);
    assert.equal(c.params.entry_point, ENTRY_POINTS.get_proposals);
  }
  assert.deepEqual(await readProposals('https://n.example', { fetchImpl: fakeNode().fetchImpl }), []);
  await assert.rejects(readProposals('https://n.example', { contract: 'nope' }), /not a contract address/);
  await assert.rejects(readProposals('https://n.example', { fetchImpl: fakeNode({ records, pageSize: 20 }).fetchImpl, limits: { pageSize: 20, maxPages: 2 } }), /too many proposals/);
});

test('rpcCall: only read methods and read-only entry points; retries a busy node', async () => {
  assert.deepEqual([...READ_METHODS].sort(), ['block_store.get_blocks_by_height', 'chain.get_chain_id', 'chain.get_head_info', 'chain.read_contract']);
  await assert.rejects(rpcCall('https://n.example', 'chain.submit_transaction', {}), /not a read method/);
  await assert.rejects(rpcCall('https://n.example', 'chain.read_contract', { entry_point: SUBMIT_PROPOSAL_ENTRY }), /read-only governance and code store entry points/);
  let n = 0;
  const flaky = async () => (++n < 3 ? new Response('busy', { status: 429 }) : new Response(JSON.stringify({ result: { ok: 1 } })));
  assert.deepEqual(await rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: flaky, retryMs: 1 }), { ok: 1 });
  await assert.rejects(rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: fakeNode({ status: 500 }).fetchImpl }), /HTTP 500/);
  await assert.rejects(rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: async () => new Response('{"error":{"message":"nope"}}') }), /the node answered: nope/);
  await assert.rejects(rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: async () => new Response('not json') }), /not JSON/);
  await assert.rejects(rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: (u, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))), timeoutMs: 20 }), /no answer within/);
});

test('recent votes: who voted yes, on what, and the block rate', async () => {
  const yes = id(9);
  const node = fakeNode({ head: 1000, approved: (h) => (h % 2 ? [yes, yes] : h % 3 === 0 ? [b64(yes)] : []) });
  const blocks = await readRecentVotes('https://n.example', { headId: 'x', headHeight: 1000, count: 300, fetchImpl: node.fetchImpl });
  assert.equal(blocks.length, 300);
  assert.equal(blocks[0].height, 701);
  assert.deepEqual(blocks[0].approved, [yes], 'the same id twice counts once');
  const s = voteStats(blocks);
  assert.equal(s.msPerBlock, 3000);
  assert.equal(s.window.blocks, 300);
  const odd = blocks.filter((b) => b.height % 2).length;
  const evenThree = blocks.filter((b) => b.height % 2 === 0 && b.height % 3 === 0).length;
  assert.equal(s.byProposal[yes].blocks, odd + evenThree);
  assert.deepEqual(s.byProposal[yes].producers.map((p) => p.address), [KOIN, GOVERNANCE_ADDRESS]);
  assert.equal(s.producers.length, 2);
  // A bad block is refused.
  const bad = async (url, init) => new Response(JSON.stringify({ result: { block_items: [{ block_height: '1', block: { header: { signer: 'not an address', timestamp: '1' } } }] } }));
  await assert.rejects(readRecentVotes('https://n.example', { headId: 'x', headHeight: 1, count: 1, fetchImpl: bad }), /bad block signer/);
});

test('readGovernance checks the chain; readFromAny fails over', async () => {
  const node = fakeNode({ records: [record(1, { status: 1, vote_start_height: '4000' })] });
  const r = await readGovernance('https://n.example', { fetchImpl: node.fetchImpl, voteBlocks: 50 });
  assert.equal(r.proposals.length, 1);
  assert.equal(r.votes.window.blocks, 50);
  await assert.rejects(readGovernance('https://n.example', { fetchImpl: fakeNode({ chainId: 'AAAAAAAAAAAAAAAA' }).fetchImpl }), /another chain/);
  const down = fakeNode({ status: 502 });
  const fetchImpl = (url, init) => (url.includes('first') ? down.fetchImpl(url, init) : node.fetchImpl(url, init));
  const any = await readFromAny(['https://first.example', 'https://second.example'], { fetchImpl, voteBlocks: 0 });
  assert.equal(any.url, 'https://second.example');
  assert.match(any.errors[0].message, /HTTP 502/);
  assert.equal(any.votes, null);
  await assert.rejects(readFromAny(['https://first.example'], { fetchImpl }), /no node answered: https:\/\/first\.example: HTTP 502/);
});

test('review fixes: a huge contract id is refused at once, not turned into text', () => {
  const huge = new Uint8Array(512 * 1024).fill(7);
  const w = new Writer().bytes(1, huge).finish(); // set_system_contract { contract_id = huge }
  const op = new Writer().bytes(4, w).finish();
  const started = Date.now();
  assert.throws(() => decodeOperation(op), /bad contract id/);
  assert.ok(Date.now() - started < 1000);
  assert.throws(() => decodeOperation(new Writer().bytes(4, new Writer().bytes(1, new Uint8Array(3).fill(1)).finish()).finish()), /bad contract id/);
});

test('review fixes: one unreadable proposal does not hide the others', async () => {
  const good = await serializer.serialize(record(1), 'koinos.contracts.governance.proposal_record');
  // Two actions in one operation: the contract stores this without checking.
  const a = new Writer().bytes(1, utils.decodeBase58(KOIN)).finish();
  const twoActions = new Writer().bytes(4, a).bytes(4, a).finish();
  const bad = new Writer().bytes(1, twoActions).bytes(2, fromHex(id(2))).uint64(3, 500).uint64(8, 1).finish();
  const list = decodeProposalList(new Writer().bytes(1, good).bytes(1, bad).finish());
  assert.equal(list.length, 2);
  assert.equal(list[0].id, id(1));
  assert.equal(list[0].broken, undefined);
  assert.equal(list[1].broken, true);
  assert.equal(list[1].id, id(2));
  assert.equal(list[1].status, 'active');
  assert.equal(list[1].voteStartHeight, 500);
  assert.match(list[1].problem, /more than one action/);
  assert.match(summarize(list[1]), /could not be read/);
  assert.doesNotThrow(() => explain(list[1], { head: { height: 600, headTime: 0 } }));
  // A whole answer that is not a list still throws.
  assert.throws(() => decodeProposalList(new Uint8Array([0x0a, 0x50])));
});

test('review fixes: repeated or missing block heights are refused', async () => {
  const dup = async (url, init) => {
    const { params } = JSON.parse(init.body);
    const items = Array.from({ length: params.num_blocks }, (_, i) => ({ block_height: String(params.ancestor_start_height + (i === 2 ? 1 : i)), block: { header: { signer: KOIN, timestamp: '1' } } }));
    return new Response(JSON.stringify({ result: { block_items: items } }));
  };
  await assert.rejects(readRecentVotes('https://n.example', { headId: 'x', headHeight: 10, count: 5, fetchImpl: dup }), /did not return the blocks/);
});

test('a node that sends headers and then stalls is a timeout, not a hang', async () => {
  const stall = async (url, init) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('{'));
      init.signal.addEventListener('abort', () => c.error(new Error('aborted')));
    },
  }));
  await assert.rejects(rpcCall('https://n.example', 'chain.get_chain_id', {}, { fetchImpl: stall, timeoutMs: 50 }), /no answer within/);
});
