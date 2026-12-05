import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Serializer, utils } from 'koilib';
import { MAX_NEW_ISSUES, codeHashesOf, issueBody, issueMarker, main, planIssues, report } from '../src/cli.js';
import { fromHex } from '../src/proto.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const id = (n) => `0x1220${n.toString(16).padStart(2, '0').repeat(32)}`;
const PAGE = 'https://bawcejawn.github.io/Koinos-Tools/governance/';
const head = { height: 1_000_000, headTime: Date.UTC(2026, 11, 5) };
const proposal = (n, extra = {}) => ({
  id: id(n),
  status: 'active',
  voteStartHeight: 900_000,
  voteTally: 50_000,
  voteThreshold: 241_920,
  updatesGovernance: false,
  shallAuthorize: false,
  fee: '1000000000',
  operations: [{ type: 'upload_contract', contractId: KOIN, bytecode: new Uint8Array([1, 2, 3]), abiLength: 0, authorizes: { call: false, transaction: false, upload: false } }],
  ...extra,
});
const marker = (n, status) => `<!-- governance-proposal ${id(n)} status=${status} -->`;

test('issueMarker reads only well-formed hidden lines', () => {
  assert.deepEqual(issueMarker({ body: `x\n${marker(1, 'active')}\ny` }), { id: id(1), status: 'active', end: 0 });
  assert.equal(issueMarker({ body: '<!-- governance-proposal 0x12 status=active -->' }), null);
  assert.equal(issueMarker({ body: marker(1, 'hacked') }), null);
  assert.equal(issueMarker({ body: null }), null);
  assert.equal(issueMarker(null), null);
});

test('planIssues opens, updates and closes', () => {
  const openIssues = [
    { number: 11, title: 'a', body: marker(1, 'pending') }, // now active: update
    { number: 12, title: 'b', body: marker(2, 'active') }, // same: nothing
    { number: 13, title: 'c', body: marker(3, 'active') }, // gone while voting: expired
    { number: 14, title: 'd', body: marker(4, 'approved') }, // gone after passing: applied
    { number: 15, title: 'e', body: 'someone else wrote this' }, // not ours: ignored
  ];
  const plan = planIssues({ proposals: [proposal(1), proposal(2), proposal(5, { status: 'pending' })], head, openIssues, pageUrl: PAGE });
  assert.equal(plan.label, 'governance-proposal');
  const by = Object.fromEntries(plan.actions.map((a) => [a.id, a]));
  assert.equal(by[id(1)].action, 'update');
  assert.equal(by[id(1)].number, 11);
  assert.match(by[id(1)].comment, /Now: \*\*Voting now\*\*/);
  assert.equal(by[id(2)], undefined);
  assert.equal(by[id(3)].action, 'close');
  assert.match(by[id(3)].comment, /did not get enough yes votes, so it expired/);
  assert.equal(by[id(4)].action, 'close');
  assert.match(by[id(4)].comment, /applied/);
  assert.equal(by[id(5)].action, 'open');
  assert.equal(by[id(5)].title, 'Koinos governance proposal 0x122005050505…0505');
  assert.ok(by[id(5)].body.startsWith(`<!-- governance-proposal ${id(5)} status=pending end=`));
  assert.equal(plan.actions.length, 4);
});

test('planIssues: at most a few new issues per run, and a safe page link only', () => {
  const many = Array.from({ length: MAX_NEW_ISSUES + 3 }, (_, i) => proposal(i + 1));
  assert.equal(planIssues({ proposals: many, head, pageUrl: PAGE }).actions.length, MAX_NEW_ISSUES);
  assert.throws(() => planIssues({ proposals: [], head, pageUrl: 'javascript:alert(1)' }), /https/);
  assert.throws(() => planIssues({ proposals: [], head, pageUrl: 'https://x.example/ <script>' }), /https/);
});

test('issueBody: plain words from checked values, with the hidden marker first', async () => {
  const p = proposal(7);
  const body = issueBody(p, { head, names: { [KOIN]: 'KOIN token' }, codeHashes: await codeHashesOf([p]), pageUrl: PAGE });
  assert.ok(body.startsWith(`<!-- governance-proposal ${id(7)} status=active end=1303200 -->`));
  assert.match(body, /\*\*Stage:\*\* Voting now/);
  assert.match(body, /Replace the code of KOIN token \(19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK\)/);
  assert.match(body, /039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81/); // sha256 of 01 02 03
  assert.match(body, /50,000 yes blocks of 241,920 needed \(60% of the voting blocks\)/);
  assert.match(body, /Voting ends:\*\* block 1,303,200/);
  assert.match(body, /Fee burned:\*\* 10 KOIN/);
  assert.match(body, new RegExp(PAGE));
  assert.doesNotMatch(body, /<(?!!--)/, 'no HTML besides the marker');
});

test('report: plain text for the terminal', () => {
  assert.match(report({ head, proposals: [], url: 'https://n.example' }), /No proposals right now/);
  const votes = { window: { blocks: 1000 }, msPerBlock: 3000, byProposal: { [id(1)]: { blocks: 600, share: 0.6, producers: [{ address: KOIN, blocks: 600 }] } } };
  const text = report({ head, proposals: [proposal(1)], votes, url: 'https://n.example' });
  assert.match(text, /1 proposal:/);
  assert.match(text, /Voting now/);
  assert.match(text, /Recent blocks voting yes: 600 of 1000 \(1 producers\)/);
  assert.match(text, /Voting ends: block 1303200/);
});

