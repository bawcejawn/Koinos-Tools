// Name lookup and @name creation on a real local chain in Docker, then the page in a real browser.
// The local chain runs the Koinos Nicknames contract built from the pinned @koinosbox/contracts
// 3.0.0 nicknames.wasm (the newest published build; npm run names:recheck guards mainnet's interface). Test keys are made at
// run time and stay in memory. Never touches mainnet. Run it with:  npm run test:names  (needs Docker).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { NICKNAMES_MAINNET, checkAvailable, lookupName, mintArgs, namesOf } from '../src/names.js';
import { createName } from '../src/create.js';
import { NICKNAMES_WASM_SHA256 } from '../src/recheck.js';

const PROJECT = 'koinos-tools-names-test';
const RPC_PORT = 8380;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const require = createRequire(import.meta.url);
const BOX = dirname(require.resolve('@koinosbox/contracts/package.json'));

test('names on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const wasm = readFileSync(join(BOX, 'assembly/nicknames/release/nicknames.wasm'));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), NICKNAMES_WASM_SHA256);
  const abi = JSON.parse(readFileSync(join(BOX, 'assembly/nicknames/nicknames-abi.json'), 'utf8'));

  const runDir = mkdtempSync(join(tmpdir(), 'names-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const nick = await chain.deployContract(wasm, abi);
  const CONTRACT = nick.getId();
  const alice = await chain.newAccount({ koin: '20', token: '0' });
  const bob = await chain.newAccount({ koin: '20', token: '0' });
  const provider = () => new TimeoutProvider([url]);
  const base = { nodeUrl: url, contract: CONTRACT, network: 'test' };

  await t.test('create @alice-test in the owner\'s wallet, read it back both ways', async () => {
    assert.equal((await checkAvailable(url, 'alice-test', { contract: CONTRACT })).ok, true);
    const steps = [];
    const r = await createName({ ...base, provider: provider(), signer: alice, owner: alice.getAddress(), name: '@Alice-Test', onStep: (s) => steps.push(s) });
    assert.equal(r.name, 'alice-test');
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.ok(r.rcUsed > 0n && r.rcUsed <= r.rcLimit);
    assert.equal((await lookupName(url, 'alice-test', { contract: CONTRACT })).address, alice.getAddress());
    const of = await namesOf(url, alice.getAddress(), { contract: CONTRACT });
    assert.deepEqual([of.main, of.names], ['alice-test', ['alice-test']]);
  });

  await t.test('the contract refuses taken and too-close names, in plain words', async () => {
    assert.match((await checkAvailable(url, 'alice-test', { contract: CONTRACT })).text, /is taken/);
    assert.match((await checkAvailable(url, 'alice-tes', { contract: CONTRACT })).text, /too close to @alice-test/);
    await assert.rejects(createName({ ...base, provider: provider(), signer: bob, owner: bob.getAddress(), name: 'alice-test' }), /taken\. Nothing was sent/);
  });

  await t.test('a wallet that signs something else is caught before sending', async () => {
    // A "wallet" that signs the free test run honestly, then swaps in another receiver for the
    // real one: the signed transaction no longer matches what was built.
    let calls = 0;
    const sneaky = {
      getAddress: () => bob.getAddress(),
      async signTransaction(tx) {
        calls += 1;
        const copy = JSON.parse(JSON.stringify(tx));
        if (calls === 2) copy.operations[0].call_contract.args = await mintArgs(alice.getAddress(), 'bob-test');
        return bob.signTransaction(copy);
      },
    };
    await assert.rejects(createName({ ...base, provider: provider(), signer: sneaky, owner: bob.getAddress(), name: 'bob-test' }), /not the name that was built \(the name would go to another wallet\)/);
    assert.equal(calls, 2);
    await chain.advanceBlocks(2);
    assert.equal((await lookupName(url, 'bob-test', { contract: CONTRACT })).address, null);
  });

  await t.test('mainnet is refused on a test node, and a mainnet pick on a test node too', async () => {
    await assert.rejects(createName({ ...base, provider: provider(), signer: bob, owner: bob.getAddress(), name: 'bob-two', network: 'mainnet' }), /only the Koinos Nicknames contract/);
    await assert.rejects(createName({ ...base, contract: NICKNAMES_MAINNET, provider: provider(), signer: bob, owner: bob.getAddress(), name: 'bob-two', network: 'mainnet' }), /not Koinos mainnet/);
  });

  await t.test('the web page, in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    await chain.advanceBlocks(61); // frees Mana the mempool held for earlier transactions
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
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!['127.0.0.1', 'api.koinos.io', 'api.koinosblocks.com'].includes(host)) problems.push(`left this computer: ${r.url()}`);
    });
    // Lookups go to the mainnet nodes: answered by the local chain, with the local Nicknames contract.
    let disagree = false;
    for (const node of ['https://api.koinos.io', 'https://api.koinosblocks.com']) {
      await page.route(`${node}/**`, async (route) => {
        const call = JSON.parse(route.request().postData());
        if (call.method !== 'chain.read_contract') return route.abort('failed');
        if (call.params.contract_id === NICKNAMES_MAINNET) call.params.contract_id = CONTRACT;
        // The second node lies about @alice-test (points it at bob).
        if (disagree && node.includes('koinosblocks')) {
          const lie = await mintArgs(bob.getAddress(), 'x');
          return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { result: lie.slice(0, 36) } }) });
        }
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call) });
        return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      });
    }
    // Stand-in for the Kondor extension, signing with Bob's test key.
    let signRequests = 0;
    let abiSeen = null;
    await page.exposeFunction('testWalletSign', async (txJson, abisJson) => {
      signRequests += 1;
      abiSeen = JSON.parse(abisJson);
      return JSON.stringify(await bob.signTransaction(JSON.parse(txJson)));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'test', address: ${JSON.stringify(bob.getAddress())} }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => JSON.parse(await window.testWalletSign(JSON.stringify(tx), JSON.stringify(abis ?? {}))),
        }),
      };`,
    }));

    const site = `http://127.0.0.1:${server.address().port}/names/`;
    await page.goto(`${site}?q=@alice-test`);
    await page.waitForSelector('#look-result.answer');
    assert.match(await page.textContent('#look-result'), new RegExp(`@alice-test points to:${alice.getAddress()}`));
    await page.click('#look-result button.copy-small');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), alice.getAddress());
    // An address shows its names.
    await page.fill('#q', alice.getAddress());
    await page.click('#lookup button');
    await page.waitForFunction(() => /Main name: @alice-test/.test(document.querySelector('#look-result').textContent));
    // Nobody has it; a look-alike letter; a name using a trusted word.
    await page.fill('#q', '@nobody-here');
    await page.click('#lookup button');
    await page.waitForFunction(() => /Nobody has @nobody-here/.test(document.querySelector('#look-result').textContent));
    await page.click('#look-result button:has-text("Get @nobody-here")');
    assert.equal(await page.inputValue('#new-name'), 'nobody-here', 'a free name goes straight into the form');
    assert.ok(await page.locator('#new-name').isVisible(), 'and that part shows');
    await page.click('.paths [data-name="find"]');
    await page.fill('#q', '@аlice-test'); // Cyrillic а
    await page.click('#lookup button');
    await page.waitForFunction(() => /cannot be a real @name/.test(document.querySelector('#look-result').textContent));
    await page.fill('#q', 'koinos-support');
    await page.click('#lookup button');
    await page.waitForFunction(() => /does not prove who owns it/.test(document.querySelector('#look-result').textContent));
    // Two nodes disagree: the name is not shown.
    disagree = true;
    await page.fill('#q', 'alice-test');
    await page.click('#lookup button');
    await page.waitForFunction(() => /do not agree/.test(document.querySelector('#look-result').textContent));
    assert.doesNotMatch(await page.textContent('#look-result'), /1[1-9A-HJ-NP-Za-km-z]{25,}/);
    disagree = false;

    // Create @bob-page on the "other node" (the local chain), with the stand-in Kondor.
    await page.click('.paths [data-name="mine"]');
    assert.ok(await page.locator('#q').isHidden(), 'one job at a time');
    await page.click('details.advanced > summary');
    await page.selectOption('#network', 'custom');
    assert.match(await page.textContent('#where'), /test chain/);
    await page.fill('#custom-url', url);
    await page.fill('#contract', CONTRACT);
    await page.click('#connect');
    await page.waitForFunction(() => /Connected: 1/.test(document.querySelector('#connected').textContent));
    await page.fill('#new-name', 'alice-tes');
    await page.click('#check-name');
    await page.waitForFunction(() => /too close to @alice-test/.test(document.querySelector('#create-status').textContent));
    assert.equal(await page.isDisabled('#create'), true);
    await page.fill('#new-name', 'Bob-Page');
    await page.click('#check-name');
    await page.waitForFunction(() => /free to create/.test(document.querySelector('#create-status').textContent));
    assert.equal(await page.textContent('#create'), 'Create @bob-page');
    // Changing the name after the check needs a new check.
    await page.fill('#new-name', 'bob-pagex');
    assert.equal(await page.isDisabled('#create'), true);
    await page.fill('#new-name', 'bob-page');
    await page.click('#check-name');
    await page.waitForFunction(() => /free to create/.test(document.querySelector('#create-status').textContent));
    await page.click('#create');
    await page.waitForFunction(() => /Done: @bob-page is yours/.test(document.querySelector('#create-status').textContent), null, { timeout: 90_000 });
    assert.equal(signRequests, 2); // the free test run, then the real one
    assert.ok(abiSeen?.[CONTRACT]?.methods?.mint, 'Kondor was given the contract ABI');
    assert.equal((await lookupName(url, 'bob-page', { contract: CONTRACT })).address, bob.getAddress());
    assert.deepEqual(problems, []);
  });
});
