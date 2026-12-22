// The ABI registry on a real local chain in Docker, then the web page in a real browser.
// Never touches mainnet: in the browser test, the page's calls to the mainnet node are answered by
// the local chain. Not part of "npm test". Run it with:  npm run test:abi-registry  (needs Docker)
// The only transactions are uploads to random test addresses and one test-token transfer, all on
// the local chain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { scan, readOnlyRpc as scanRpc } from '../../token-list/src/chain-scan.js';
import { compareAbis, normalizeAbi } from '../src/abi.js';
import { probe, readChainAbi, readOnlyRpc } from '../src/chain.js';
import { decodeCall, decodeEvent } from '../src/decode.js';
import { abiId, buildAbiIndex } from '../src/from-index.js';
import { loadRegistry } from '../src/registry.js';

const PROJECT = 'koinos-tools-abi-registry-test';
const RPC_PORT = 8380;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const { registry, abiFiles } = loadRegistry();
const KCS4 = abiFiles['abis/kcs4.json'];
const EVIL = '<img src=x onerror="window.pwned=1">';

// The smallest valid .wasm program, with a custom section so each label makes a different program.
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}

test('ABI registry on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'abi-registry-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const call = readOnlyRpc(url);

  // Uploads a contract with an ABI attached, the way koilib's deploy({ abi }) does.
  const upload = async (label, abiText) => {
    const owner = Signer.fromSeed(`abi-registry-e2e-${label}-${Date.now()}-${Math.random()}`);
    owner.provider = chain.provider;
    const c = new Contract({ id: owner.getAddress(), abi: { methods: {} }, provider: chain.provider, signer: owner, bytecode: tinyWasm(label) });
    const { operation } = await c.deploy({ onlyOperation: true, ...(abiText !== undefined && { abi: abiText }) });
    await chain.send([operation], [owner, chain.genesis]);
    return owner.getAddress();
  };
  const withAbi = await upload('with-abi', JSON.stringify(utils.tokenAbi));
  const copy = await upload('copy', JSON.stringify(utils.tokenAbi));
  const broken = await upload('broken', '{"methods":{"x":{}}}');
  const hostile = await upload('hostile', JSON.stringify({ methods: { [`steal_all`]: { entry_point: 1, read_only: false, description: EVIL, argument: 'x.y' } } }));
  const none = await upload('none');
  const tkn = info.testToken.address;

  // contract_meta_store indexes an upload a moment after the block: poll, never read once.
  const settle = async (address) => {
    for (let i = 0; i < 40; i += 1) {
      const r = await readChainAbi(call, address);
      if (r.published) return r;
      await new Promise((ok) => setTimeout(ok, 500));
    }
    return readChainAbi(call, address);
  };

  await t.test('reads the ABI attached on chain, through contract_meta_store', async () => {
    const found = await settle(withAbi);
    assert.equal(found.published, true);
    assert.deepEqual(found.abi, normalizeAbi(utils.tokenAbi));
    assert.equal((await settle(copy)).published, true);
    const bad = await settle(broken);
    assert.equal(bad.published, true);
    assert.match(bad.error, /entry point/);
    // Nothing attached: the kit's own token, a plain upload and a wallet.
    assert.deepEqual(await readChainAbi(call, none), { published: false });
    assert.deepEqual(await readChainAbi(call, tkn), { published: false });
    assert.deepEqual(await readChainAbi(call, info.genesisAddress), { published: false });
  });

  await t.test('probe: a real KCS-4 token answers the standard ABI; a missing function is caught', async () => {
    const rows = await probe(call, tkn, KCS4, ['name', 'symbol', 'decimals', 'total_supply']);
    assert.deepEqual(rows.filter((r) => !r.ok), []);
    const wrong = normalizeAbi({ methods: { nope: { entry_point: 0x01020304, read_only: true } } });
    const [miss] = await probe(call, tkn, wrong, ['nope']);
    assert.equal(miss.ok, false);
    t.diagnostic(`a missing entry point answers: ${miss.error}`);
  });

  await t.test('a real transfer from a block decodes with the registry ABI, events too', async () => {
    const alice = await chain.newAccount({ koin: '10', token: '50' });
    const bob = Signer.fromSeed(`bob-${Date.now()}`).getAddress();
    const token = new Contract({ id: tkn, abi: utils.tokenAbi, provider: chain.provider, signer: alice });
    const { operation } = await token.functions.transfer({ from: alice.getAddress(), to: bob, value: '1234500000' }, { onlyOperation: true });
    const sent = await chain.send([operation], [alice]);
    const { block_items: [item] } = await chain.provider.call('block_store.get_blocks_by_height', {
      head_block_id: (await chain.provider.getHeadInfo()).head_topology.id, ancestor_start_height: String(sent.blockNumber), num_blocks: 1, return_block: true, return_receipt: true,
    });
    const tx = item.block.transactions.find((x) => x.id === sent.id);
    const decoded = await decodeCall(KCS4, tx.operations[0].call_contract);
    assert.deepEqual(decoded, { method: 'transfer', readOnly: false, args: { from: alice.getAddress(), to: bob, value: '1234500000' } });
    const receipt = item.receipt.transaction_receipts.find((r) => r.id === sent.id);
    const event = receipt.events.find((e) => e.source === tkn);
    assert.equal(event.name, 'token.transfer_event');
    const ev = await decodeEvent(KCS4, event);
    assert.deepEqual(ev.args, { from: alice.getAddress(), to: bob, value: '1234500000' });
  });

  await t.test('chain memory: from the whole-chain scan to an ABI index', async () => {
    const out = mkdtempSync(join(tmpdir(), 'abi-index-'));
    try {
      const { index } = await scan({ out: join(out, 'scan'), call: scanRpc(url), expectChainId: info.chainId, batch: 50, parallel: 2, log: () => {} });
      const methods = new Set();
      const guarded = readOnlyRpc(url);
      const spy = (method, params) => { methods.add(method); return guarded(method, params); };
      const result = await buildAbiIndex({ index, call: spy, out: join(out, 'abi'), registry, tokens: [{ address: tkn, symbol: 'TKN', name: 'My Token' }], log: () => {} });
      const row = (a) => result.contracts.find((c) => c.address === a);
      const id = abiId(normalizeAbi(utils.tokenAbi));
      assert.equal(row(withAbi).chainAbi, id);
      assert.equal(row(copy).chainAbi, id, 'two uploads with the same ABI share one file');
      assert.equal(result.abis[id].contracts, 2);
      assert.match(row(broken).badAbi, /entry point/);
      assert.equal(row(none).chainAbi, undefined);
      assert.deepEqual(row(tkn).known, { from: 'token-list', abi: 'kcs4', name: 'My Token (TKN)' });
      assert.ok(result.contracts.every((c) => !c.error), JSON.stringify(result.contracts.filter((c) => c.error)));
      const saved = JSON.parse(readFileSync(join(out, 'abi', 'abis', `${id}.json`), 'utf8'));
      assert.equal(compareAbis(saved, normalizeAbi(utils.tokenAbi)).same, true);
      assert.deepEqual([...methods].sort(), ['chain.get_chain_id', 'contract_meta_store.get_contract_meta']);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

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
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'localhost', 'api.koinos.io'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // The page's mainnet node is answered by the local chain: nothing reaches mainnet.
    await page.route('https://api.koinos.io/**', async (route) => {
      const body = route.request().postData();
      nodeCalls.push(JSON.parse(body).method);
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      await route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/abi-registry/`);
    await page.waitForSelector('#contracts tr:nth-child(2)', { state: 'attached' }); // the list is folded
    await page.waitForSelector('#answer .answer.good'); // KOIN is looked up by itself
    assert.match(await page.textContent('#answer .dev-big'), /can do \d+ things: \d+ change something, \d+ only answer questions/);
    assert.equal(await page.inputValue('#address'), '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK');
    assert.equal(await page.locator('#contracts tr').count(), registry.contracts.length);
    assert.equal(await page.locator('#standards tr').count(), registry.abis.filter((a) => a.kind === 'standard').length);

    // Demo: KOIN, from the registry, with every function in the table.
    await page.click('#demos [data-demo="19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK"]');
    await page.waitForSelector('#answer .answer.good');
    assert.match(await page.textContent('#answer'), /checked ABI “KOIN system token”/);
    assert.equal(await page.locator('#answer table.methods tbody tr').count(), Object.keys(abiFiles['abis/koin.json'].methods).length);
    assert.match(await page.textContent('#answer'), /transfer.*changes something/s);
    // Upgrade pass: a link opens the same contract in the playground.
    assert.equal(await page.getAttribute('#answer a[href^="../contract-playground/"]', 'href'), '../contract-playground/?address=19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK');
    // Copy ABI puts the exact ABI on the clipboard.
    await page.click('#answer [data-label="Copy ABI"]');
    assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())), abiFiles['abis/koin.json']);

    // A token from the token list gets the standard token ABI.
    await page.click('#demos [data-demo="1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg"]');
    await page.waitForFunction(() => /token on the token list/.test(document.querySelector('#answer')?.textContent ?? ''));
    assert.match(await page.textContent('#answer'), /Standard token \(KCS-4\)/);

    // An address with an ABI only on chain: shown in amber, said to be unchecked.
    await page.fill('#address', withAbi);
    await page.click('#lookup');
    await page.waitForSelector('#answer .answer.unsure table.methods', { state: 'attached' });
    assert.match(await page.textContent('#answer'), /not checked/);
    assert.equal(await page.locator('#answer table.methods tbody tr').count(), Object.keys(utils.tokenAbi.methods).length);
    assert.ok(nodeCalls.includes('contract_meta_store.get_contract_meta'));

    // A hostile ABI from the chain is shown as text, never run.
    await page.fill('#address', hostile);
    await page.press('#address', 'Enter');
    await page.waitForFunction(() => /steal_all/.test(document.querySelector('#answer')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await page.locator('#answer img').count(), 0);
    assert.match(await page.textContent('#answer'), /<img src=x/);

    // Nothing anywhere, a broken ABI, and not an address.
    await page.fill('#address', none);
    await page.click('#lookup');
    await page.waitForFunction(() => /No ABI found/.test(document.querySelector('#answer')?.textContent ?? ''));
    await page.fill('#address', broken);
    await page.click('#lookup');
    await page.waitForFunction(() => /not usable/.test(document.querySelector('#answer')?.textContent ?? ''));
    await page.fill('#address', '0xnotkoinos');
    await page.click('#lookup');
    await page.waitForSelector('#answer .answer.danger');

    // A broken registry file is reported, not shown.
    await page.route('**/abi-registry/registry.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...registry, standard: 'nope' }) }));
    await page.reload();
    await page.waitForFunction(() => /has a problem/.test(document.querySelector('#contracts')?.textContent ?? ''));

    assert.deepEqual(problems, []);
  });
});