test('main: reads the shipped node list, prints, writes the plan; read only', async () => {
  const abi = JSON.parse(readFileSync(new URL('../contract/governance.abi', import.meta.url), 'utf8'));
  const s = new Serializer(abi.types);
  const encoded = await s.serialize({ value: [{ operations: [{ set_system_contract: { contract_id: KOIN, system_contract: true } }], operation_merkle_root: utils.encodeBase64url(fromHex(id(1))), vote_start_height: '990000', vote_threshold: '241920', status: 1, fee: '100' }] }, 'koinos.contracts.governance.get_proposals_result');
  const methods = [];
  const hosts = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    methods.push(body.method);
    hosts.push(new URL(url).hostname);
    if (url.includes('koinos.io')) return new Response('down', { status: 503 });
    const result = {
      'chain.get_head_info': { head_topology: { id: `0x1220${'aa'.repeat(32)}`, height: '1000000' }, head_block_time: String(head.headTime) },
      'chain.get_chain_id': { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' },
      'chain.read_contract': { result: utils.encodeBase64url(encoded) },
      'block_store.get_blocks_by_height': { block_items: Array.from({ length: body.params?.num_blocks ?? 0 }, (_, i) => ({ block_height: String(body.params.ancestor_start_height + i), block: { header: { signer: KOIN, timestamp: String(head.headTime - (1_000_000 - body.params.ancestor_start_height - i) * 3000), approved_proposals: [id(1)] } } })) },
    }[body.method];
    return new Response(JSON.stringify({ result }));
  };
  const dir = mkdtempSync(join(tmpdir(), 'gov-cli-'));
  try {
    writeFileSync(join(dir, 'open.json'), JSON.stringify([{ number: 3, title: 'x', body: marker(9, 'active') }]));
    const lines = [];
    await assert.rejects(main(['--plan', join(dir, 'plan.json'), '--page-url', PAGE], { fetchImpl, log: () => {}, now: () => head.headTime + 2 * 3600_000 }), /more than an hour old/);
    await main(['--issues', join(dir, 'open.json'), '--plan', join(dir, 'plan.json'), '--page-url', PAGE, '--json', join(dir, 'out', 'p.json')], { fetchImpl, log: (l) => lines.push(l), now: () => head.headTime + 60_000 });
    const out = lines.join('\n');
    assert.match(out, /api\.koinos\.io did not answer/);
    assert.match(out, /read from https:\/\/api\.koinosblocks\.com/);
    assert.match(out, /Voting ends: block 1393200 \(about 2026-12-18 15:40 UTC\)/);
    assert.match(out, /Make KOIN token \(19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK\) a system contract/);
    assert.match(out, /Issue plan: open 0x122001010101…0101, close 0x122009090909…0909/);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    assert.deepEqual(plan.actions.map((a) => a.action), ['open', 'close']);
    const json = JSON.parse(readFileSync(join(dir, 'out', 'p.json'), 'utf8'));
    assert.equal(json.proposals[0].recent.blocks, 1000);
    assert.ok(new Set(methods).size === 4 && methods.every((m) => ['chain.get_head_info', 'chain.get_chain_id', 'chain.read_contract', 'block_store.get_blocks_by_height'].includes(m)));
    assert.deepEqual([...new Set(hosts)].sort(), ['api.koinos.io', 'api.koinosblocks.com']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await assert.rejects(main(['--plan', 'x.json'], { fetchImpl }), /--plan needs --page-url/);
  await assert.rejects(main(['--bogus'], { fetchImpl }), /unknown option/);
  await assert.rejects(main(['--node'], { fetchImpl }), /needs a value/);
});

test('review fixes: an issue is closed only once the chain is past the proposal\'s end', () => {
  const body = (status, end) => `<!-- governance-proposal ${id(1)} status=${status} end=${end} -->`;
  const plan = (height, status = 'active', end = 1_303_200) => planIssues({ proposals: [], head: { ...head, height }, openIssues: [{ number: 4, title: 't', body: body(status, end) }], pageUrl: PAGE });
  assert.deepEqual(plan(1_200_000).actions, [], 'a node that just does not list it yet changes nothing');
  assert.equal(plan(1_303_200).actions[0].action, 'close');
  assert.deepEqual(issueMarker({ body: body('approved', 77) }), { id: id(1), status: 'approved', end: 77 });
  // The marker written into new issues has the end block.
  assert.match(issueBody(proposal(1), { head, pageUrl: PAGE }), /status=active end=1303200 -->/);
  assert.match(issueBody(proposal(1, { status: 'approved' }), { head, pageUrl: PAGE }), /status=approved end=1504800 -->/);
  // Unreadable proposals get no issue and keep theirs.
  const broken = { ...proposal(1), broken: true, problem: 'x', operations: [] };
  assert.deepEqual(planIssues({ proposals: [broken], head, openIssues: [{ number: 4, title: 't', body: body('active', 0) }], pageUrl: PAGE }).actions, []);
});

test('review fixes: a very long proposal gives a short issue', () => {
  const ops = Array.from({ length: 300 }, () => ({ type: 'set_system_contract', contractId: KOIN, systemContract: true }));
  const body = issueBody(proposal(1, { operations: ops }), { head, pageUrl: PAGE });
  assert.match(body, /\.\.\. and 250 more operations/);
  assert.ok(body.length < 20_000);
});
