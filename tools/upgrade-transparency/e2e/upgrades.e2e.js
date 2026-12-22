// The upgrade watcher on a real local chain in Docker, then the web page in a real browser.
// Never touches mainnet: in the browser test, the page's calls to the mainnet node are answered by
// the local chain, and its data files are swapped for local ones. Not part of "npm test".
// Run it with:  npm run test:upgrades  (needs Docker)
// The only transactions are uploads to random test addresses on the local chain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import {
  NOTICE_STANDARD, WATCHLIST_STANDARD, compareStates, noticeStatus, readChainId, readContractState, readTxTime, readUploads,
} from '../src/upgrades.js';
import { recheck } from '../src/recheck.js';

const PROJECT = 'koinos-tools-upgrades-test';
const RPC_PORT = 8360;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The smallest valid .wasm program, with a custom section so each label makes a different program.
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}

test('upgrade watcher on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'upgrades-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

  // v1: all flags off. v2 (an upgrade by the same key): call and transaction flags on.
  const v1 = tinyWasm('upgrade-test-v1');
  const v2 = tinyWasm('upgrade-test-v2');
  const contract = await chain.deployContract(v1);
  const address = contract.getId();
  const upgrade = async (bytecode, flags) => {
    const c = new Contract({ id: address, abi: { methods: {} }, provider: chain.provider, signer: contract.signer, bytecode });
    const { operation } = await c.deploy({ onlyOperation: true, ...flags });
    return chain.send([operation], [contract.signer, chain.genesis]);
  };

  let before;
  await t.test('reads the fingerprint and flags exactly as koilib does', async () => {
    assert.equal(await readChainId(url), info.chainId);
    before = await readContractState(url, address);
    assert.deepEqual(before, { exists: true, codeSha256: sha(v1), system: false, flags: { call: false, transaction: false, upload: false } });
    const k = (await chain.provider.invokeGetContractMetadata(address)).value;
    assert.equal(`0x1220${before.codeSha256}`, k.hash);
    // A plain wallet has no contract; a system contract says so.
    assert.deepEqual(await readContractState(url, info.genesisAddress), { exists: false });
    const koin = await readContractState(url, info.koin.address);
    assert.equal(koin.exists, true);
  });

  let sent;
  await t.test('after an upgrade: new fingerprint and flags, the upload in the history, with its block time', async () => {
    sent = await upgrade(v2, { authorizesCallContract: true, authorizesTransactionApplication: true });
    const after = await readContractState(url, address);
    assert.equal(after.codeSha256, sha(v2));
    assert.deepEqual(after.flags, { call: true, transaction: true, upload: false });
    const changes = compareStates(before, after);
    assert.equal(changes.length, 3, changes.join('\n'));
    const { uploads, complete } = await readUploads(url, address, { pages: 3, pageSize: 2 });
    assert.equal(complete, true);
    assert.deepEqual(uploads.map((u) => u.codeSha256), [sha(v2), sha(v1)]);
    assert.equal(uploads[0].tx, sent.id);
    assert.deepEqual(uploads[0].flags, { call: true, transaction: true, upload: false });
    // The upload's date needs the node's transaction store, which public nodes run but the local
    // kit does not: there the page just leaves the date out (the unit tests cover the decoding).
    try {
      const time = await readTxTime(url, sent.id);
      assert.equal(time.height, Number(sent.blockNumber));
      assert.ok(Math.abs(time.time - Date.now()) < 10 * 60_000, `block time ${time.time}`);
    } catch (e) {
      assert.match(e.message, /internal server error|not found|Unable to translate/i);
      t.diagnostic('no transaction store on this node: upload dates not checked here');
    }
  });

  const localList = (known) => ({
    standard: WATCHLIST_STANDARD, network: 'local', chainId: info.chainId, updated: today,
    contracts: [{ address, name: 'Test contract', group: 'app', app: { url: 'https://example.com/app', demo: 'https://example.com/demo' }, known }],
  });
  const localNotices = () => ({
    standard: NOTICE_STANDARD, network: 'local', chainId: info.chainId, updated: today,
    notices: [{
      id: 'test-upgrade', kind: 'upgrade', name: 'Test contract v2', project: 'Test project', summary: 'The test upgrade.',
      contract: address, status: 'announced', announced: yesterday,
      // The promised date has passed (since AB-131, new code before it is a broken promise).
      notBefore: `${today}T00:00Z`,
      from: { codeSha256: sha(v1) }, to: { codeSha256: sha(v2) }, links: { announcement: 'https://example.com/post' },
      app: { url: 'https://example.com/app', demo: 'https://example.com/demo' },
    }],
  });

  await t.test('recheck() passes when recorded, catches the change, and follows the notice', async () => {
    const quiet = () => {};
    const now = await readContractState(url, address);
    const known = { codeSha256: now.codeSha256, system: false, flags: now.flags, checked: today };
    const good = await recheck({ list: localList(known), notices: localNotices(), nodes: [url], log: quiet });
    // The local chain's system names are not on the list: those are reported, nothing else.
    assert.deepEqual(good.problems.filter((p) => !p.startsWith('system contract')), []);
    assert.ok(good.notes.includes('notice test-upgrade: Done: the announced code is running now.'), good.notes.join('\n'));
    const old = { ...known, codeSha256: sha(v1), flags: { call: false, transaction: false, upload: false } };
    const bad = await recheck({ list: localList(old), nodes: [url], log: quiet });
    assert.equal(bad.problems.filter((p) => p.includes(address)).length, 3, bad.problems.join('\n'));
    assert.equal(bad.updates[0].known.codeSha256, sha(v2));
    // An upload of something not announced is a problem.
    await upgrade(tinyWasm('upgrade-test-v3'), {});
    const surprise = await recheck({ list: localList(null), notices: localNotices(), nodes: [url], log: quiet });
    assert.ok(surprise.problems.includes('notice test-upgrade: Warning: the code changed, but not to the announced code.'), surprise.problems.join('\n'));
    assert.equal(noticeStatus(localNotices().notices[0], await readContractState(url, address)).key, 'unexpected');
    // A list for another chain is never checked against this one.
    await assert.rejects(recheck({ list: { ...localList(known), network: 'mainnet', chainId: MAINNET_CHAIN_ID }, nodes: [url], log: quiet }), /no node/);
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
      // The page keeps reading in the background (upload dates); once the test is over, its
      // late calls are simply dropped.
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        await route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    // Local data files instead of the mainnet ones. The recorded state is v2, so the page must say
    // "changed" (the chain runs v3 now).
    const known = { codeSha256: sha(v2), system: false, flags: { call: true, transaction: true, upload: false }, checked: today };
    await page.route('**/upgrade-transparency/watchlist.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(localList(known)) }));
    await page.route('**/upgrade-transparency/notices.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(localNotices()) }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/upgrade-transparency/`);
    await page.waitForFunction(() => document.querySelectorAll('#address-contracts option').length > 3);

    // Coming up: the notice card, with its app and demo links, and the live warning.
    await page.waitForFunction(() => /not to the announced code/.test(document.querySelector('#notices')?.textContent ?? ''));
    const card = await page.textContent('#notices');
    assert.match(card, /Test contract v2/);
    assert.equal(await page.getAttribute('#notices a[href="https://example.com/demo"]', 'rel'), 'noopener noreferrer');
    assert.match(await page.textContent('#notices a[href="https://example.com/demo"]'), /^Demo$/);

    // Watched contracts: changed since recorded.
    await page.waitForFunction(() => /Changed since/.test(document.querySelector('#watched')?.textContent ?? ''));
    assert.match(await page.textContent('#watched'), /Code changed: was/);
    assert.match(await page.textContent('#watched'), /Owner key/);

    await page.waitForFunction(() => /1 changed since we last looked/.test(document.querySelector('#watch-summary')?.textContent ?? ''));

    // Check a contract via its Details button: fingerprint, rule in words, and its three uploads.
    await page.click(`[data-check="${address}"]`);
    await page.waitForFunction(() => /Code uploads/.test(document.querySelector('#answer')?.textContent ?? ''));
    const answer = await page.textContent('#answer');
    assert.match(answer, /Whoever holds the key of this address can replace its code at any time/);
    assert.equal(await page.locator('#answer li a[href*="koinosscan.com/tx/"]').count(), 3);
    assert.match(answer, /\(running now\)/);
    assert.match(answer, /Yes\. Whoever holds its key can\./, 'the question is answered in one line first');
    await page.click('#answer .dev-details > summary');
    await page.click('#answer [data-copy-text]');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sha(tinyWasm('upgrade-test-v3')));

    // A wallet, and a typo.
    await page.fill('#address', info.genesisAddress);
    await page.click('#check');
    await page.waitForFunction(() => /No contract runs at this address/.test(document.querySelector('#answer')?.textContent ?? ''));
    await page.fill('#address', `${address.slice(0, -1)}${address.endsWith('a') ? 'b' : 'a'}`);
    await page.click('#check');
    await page.waitForFunction(() => /Could not read it/.test(document.querySelector('#answer')?.textContent ?? ''));

    // A link opens one contract by itself.
    await page.goto(`${base}/upgrade-transparency/?address=${address}`);
    await page.waitForFunction(() => /Code uploads/.test(document.querySelector('#answer')?.textContent ?? ''));
    assert.match(await page.textContent('#answer'), /Test contract/);

    // The demo button reads KOIN's mainnet address, which does not exist here: an honest answer.
    await page.click('#demos button:first-child');
    await page.waitForFunction(() => /No contract runs|Could not read/.test(document.querySelector('#answer')?.textContent ?? ''));

    await page.waitForLoadState('networkidle');
    assert.deepEqual(problems, []);
    assert.ok(nodeCalls.length > 0);
    for (const m of nodeCalls) assert.match(m, /^(chain\.invoke_system_call|account_history\.get_account_history|transaction_store\.get_transactions_by_id|block_store\.get_blocks_by_id)$/);
  });
});
