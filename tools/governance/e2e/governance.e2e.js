// The governance tracker on a real local chain in Docker, then its web page in a real browser.
// The official governance contract runs on the local chain (built with its 10-block test "weeks",
// see tools/governance/contract), set up the way mainnet has it: a system contract called before
// every block, with a name service that says where KOIN is. Proposals are submitted, the kit's block
// producer votes on one, and the tracker must follow each one through review, voting and the end.
// Never touches mainnet: every call the page makes to a mainnet node is answered by the local chain.
// Not part of "npm test". Run it with:  npm run test:governance  (needs Docker)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { LOCAL_KOINOS_DIR } from '../../local-chain/src/assets.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import {
  GOVERNANCE_ADDRESS, SUBMIT_PROPOSAL_ENTRY, explain, fingerprint, periodsOf, readFromAny, readGovernance, readHead, readProposals,
  readRecentVotes, voteStats,
} from '../src/governance.js';
import { planIssues } from '../src/cli.js';

const PROJECT = 'koinos-tools-governance-test';
const RPC_PORT = 8370;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const CONTRACT_DIR = fileURLToPath(new URL('../contract/', import.meta.url));
const MAINNET_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

// The test build's stage lengths (BUILD_FOR_TESTING: 10 blocks per week).
const WEEK = 10;
const PRE_BLOCK_CALLBACK = 8;
const GOVERNANCE_BLOCK_CALLBACK = 0x531d5d4e;
const NAME_SERVICE = { wasm: 'name_service.wasm', sha256: '236f3c2f89febd7625d8a1f381bb2e0ca7b4e541cbbe6683a63869ccfb959fe8', setRecord: 0xe248c73a, getName: 0xe5070a16, getAddress: 0xa61ae5e8 };

function readPinned(path, sha256) {
  const bytes = readFileSync(path);
  const actual = createHash('sha256').update(bytes).digest('hex');
  assert.equal(actual, sha256, `${path} is not the pinned file`);
  return bytes;
}

// name_service.set_record_arguments { string name = 1; bytes address = 2; }
function setRecordArgs(name, address) {
  const n = Buffer.from(name);
  const a = Buffer.from(utils.decodeBase58(address));
  return utils.encodeBase64url(Buffer.concat([Buffer.from([0x0a, n.length]), n, Buffer.from([0x12, a.length]), a]));
}

