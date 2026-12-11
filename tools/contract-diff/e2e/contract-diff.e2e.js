// Contract diff on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: the page's calls to the mainnet node are answered by the local chain.
// Not part of "npm test". Run it with:  npm run test:contract-diff  (needs Docker)
// The only transactions are uploads to random test addresses on the local chain (test keys made at
// run time, in memory only).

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
import { compareVersions, readCurrent, readVersions } from '../src/diff.js';

const PROJECT = 'koinos-tools-contract-diff-test';
const RPC_PORT = 8390;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The smallest valid .wasm program, with a custom section so each label (and length) makes a
// different program.
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}

const ABI1 = { methods: {
  name: { entry_point: 0x82a3537f, argument: 'test.name_args', return: 'test.str', read_only: true },
  balance_of: { entry_point: 0x5c721497, argument: 'test.bal_args', return: 'test.u64', read_only: true },
  old_fn: { entry_point: 0x11111111, argument: '', return: '', read_only: false },
} };
const ABI2 = { methods: {
  name: { entry_point: 0x82a3537f, argument: 'test.name_args', return: 'test.str', read_only: true },
  balance_of: { entry_point: 0x5c721497, argument: 'test.bal_args', return: 'test.u64', read_only: false },
  new_fn: { entry_point: 0x11111111, argument: '', return: '', read_only: false },
  mint: { entry_point: 0xdc6f17bb, argument: 'test.mint_args', return: '', read_only: false },
} };

