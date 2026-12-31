// Contract source verification on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet. Not part of "npm test". Run it with:  npm run test:source-verification
// (needs Docker and git).
//
// The whole path is tested: a source repository (made here) is rebuilt from scratch in Docker,
// the same program is deployed on the local chain, and the chain's fingerprint is compared with
// the record. Then the contract is upgraded, and the check must say "changed".
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Contract } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { KOIN_WASM_SHA256, METADATA_CONTRACT, TOKEN_WASM_SHA256 } from '../../local-chain/src/assets.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { STANDARD, buildIndex, checkContract, readCodeInfo } from '../src/verify.js';
import { rebuild } from '../src/node/rebuild.js';
import { localRegistry } from '../src/node/cli.js';

const PROJECT = 'koinos-tools-source-verification-test';
const RPC_PORT = 8330;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
// The same pinned Node image a real record would use.
const IMAGE = 'node:22.12.0-bookworm@sha256:0e910f435308c36ea60b4cfd7b80208044d77a074d16b768a81901ce938a62dc';

// A tiny but valid WebAssembly program: the header plus one custom section named `label`.
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The "contract source": a build script that writes the program. Committed to a git repository.
function makeSourceRepo(dir, label) {
  mkdirSync(join(dir, 'contract'), { recursive: true });
  writeFileSync(join(dir, 'contract', 'build.js'), [
    "const fs = require('fs');",
    "fs.mkdirSync('build', { recursive: true });",
    `const name = Buffer.from(${JSON.stringify(label)});`,
    'fs.writeFileSync(\'build/contract.wasm\', Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]));',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'contract', 'package.json'), '{ "name": "tiny", "private": true }\n');
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('add', '-A');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'tiny contract');
  return git('rev-parse', 'HEAD');
}