test('governance tracker on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'governance-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const g = chain.genesis;

  // The name service, so the governance contract can find KOIN (as on mainnet).
  const ns = await chain.deployContract(readPinned(join(LOCAL_KOINOS_DIR, 'system-contracts', NAME_SERVICE.wasm), NAME_SERVICE.sha256));
  await chain.send([
    { set_system_contract: { contract_id: ns.getId(), system_contract: true } },
    { set_system_call: { call_id: 10000, target: { system_call_bundle: { contract_id: ns.getId(), entry_point: NAME_SERVICE.getName } } } },
    { set_system_call: { call_id: 10001, target: { system_call_bundle: { contract_id: ns.getId(), entry_point: NAME_SERVICE.getAddress } } } },
  ], [g]);
  await chain.send([{ call_contract: { contract_id: ns.getId(), entry_point: NAME_SERVICE.setRecord, args: setRecordArgs('koin', chain.koin.getId()) } }], [g]);

  // The governance contract: our reproducible test build of the official code.
  const wasm = readFileSync(join(CONTRACT_DIR, 'build', 'governance-test.wasm'));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), readFileSync(join(CONTRACT_DIR, 'wasm.sha256'), 'utf8').trim(), 'the governance test build is not reproducible');
  // The official ABI file writes "entry-point" and "read-only"; koilib reads entry_point and read_only.
  const officialAbi = JSON.parse(readFileSync(join(CONTRACT_DIR, 'governance.abi'), 'utf8'));
  const abi = { ...officialAbi, methods: {} };
  for (const [name, m] of Object.entries(officialAbi.methods)) {
    abi.methods[name] = { ...m, entry_point: Number(m['entry-point']), read_only: m['read-only'] };
  }
  const gov = await chain.deployContract(wasm, abi);
  const govId = gov.getId();
  await chain.send([
    { set_system_contract: { contract_id: govId, system_contract: true } },
    { set_system_call: { call_id: PRE_BLOCK_CALLBACK, target: { system_call_bundle: { contract_id: govId, entry_point: GOVERNANCE_BLOCK_CALLBACK } } } },
  ], [g]);

  // Proposers with KOIN for the fee (total supply / 1,000,000). One each: the mempool holds back a
  // sender's Mana for 60 blocks, so one account could not send them close together.
  const proposers = [];
  for (let i = 0; i < 5; i += 1) proposers.push(await chain.newAccount({ koin: '1000', token: '0' }));
  await chain.advanceBlocks(61); // releases the Mana the genesis account's set-up held back
  const supply = BigInt((await chain.koin.functions.totalSupply()).result.value);
  const fee = supply / 1_000_000n;

  async function submit(operations) {
    const proposer = proposers.shift();
    const govProposer = new Contract({ id: govId, abi, provider: chain.provider, signer: proposer });
    // The proposal id is the operations' merkle root, the same one a transaction holding them has.
    const tx = await Transaction.prepareTransaction({ header: { payer: proposer.getAddress(), rc_limit: '100000000', nonce: 'KAE=', chain_id: info.chainId }, operations }, chain.provider, proposer.getAddress());
    const root = tx.header.operation_merkle_root;
    const { operation } = await govProposer.functions.submit_proposal({ operations, operation_merkle_root: root, fee: fee.toString() }, { onlyOperation: true });
    assert.equal(operation.call_contract.entry_point, SUBMIT_PROPOSAL_ENTRY);
    const { blockNumber } = await chain.send([operation], [proposer]);
    return { id: `0x${Buffer.from(utils.decodeBase64url(root)).toString('hex')}`, blockNumber };
  }

  const readOpts = { contract: govId, chainId: info.chainId };
  const upload = { upload_contract: { contract_id: chain.token.getId(), bytecode: utils.encodeBase64url(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), authorizes_call_contract: true } };
  const pass = await submit([upload, { set_system_contract: { contract_id: chain.token.getId(), system_contract: true } }]);
  const fail = await submit([{ call_contract: { contract_id: chain.koin.getId(), entry_point: 0x12345678, args: 'AAEC' } }]);
  const govChange = await submit([{ set_system_call: { call_id: PRE_BLOCK_CALLBACK, target: { thunk_id: 8 } } }]);

  await t.test('reads every proposal and decodes it exactly', async () => {
    const proposals = await readProposals(url, { contract: govId });
    assert.equal(proposals.length, 3);
    const byId = Object.fromEntries(proposals.map((p) => [p.id, p]));
    for (const s of [pass, fail, govChange]) {
      const p = byId[s.id];
      assert.ok(p, `proposal ${s.id} not found`);
      assert.equal(p.status, 'pending');
      assert.equal(p.voteStartHeight, s.blockNumber + WEEK);
      assert.equal(p.voteTally, 0);
      assert.equal(p.fee, fee.toString());
    }
    const a = byId[pass.id];
    assert.equal(a.voteThreshold, (2 * WEEK * 60) / 100);
    assert.equal(a.updatesGovernance, false);
    assert.equal(a.operations[0].type, 'upload_contract');
    assert.equal(a.operations[0].contractId, chain.token.getId());
    assert.deepEqual([...a.operations[0].bytecode], [0, 97, 115, 109, 1, 0, 0, 0]);
    assert.deepEqual(a.operations[0].authorizes, { call: true, transaction: false, upload: false });
    assert.deepEqual(a.operations[1], { type: 'set_system_contract', contractId: chain.token.getId(), systemContract: true });
    assert.equal(await fingerprint(a.operations[0].bytecode), createHash('sha256').update(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])).digest('hex'));
    assert.deepEqual(byId[fail.id].operations[0], { type: 'call_contract', contractId: chain.koin.getId(), entryPoint: 0x12345678, args: '0x000102' });
    const c = byId[govChange.id];
    assert.equal(c.updatesGovernance, true);
    assert.equal(c.voteThreshold, (2 * WEEK * 75) / 100);
    assert.deepEqual(c.operations[0], { type: 'set_system_call', callId: PRE_BLOCK_CALLBACK, target: { thunkId: 8 } });
    // The same answer, decoded by koilib with the contract's own ABI.
    const viaKoilib = (await gov.functions.get_proposals({ limit: '10' })).result.value;
    assert.deepEqual(viaKoilib.map((p) => `0x${Buffer.from(utils.decodeBase64url(p.operation_merkle_root)).toString('hex')}`).sort(), proposals.map((p) => p.id).sort());
    // Paging: one at a time gives the same list.
    const paged = await readProposals(url, { contract: govId, limits: { pageSize: 1, maxPages: 10 } });
    assert.deepEqual(paged.map((p) => p.id), proposals.map((p) => p.id));
    assert.deepEqual(periodsOf(a), periodsOf(c));
    assert.equal(periodsOf(a).review, WEEK);
  });

  await t.test('follows a proposal through voting: votes counted, stages and outlook in plain words', async () => {
    // Wait for voting to start on all three.
    const last = Math.max(pass.blockNumber, fail.blockNumber, govChange.blockNumber) + WEEK;
    let head = await readHead(url);
    if (head.height < last) await chain.advanceBlocks(last - head.height);
    let { proposals } = await readGovernance(url, { ...readOpts, voteBlocks: 0 });
    assert.ok(proposals.every((p) => p.status === 'active'), proposals.map((p) => p.status).join());

    // The producer votes yes on "pass" only, for 13 blocks.
    chain.approvedProposals = [pass.id];
    await chain.advanceBlocks(13);
    chain.approvedProposals = [];
    await chain.advanceBlocks(1);
    const r = await readGovernance(url, { ...readOpts, voteBlocks: 30 });
    proposals = r.proposals;
    const a = proposals.find((p) => p.id === pass.id);
    const b = proposals.find((p) => p.id === fail.id);
    // The block that turned it active counts no vote; the rest do.
    assert.ok(a.voteTally >= 12 && a.voteTally <= 13, `tally ${a.voteTally}`);
    assert.equal(b.voteTally, 0);
    const votes = r.votes;
    assert.equal(votes.window.blocks, 30);
    assert.equal(votes.byProposal[pass.id].blocks, 13);
    assert.deepEqual(votes.byProposal[pass.id].producers, [{ address: g.getAddress(), blocks: 13 }]);
    assert.equal(votes.byProposal[fail.id], undefined);
    assert.ok(votes.msPerBlock > 0);

    const ea = explain(a, { head: r.head, votes });
    assert.equal(ea.stage, 'Voting now');
    assert.equal(ea.votes.reached, true);
    assert.match(ea.outlook, /already has enough yes votes/);
    assert.equal(ea.recent.blocks, 13);
    const eb = explain(b, { head: r.head, votes });
    assert.equal(eb.votes.canStillPass, false);
    assert.match(eb.outlook, /can no longer get enough yes votes/);
    assert.equal(ea.timeline.voteEnd.height, a.voteStartHeight + 2 * WEEK);
    assert.equal(ea.timeline.apply.height, a.voteStartHeight + 3 * WEEK);

    // The raw blocks show the votes, and only in the blocks that had them.
    const blocks = await readRecentVotes(url, { headId: r.head.headId, headHeight: r.head.height, count: 15 });
    assert.equal(blocks.filter((x) => x.approved.includes(pass.id)).length, 13);
    assert.deepEqual(voteStats(blocks).producers.map((p) => p.address), [g.getAddress()]);
  });

  await t.test('after voting: passed one waits, others disappear; issue plan follows', async () => {
    const before = await readGovernance(url, { ...readOpts, voteBlocks: 0 });
    const end = Math.max(...before.proposals.map((p) => p.voteStartHeight)) + 2 * WEEK;
    const openIssues = before.proposals.map((p, i) => ({ number: i + 1, title: `Governance proposal ${p.id}`, body: `<!-- governance-proposal ${p.id} status=active -->` }));
    await chain.advanceBlocks(end - before.head.height + 1);
    const after = await readGovernance(url, { ...readOpts, voteBlocks: 0 });
    assert.deepEqual(after.proposals.map((p) => [p.id, p.status]), [[pass.id, 'approved']]);
    const e = explain(after.proposals[0], { head: after.head });
    assert.equal(e.stage, 'Passed, waiting to be applied');
    const plan = planIssues({ proposals: after.proposals, head: after.head, openIssues, pageUrl: 'https://example.com/governance/' });
    const kinds = Object.fromEntries(plan.actions.map((x) => [x.id, x.action]));
    assert.equal(kinds[pass.id], 'update');
    assert.equal(kinds[fail.id], 'close');
    assert.equal(kinds[govChange.id], 'close');
    assert.match(plan.actions.find((x) => x.id === fail.id).comment, /did not get enough yes votes/);

    // A week later it is applied (here it fails to apply, since the test chain's system authority
    // is not the governance contract) and leaves the contract either way.
    await chain.advanceBlocks(WEEK + 1);
    const done = await readGovernance(url, { ...readOpts, voteBlocks: 0 });
    assert.deepEqual(done.proposals, []);
    const closing = planIssues({ proposals: [], head: done.head, openIssues: [{ number: 9, title: 'x', body: `<!-- governance-proposal ${pass.id} status=approved -->` }], pageUrl: 'https://example.com/governance/' });
    assert.equal(closing.actions[0].action, 'close');
    assert.match(closing.actions[0].comment, /applied/);
  });

  await t.test('failover: a dead node is skipped', async () => {
    const r = await readFromAny(['http://127.0.0.1:1', url], { ...readOpts, voteBlocks: 0 });
    assert.equal(r.url, url);
    assert.equal(r.errors.length, 1);
    await assert.rejects(readFromAny(['http://127.0.0.1:1'], readOpts), /no node answered/);
    await assert.rejects(readGovernance(url, { contract: govId }), /another chain/);
  });

  // New proposals for the page.
  const shown = await submit([{ set_system_contract: { contract_id: chain.koin.getId(), system_contract: false } }]);
  await chain.advanceBlocks(WEEK + 1);
  chain.approvedProposals = [shown.id];
  await chain.advanceBlocks(4);
  const pendingOne = await submit([upload]);

  await t.test('the web page, in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io', 'api.koinosblocks.com'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // The page's mainnet nodes are answered by the local chain, with the mainnet governance address
    // swapped for the local one. The first node can be cut off to check failover.
    let firstDown = false;
    for (const node of MAINNET_NODES) {
      await page.route(`${node}/**`, async (route) => {
        if (node.includes('api.koinos.io') && firstDown) return route.abort('connectionrefused');
        const body = JSON.parse(route.request().postData());
        nodeCalls.push(body.method === 'chain.read_contract' ? `${body.method}:${body.params.contract_id === GOVERNANCE_ADDRESS}:${body.params.entry_point}` : body.method);
        if (body.method === 'chain.read_contract' && body.params.contract_id === GOVERNANCE_ADDRESS) body.params.contract_id = govId;
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      });
    }
    const shipped = JSON.parse(readFileSync(join(SITE, 'health-board', 'nodes.json'), 'utf8'));
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, chainId: info.chainId }) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/governance/`);
    await page.waitForSelector('#proposals article:nth-child(2)');
    const text = await page.textContent('#proposals');
    assert.match(await page.textContent('#summary'), /2 proposals/);
    assert.match(text, /Voting now/);
    assert.match(text, /In review/);
    assert.match(text, new RegExp(`Remove .*${chain.koin.getId()}.* from the system contracts`));
    assert.match(text, /Replace the code of/);
    assert.match(text, /In the last \d+ blocks, \d+ voted yes/);
    assert.ok(nodeCalls.every((m) => /^(chain\.get_head_info|chain\.get_chain_id|block_store\.get_blocks_by_height|chain\.read_contract:true:3561794065)$/.test(m)), nodeCalls.join());
    // The voting one comes first, with its votes and the producer voting yes.
    assert.match(await page.textContent('#proposals article:first-child'), /Voting now/);
    assert.match(await page.textContent('#proposals article:first-child'), new RegExp(g.getAddress()));

    // To look at the page: GOVERNANCE_SCREENSHOT=/some/file.png npm run test:governance
    if (process.env.GOVERNANCE_SCREENSHOT) await page.screenshot({ path: process.env.GOVERNANCE_SCREENSHOT, fullPage: true });

    // Copy gives the exact proposal id.
    await page.click('#proposals article:first-child details.more > summary');
    await page.click('#proposals article:first-child button.copy-id');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), shown.id);
    // Copy link gives a link to this proposal's card; opening it lights the card up.
    await page.click('#proposals article:first-child button.copy:text-is("Copy link")');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(link, `${base}/governance/#proposal-${shown.id.replace(/^0x/i, '')}`);
    await page.goto('about:blank');
    await page.goto(link);
    await page.waitForSelector('#proposals article.proposal-here');
    assert.match(await page.textContent('#proposals article.proposal-here'), /Voting now/);

    // The first node is down: the page uses the second and says so.
    firstDown = true;
    await page.click('#refresh');
    await page.waitForFunction(() => /api\.koinosblocks\.com/.test(document.querySelector('#status')?.textContent ?? ''));
    await page.waitForSelector('#proposals article:nth-child(2)');
    firstDown = false;

    // A broken node list is reported, not used.
    await page.unroute('**/health-board/nodes.json');
    await page.route('**/health-board/nodes.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...shipped, nodes: [{ ...shipped.nodes[0], url: 'http://evil.example' }] }) }));
    await page.reload();
    await page.waitForFunction(() => /node list has a problem/.test(document.querySelector('#status')?.textContent ?? ''));

    assert.ok(pendingOne.id);
    assert.deepEqual(problems, []);
  });
});