test('contract diff on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'contract-diff-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;

  // v1 with ABI1; v2 (new code, ABI2, gains the "call" right); v3 (longer code, same ABI2, rights kept).
  const v1 = tinyWasm('contract-diff-v1');
  const v2 = tinyWasm('contract-diff-v2');
  const v3 = tinyWasm('contract-diff-v3-longer');
  const contract = await chain.deployContract(v1, ABI1);
  const address = contract.getId();
  const upload = async (bytecode, abi, flags = {}) => {
    const c = new Contract({ id: address, abi: { methods: {} }, provider: chain.provider, signer: contract.signer, bytecode });
    const { operation } = await c.deploy({ onlyOperation: true, abi: JSON.stringify(abi), ...flags });
    return chain.send([operation], [contract.signer, chain.genesis]);
  };
  // deployContract may not attach the ABI: upload v1 again with it, so the first version surely has it.
  await upload(v1, ABI1);
  await upload(v2, ABI2, { authorizesCallContract: true });
  await upload(v3, ABI2, { authorizesCallContract: true });
  // A second contract running the same code as v1.
  const twin = await chain.deployContract(v1, ABI1);

  // account_history indexes a block a moment after the chain accepts it: poll.
  async function versionsOf(addr, want) {
    for (let i = 0; i < 60; i += 1) {
      const r = await readVersions(url, addr);
      if (r.versions.length >= want) return r;
      await new Promise((r2) => setTimeout(r2, 1000));
    }
    throw new Error(`history of ${addr} never showed ${want} uploads`);
  }

  await t.test('reads every version, newest first, with code, size, rights and ABI', async () => {
    const { versions, complete } = await versionsOf(address, 4);
    assert.equal(complete, true);
    assert.deepEqual(versions.map((v) => v.codeSha256), [sha(v3), sha(v2), sha(v1), sha(v1)]);
    assert.deepEqual(versions.map((v) => v.size), [v3.length, v2.length, v1.length, v1.length]);
    assert.equal(versions[0].flags.call, true);
    assert.equal(versions[2].flags.call, false);
    assert.ok(versions[1].abi.methods.mint);
    assert.ok(versions[2].abi.methods.old_fn);
  });

  await t.test('compares versions the way the page shows them', async () => {
    const { versions } = await versionsOf(address, 4);
    const now = await readCurrent(url, address, { versions });
    assert.equal(now.codeSha256, sha(v3));
    assert.equal(now.flags.call, true);
    const step = compareVersions(versions[2], versions[1]); // v1 -> v2
    assert.equal(step.level, 'warning');
    const text = step.notes.join('\n');
    assert.match(text, /Rights gained/);
    assert.match(text, /Functions added: mint/);
    assert.match(text, /renamed: old_fn to new_fn/);
    assert.match(text, /Was read only, now can change things: balance_of/);
    const last = compareVersions(versions[1], now); // v2 -> v3
    assert.equal(last.level, 'changed');
    assert.equal(last.size.change, v3.length - v2.length);
    assert.match(last.notes.join('\n'), /The functions \(ABI\) look the same: the change is inside the code/);
    // Two contracts with the same code.
    const twinNow = await readCurrent(url, twin.getId());
    assert.equal(compareVersions(twinNow, { ...versions[2], flags: twinNow.flags }).sameCode, true);
    // A plain wallet has no contract.
    assert.deepEqual(await readCurrent(url, info.genesisAddress), { exists: false });
  });

  await t.test('the web page, in a real browser', async (tt) => {
    const { chromium } = await import('playwright');
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const page = await browser.newPage();
    const problems = [];
    const methods = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    // Anything else on the internet: offline. The mainnet node: answered by the local chain.
    await page.route('**/*', (route) => (route.request().url().startsWith('http://127.0.0.1') ? route.continue() : route.abort('internetdisconnected')));
    await page.route('https://api.koinos.io/**', async (route) => {
      const body = route.request().postData();
      methods.push(JSON.parse(body).method);
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        await route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    const base = `http://127.0.0.1:${server.address().port}/contract-diff/`;

    await page.goto(base);
    // Both boxes suggest the known contracts by name (from this site's own list).
    await page.waitForFunction(() => document.querySelectorAll('#first-contracts option').length > 3);
    assert.equal(await page.getAttribute('#second', 'list'), 'first-contracts');
    await page.fill('#first', address);
    await page.click('#lookup button[type=submit]');
    await page.waitForSelector('#result-box:not([hidden])');
    assert.equal(await page.locator('#versions tr').count(), 4);
    // A link to share the result opens the same comparison.
    await page.waitForSelector('#share-row button');
    assert.equal(await page.getAttribute('#share-row button', 'data-copy-text'), `${base}?a=${address}`);
    assert.match(await page.textContent('#versions tr:first-child'), /Version 4 \(now\)/);
    assert.match(await page.textContent('#summary'), /These are different/);
    assert.match(await page.textContent('#summary'), /look the same: the change is inside the code/);

    // Pick version 2 (v1 with ABI) -> version 3 (v2): the warning.
    await page.selectOption('#pick-a', '2');
    await page.selectOption('#pick-b', '1');
    await page.click('#pick button[type=submit]');
    const summary = await page.textContent('#summary');
    assert.match(summary, /Look closely: this change gives the contract more power/);
    assert.match(summary, /Rights gained/);
    assert.match(await page.textContent('#details'), /Functions added\s*mint \(can change things, 0xdc6f17bb\)/);
    assert.equal(await page.getAttribute('#summary', 'class'), 'answer danger');
    // Shareable link.
    assert.equal(new URL(page.url()).searchParams.get('a'), address);

    // Two different contracts (the twin runs v1; the first contract runs v3 now).
    await page.goto(`${base}?a=${twin.getId()}&b=${address}`);
    await page.waitForSelector('#result-box:not([hidden])');
    assert.match(await page.textContent('#summary'), /Different code/);
    await page.fill('#first', twin.getId());
    await page.fill('#second', '');
    await page.click('#lookup button[type=submit]');
    await page.waitForFunction(() => /Only one version found/.test(document.querySelector('#status').textContent));

    // A typo and a plain wallet: plain words.
    await page.fill('#first', `${address.slice(0, -1)}${address.endsWith('z') ? 'y' : 'z'}`);
    await page.click('#lookup button[type=submit]');
    await page.waitForFunction(() => /typo|not a Koinos address/.test(document.querySelector('#status').textContent));
    await page.fill('#first', info.genesisAddress);
    await page.click('#lookup button[type=submit]');
    await page.waitForFunction(() => /No contract runs at this address/.test(document.querySelector('#status').textContent));

    assert.ok(methods.every((m) => !/submit|upload/.test(m)), methods.join(','));
    assert.deepEqual(problems, []);
  });
});