test('source verification on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'sv-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 5000 });

  await t.test('the chain gives each contract\'s real code fingerprint, the way mainnet does', async () => {
    const token = await readCodeInfo(provider, info.testToken.address);
    assert.equal(token.codeSha256, TOKEN_WASM_SHA256);
    assert.equal(token.system, false);
    const koin = await readCodeInfo(provider, info.koin.address);
    assert.equal(koin.codeSha256, KOIN_WASM_SHA256);
    assert.equal(koin.system, true);
    const meta = await readCodeInfo(provider, info.metadataContract);
    assert.equal(meta.codeSha256, METADATA_CONTRACT.sha256);
    assert.equal(await readCodeInfo(provider, info.genesisAddress), null, 'a normal wallet has no code');
  });

  const label = `koinos-tools-e2e-${Date.now()}`;
  const program = tinyWasm(label);
  const sourceDir = mkdtempSync(join(tmpdir(), 'sv-source-'));
  const recordsDir = mkdtempSync(join(tmpdir(), 'sv-records-'));
  t.after(() => {
    rmSync(sourceDir, { recursive: true, force: true });
    rmSync(recordsDir, { recursive: true, force: true });
  });
  const commit = makeSourceRepo(sourceDir, label);
  const record = {
    standard: STANDARD,
    codeSha256: sha(program),
    name: 'Tiny test contract <img src=x onerror="window.hacked=1">',
    license: 'MIT',
    source: { repo: 'https://github.com/example/tiny-contract', commit },
    build: {
      image: IMAGE,
      workdir: 'contract',
      install: [['node', '--version']],
      command: ['node', 'build.js'],
      output: 'contract/build/contract.wasm',
    },
    app: { url: 'https://tiny.example.com/app', demo: 'https://tiny.example.com/app?demo=1', site: 'https://tiny.example.com/' },
  };

  await t.test('the source rebuilds from scratch in Docker to exactly the recorded fingerprint', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'sv-work-'));
    try {
      const result = await rebuild(record, { workDir, repoUrl: pathToFileURL(sourceDir).href, log: (m) => t.diagnostic(m) });
      assert.equal(result.actual, record.codeSha256);
      assert.equal(result.match, true);
      // A record that claims another fingerprint for the same source is caught.
      const wrong = { ...record, codeSha256: TOKEN_WASM_SHA256 };
      const again = await rebuild(wrong, { workDir: join(workDir, 'again'), repoUrl: pathToFileURL(sourceDir).href });
      assert.equal(again.match, false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  // Deploy the program, and publish its record (with this address as a known deployment).
  const tiny = await chain.deployContract(program);
  const address = tiny.getId();
  const published = { ...record, deployments: [{ network: 'mainnet', address }] };
  writeFileSync(join(recordsDir, `${record.codeSha256}.json`), JSON.stringify(published, null, 2));
  writeFileSync(join(recordsDir, 'index.json'), JSON.stringify(buildIndex([published]), null, 2));
  const records = localRegistry(recordsDir);

  await t.test('the deployed program is verified; other contracts are not', async () => {
    const verified = await checkContract({ provider, address, records, network: 'test' });
    assert.equal(verified.status, 'verified');
    assert.equal(verified.knownDeployment, false, 'deployments are mainnet addresses');
    const listed = await checkContract({ provider, address, records, network: 'mainnet' });
    assert.equal(listed.knownDeployment, true);
    assert.equal(verified.codeSha256, record.codeSha256);
    assert.equal(verified.record.source.commit, commit);
    const token = await checkContract({ provider, address: info.testToken.address, records, network: 'test' });
    assert.equal(token.status, 'not-verified');
    const wallet = await checkContract({ provider, address: info.genesisAddress, records, network: 'test' });
    assert.equal(wallet.status, 'not-a-contract');
  });

  await t.test('after an upgrade to other code, the same address is "changed", not verified', async () => {
    const upgraded = new Contract({ id: address, abi: { methods: {} }, provider: chain.provider, signer: tiny.signer, bytecode: tinyWasm(`${label}-v2`) });
    const { operation } = await upgraded.deploy({ onlyOperation: true });
    await chain.send([operation], [tiny.signer, chain.genesis]);
    const after = await readCodeInfo(provider, address);
    assert.equal(after.codeSha256, sha(tinyWasm(`${label}-v2`)));
    // "changed" uses mainnet deployments, so pretend this node is mainnet for the record lookup only.
    const changed = await checkContract({ provider, address, records, network: 'mainnet' });
    assert.equal(changed.status, 'changed');
    assert.equal(changed.earlier[0].codeSha256, record.codeSha256);
  });

  await t.test('the web page shows verified, not verified and a file match in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    // A second copy of the program, at a new address, for the page to find verified.
    const second = await chain.deployContract(program);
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
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      // A fingerprint with no record is a 404 by design; the browser logs it.
      if (m.type() === 'error' && !/status of 404/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) problems.push(`left this computer: ${r.url()}`);
    });
    // The page reads records from the site; serve the test record there.
    await page.route(`**/source-verification/records/${record.codeSha256}.json`, (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify(record),
    }));

    await page.route('**/source-verification/records/index.json', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify((() => { const i = buildIndex([record]); i.records[0].deployments = [{ network: 'mainnet', address: '1A5BmMqV5jN5zBrdkhQumAfDZBzXLPBeN9' }]; return i; })()),
    }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/source-verification/`);
    // The list of verified contracts, with app, demo and website links (site names shown).
    await page.waitForFunction(() => /Tiny test contract/.test(document.querySelector('#verified-list').textContent));
    const listLinks = await page.$$eval('#verified-list a', (as) => as.map((a) => [a.textContent, a.getAttribute('href'), a.rel]));
    assert.deepEqual(listLinks, [
      ['Open the app (tiny.example.com)', 'https://tiny.example.com/app', 'noopener noreferrer'],
      ['Try the demo (tiny.example.com)', 'https://tiny.example.com/app?demo=1', 'noopener noreferrer'],
      ['Project website (tiny.example.com)', 'https://tiny.example.com/', 'noopener noreferrer'],
    ]);
    assert.equal(await page.$$eval('#verified-list img', (i) => i.length), 0);
    // Each mainnet address in the list has a one-tap Check it button (not pressed here: it would read mainnet).
    assert.equal(await page.locator('#verified-list button.pick-verified').count(), 1);
    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);

    // Not a contract.
    await page.fill('#address', info.genesisAddress);
    await page.click('#check');
    await page.waitForFunction(() => /normal wallet/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });

    // Not verified (the test token: no record on the site).
    await page.fill('#address', info.testToken.address);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])', { timeout: 30_000 });
    assert.match(await page.textContent('#verdict'), /^Not verified: there is no public source/);
    assert.equal((await page.textContent('#fingerprint')).trim(), TOKEN_WASM_SHA256);

    // Verified, with the record's name shown as text (no HTML from a record ever runs).
    await page.fill('#address', second.getId());
    await page.click('#check');
    await page.waitForFunction(() => /^Verified/.test(document.querySelector('#verdict').textContent), null, { timeout: 30_000 });
    // Same code as the record, but this address is not one of its listed deployments: maybe a copy.
    assert.equal(await page.textContent('#verdict'), `Verified code: the same code as "${record.name}"`);
    assert.equal(await page.locator('#verdict .verified-stamp').count(), 0, 'a possible copy gets no stamp');
    assert.match(await page.textContent('#details'), /cannot tell whether this is the original or a copy/);
    assert.equal((await page.textContent('#fingerprint')).trim(), record.codeSha256);
    assert.equal(await page.$$eval('#details img', (i) => i.length), 0);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    // Only the source link: the record's app links are not shown for an address it does not list.
    const hrefs = await page.$$eval('#details a', (as) => as.map((a) => a.getAttribute('href')));
    assert.deepEqual(hrefs, [`https://github.com/example/tiny-contract/tree/${commit}/contract`]);
    assert.match(await page.textContent('#details pre'), /node --version\nnode build\.js/);

    // A record that is the public source PLUS a change: the page shows the change, as text, and never says "public source" alone.
    const changed = await browser.newPage();
    changed.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    const edited = { ...record, source: { ...record.source, edits: [{ file: 'contract/index.ts', find: 'old line', replace: '<img src=x onerror="window.hacked=1">' }] } };
    await changed.route(`**/source-verification/records/${record.codeSha256}.json`, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(edited) }));
    await changed.route('**/source-verification/records/index.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(buildIndex([edited])) }));
    await changed.goto(`${base}/source-verification/`);
    await changed.waitForFunction(() => /public source plus a small change/.test(document.querySelector('#verified-list').textContent));
    await changed.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; }));
    await changed.selectOption('#network', 'custom');
    await changed.fill('#custom-url', chain.rpcUrl);
    await changed.fill('#address', second.getId());
    await changed.click('#check');
    await changed.waitForSelector('#edits', { timeout: 30_000 });
    assert.match(await changed.textContent('#plainly'), /with one small change, shown below.*has not published that change/);
    assert.match(await changed.textContent('#edits'), /In contract\/index\.ts, this:.*old line.*<img src=x/s);
    assert.equal(await changed.locator('#details img').count(), 0);
    assert.equal(await changed.evaluate(() => window.hacked), undefined);
    await changed.close();

    // A .wasm file: same code, then different code.
    const files = mkdtempSync(join(tmpdir(), 'sv-files-'));
    tt.after(() => rmSync(files, { recursive: true, force: true }));
    writeFileSync(join(files, 'same.wasm'), program);
    writeFileSync(join(files, 'other.wasm'), tinyWasm('other'));
    writeFileSync(join(files, 'not.wasm'), 'hello');
    await page.setInputFiles('#wasm', join(files, 'same.wasm'));
    await page.waitForFunction(() => /Same code/.test(document.querySelector('#file-status').textContent));
    assert.equal((await page.textContent('#file-fingerprint')).trim(), record.codeSha256);
    await page.setInputFiles('#wasm', join(files, 'other.wasm'));
    await page.waitForFunction(() => /Different code/.test(document.querySelector('#file-status').textContent));
    await page.setInputFiles('#wasm', join(files, 'not.wasm'));
    await page.waitForFunction(() => /not a \.wasm file/.test(document.querySelector('#file-status').textContent));

    // A damaged record is never shown as verified.
    const damaged = await browser.newPage();
    await damaged.route(`**/source-verification/records/${record.codeSha256}.json`, (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ ...record, codeSha256: TOKEN_WASM_SHA256 }),
    }));
    await damaged.goto(`${base}/source-verification/`);
    await damaged.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await damaged.selectOption('#network', 'custom');
    await damaged.fill('#custom-url', chain.rpcUrl);
    await damaged.fill('#address', second.getId());
    await damaged.click('#check');
    await damaged.waitForFunction(() => /damaged/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    assert.equal(await damaged.isHidden('#result'), true);
    await damaged.close();

    assert.deepEqual(problems, []);
  });
});
