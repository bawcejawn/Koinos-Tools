// Proof of when on a real local chain in Docker: real stamps sent, read back with their block time, every refusal; then
// the page in a real browser, with a stand-in wallet that signs with a test key made at run time (memory only).
// Never mainnet. Run it with:  npm run test:proof-of-when  (needs Docker and Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { createReader } from '../../kit/src/chain-read.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { STAMP_TO, checkProof, fingerprint, memoFor, readProofLink } from '../src/proof-of-when.js';
import { sendStamp } from '../src/stamp.js';

const PROJECT = 'koinos-tools-proof-of-when-test';
const RPC_PORT = 8700;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PAGE_NODE = 'http://127.0.0.1:8280';

test('proof of when on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'proof-of-when-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const KOIN = chain.koin.getId();
  const mia = await chain.newAccount({ koin: '10', token: '0' });
  const jo = await chain.newAccount({ koin: '10', token: '0' });
  const reader = createReader({ nodes: [url] });
  const balance = async (who) => BigInt((await chain.koin.functions.balanceOf({ owner: who })).result?.value ?? 0);
  const song = new TextEncoder().encode('Mia\'s song, final mix');
  const SHA = await fingerprint(song);
  const stamp = (extra = {}) => sendStamp({ provider: new TimeoutProvider([url]), signer: mia, from: mia.getAddress(), sha: SHA, network: 'test', koin: KOIN, ...extra });
  const readBack = async (tx, sha = SHA) => {
    let r;
    for (let i = 0; i < 30; i += 1) {
      r = await checkProof(reader, { tx, sha }, { koin: KOIN });
      if (r.ok) return r;
      await chain.advanceBlocks(1);
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    return r;
  };

  let stamped;
  await t.test('Mia stamps her song: 0.00000001 KOIN to the stamp address, the memo holds the fingerprint', async () => {
    const before = await balance(STAMP_TO);
    const steps = [];
    stamped = await stamp({ onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait']);
    assert.equal(await balance(STAMP_TO) - before, 1n);
    const r = await readBack(stamped.transactionId);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.from, mia.getAddress());
    assert.equal(r.sha, SHA);
    assert.equal(r.matches, true);
    assert.equal(r.blockNumber, stamped.blockNumber);
    assert.ok(Math.abs(r.time - Date.now()) < 10 * 60_000, 'the block time is now');
    assert.equal(typeof r.final, 'boolean', 'final once the block is irreversible (the kit keeps about 60 blocks reversible)');
    assert.equal((await checkProof(reader, { tx: stamped.transactionId, sha: 'c'.repeat(64) }, { koin: KOIN })).matches, false);
  });

  await t.test('a plain transfer with another memo or amount is not a stamp', async () => {
    const k = new Contract({ id: KOIN, abi: utils.tokenAbi, signer: jo, provider: new TimeoutProvider([url]) });
    const { transaction } = await k.functions.transfer({ from: jo.getAddress(), to: STAMP_TO, value: '2', memo: memoFor(SHA) }, { rcLimit: '100000000' });
    await transaction.wait('byBlock', 60_000);
    const r = await readBack(transaction.id);
    assert.equal(r.ok, false);
    assert.match(r.why, /not a Proof of when stamp/);
  });

  await t.test('refusals: wrong network, wrong signer, a wallet that changes the memo; nothing is sent', async () => {
    const before = await balance(STAMP_TO);
    await assert.rejects(stamp({ network: 'mainnet' }), /not Koinos mainnet.*Nothing was sent/);
    await assert.rejects(stamp({ from: jo.getAddress() }), /not the wallet that stamps\. Nothing was sent/);
    await assert.rejects(stamp({ sha: 'nope' }), /64 letters/);
    const sneaky = {
      getAddress: () => mia.getAddress(),
      async signTransaction(tx) {
        const signed = await mia.signTransaction(tx);
        // swaps the memo after signing, as a bad wallet could
        const k = new Contract({ id: KOIN, abi: utils.tokenAbi });
        const { operation } = await k.functions.transfer({ from: mia.getAddress(), to: STAMP_TO, value: '1', memo: memoFor('d'.repeat(64)) }, { onlyOperation: true });
        return { ...signed, operations: [operation] };
      },
    };
    await assert.rejects(stamp({ signer: sneaky }), /not the payment that was built \(it has another memo\)\. Nothing was sent/);
    assert.equal(await balance(STAMP_TO), before);
  });

  await t.test('the page: stamp a file with a stand-in wallet, open the proof, drop the same and another file', async () => {
    const { chromium } = await import('playwright');
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    t.after(async () => {
      await browser.close();
      server.close();
    });
    const files = mkdtempSync(join(tmpdir(), 'proof-files-'));
    t.after(() => rmSync(files, { recursive: true, force: true }));
    const songFile = join(files, 'song.txt');
    writeFileSync(songFile, song);
    const otherFile = join(files, 'other.txt');
    writeFileSync(otherFile, 'Someone else\'s song');
    const site = `http://127.0.0.1:${server.address().port}/proof-of-when/`;
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
    page.on('request', (r) => { if (new URL(r.url()).hostname !== '127.0.0.1') problems.push(`left this computer: ${r.url()}`); });
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
      return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    const abisSeen = [];
    await page.exposeFunction('testWalletSign', async (txJson, abisJson) => {
      abisSeen.push(Object.keys(JSON.parse(abisJson)));
      return JSON.stringify(await mia.signTransaction(JSON.parse(txJson)));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'test', address: ${JSON.stringify(mia.getAddress())} }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => JSON.parse(await window.testWalletSign(JSON.stringify(tx), JSON.stringify(abis ?? {}))),
        }),
      };`,
    }));
    await page.goto(`${site}?network=local&steps=all&koin=${KOIN}`);
    assert.match(await page.textContent('#where'), /Local test chain/);
    assert.ok(await page.locator('#check-card').isHidden(), 'no proof card without a proof link');
    await page.click('#review');
    assert.match(await page.textContent('#review-status'), /Connect your wallet first/);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.good');
    await page.click('#review');
    assert.match(await page.textContent('#review-status'), /Pick your file first/);
    await page.setInputFiles('#file', songFile);
    await page.waitForFunction((sha) => document.getElementById('file-status').textContent.includes(sha), SHA);
    await page.fill('#label', 'Mia <b>song</b>');
    await page.click('#review');
    const lines = (await page.locator('#review-lines li').allTextContents()).join('\n');
    assert.match(lines, new RegExp(mia.getAddress()));
    assert.match(lines, /0\.00000001 KOIN/);
    assert.match(lines, new RegExp(memoFor(SHA)));
    assert.match(lines, /"song\.txt"/);
    await page.click('#sign');
    await page.waitForFunction(() => /Stamped in block|Nothing was sent|refused|Could not|failed/i.test(document.getElementById('status').textContent), null, { timeout: 180_000 });
    assert.match(await page.textContent('#status'), /Stamped in block \d+/, problems.join(' | '));
    assert.deepEqual(abisSeen.at(-1), [KOIN], 'the wallet got the built-in token ABI for KOIN only');
    const link = await page.textContent('#proof-link');
    const parts = readProofLink(new URL(link).search);
    assert.equal(parts.sha, SHA);
    assert.equal(parts.label, 'Mia <b>song</b>');
    assert.equal(new URL(link).searchParams.get('network'), 'local');
    assert.equal(new URL(link).searchParams.get('koin'), KOIN);

    for (let i = 0; i < 5; i += 1) await chain.advanceBlocks(1);
    await page.goto(link);
    await page.waitForFunction(() => document.getElementById('check-answer').textContent !== '' || document.querySelector('#check-status.bad'), null, { timeout: 60_000 });
    assert.match(await page.textContent('#check-answer'), /A real stamp from \w+ \d+, \d{4}, .* UTC.*Drop the file below/, await page.textContent('#check-status'));
    assert.match(await page.innerText('#check-answer'), /Stamped by 1\w{25,}/, 'who stamped it stays in sight');
    assert.equal(await page.getAttribute('#check-answer', 'class'), 'answer unsure', 'a block that is not final is not green');
    assert.match(await page.textContent('#check-label'), /Mia <b>song<\/b>/);
    assert.equal(await page.locator('#check-label b').count(), 0, 'the label is text');
    await page.setInputFiles('#check-file', otherFile);
    await page.waitForSelector('#check-match.bad');
    assert.match(await page.textContent('#check-answer'), /NOT the stamped file/);
    await page.setInputFiles('#check-file', songFile);
    await page.waitForFunction(() => /^Same file/.test(document.getElementById('check-match').textContent));
    assert.match(await page.textContent('#check-answer .answer-big'), /^🕒 This is the stamped file, from \w+ \d+, \d{4}, .* UTC, but not final yet$/);

    // Another file picked, or none: the last file's answer does not stay.
    await page.setInputFiles('#check-file', []);
    await page.waitForFunction(() => /^🕒 A real stamp/.test(document.getElementById('check-answer').textContent));
    assert.equal(await page.textContent('#check-match'), '');

    // A changed link (another file's fingerprint) is caught, also when that other file is dropped.
    const changed = new URL(link);
    changed.searchParams.set('sha', await fingerprint(readFileSync(otherFile)));
    await page.goto(changed.href);
    await page.waitForSelector('#check-answer.danger', { timeout: 60_000 });
    assert.match(await page.textContent('#check-answer'), /the link was changed/);
    await page.setInputFiles('#check-file', otherFile);
    await page.waitForFunction(() => /this proves nothing/.test(document.getElementById('check-match').textContent));
    assert.equal(await page.locator('#check-match.good').count(), 0, 'never green against a changed link');
    assert.deepEqual(problems, []);
  });
});
