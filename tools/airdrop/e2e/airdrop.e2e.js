// The airdrop tool on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet. Not part of "npm test". Run it with:  npm run test:airdrop  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory
// only. In the browser test, a stand-in for the Kondor extension forwards each signing request to
// this test process, where the throwaway test key signs it, the same way Kondor would.
//
// The kit's test token TKN (Koinos Box KCS-4 3.0.0) has no verified source, so with the site's real
// lists it fails the audit gate, as it should. To test sending, the gate is given a copy of the
// source-verification list with a test-only record for TKN's code fingerprint.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Signer, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { auditToken } from '../src/audit.js';
import { parseRecipients, toBatches, totalOf } from '../src/plan.js';
import { AirdropError, batchSizeFor, measureBatch, readBlockLimits, resolveUnknown, sendAirdrop } from '../src/send.js';

const PROJECT = 'koinos-tools-airdrop-test';
const RPC_PORT = 8390;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const read = (p) => JSON.parse(readFileSync(join(SITE, p), 'utf8'));

test('airdrop on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'airdrop-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });

  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 10_000 });
  const url = chain.rpcUrl;
  const TKN = info.testToken.address;
  const tkn = new Contract({ id: TKN, abi: utils.tokenAbi, provider });
  const balanceOf = async (owner) => BigInt((await tkn.functions.balanceOf({ owner })).result?.value ?? '0');
  const fresh = (n) => Array.from({ length: n }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());

  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  alice.provider = provider;
  const A = alice.getAddress();

  const realFiles = { tokenList: read('token-list/mainnet.json'), sourceIndex: read('source-verification/records/index.json') };
  let tknSha;

  await t.test('the gate refuses TKN with the real lists: nobody verified its code', async () => {
    const r = await auditToken({ url, token: TKN, files: realFiles, network: 'test' });
    assert.equal(r.pass, false);
    assert.equal(r.info.symbol, 'TKN');
    assert.match(r.checks.find((c) => c.id === 'code').title, /Nobody has checked/);
    tknSha = r.codeSha256;
    assert.match(tknSha, /^[0-9a-f]{64}$/);
    await assert.rejects(auditToken({ url, token: TKN, files: realFiles, network: 'mainnet' }), /not on Koinos mainnet/);
  });

  const testIndex = { ...realFiles.sourceIndex, records: [...realFiles.sourceIndex.records, { codeSha256: tknSha, name: 'TEST ONLY: Koinos Box token', deployments: [] }] };
  const files = { ...realFiles, sourceIndex: testIndex };

  await t.test('with a record for its code, TKN passes; a plain wallet never does', async () => {
    const r = await auditToken({ url, token: TKN, files, network: 'test' });
    assert.equal(r.pass, true, JSON.stringify(r.checks));
    assert.equal(r.checkedBy, 'source');
    const wallet = await auditToken({ url, token: A, files, network: 'test' });
    assert.equal(wallet.pass, false);
  });

  let rcPerTransfer;
  let batchSize;
  await t.test('the free test run: 100 transfers do not fit in one transaction, 40 do', async () => {
    const big = (await parseRecipients(fresh(100).join('\n'), { decimals: 8, sameAmount: '1' })).rows;
    await assert.rejects(measureBatch({ provider, signer: alice, network: 'test', token: TKN, sender: A, batch: big }), (e) => e instanceof AirdropError && e.kind === 'too_big');
    const m = await measureBatch({ provider, signer: alice, network: 'test', token: TKN, sender: A, batch: big.slice(0, 40) });
    rcPerTransfer = m.rcPerTransfer;
    t.diagnostic(`Mana per transfer: ${rcPerTransfer} rc`);
    assert.ok(rcPerTransfer > 100_000n && rcPerTransfer < 10_000_000n);
    // 40 fit in one transaction, but two of them do not fit in one block: batches use at most a
    // third of a block.
    batchSize = batchSizeFor(rcPerTransfer, await readBlockLimits(provider));
    t.diagnostic(`batch size: ${batchSize}`);
    assert.ok(batchSize >= 20 && batchSize < 40, String(batchSize));
  });

  await t.test('90 recipients in 4 transactions, sent back to back without waiting for blocks', async () => {
    const recipients = fresh(90);
    const text = recipients.map((a, i) => `${a}, ${(i % 3) + 1}.5`).join('\n');
    const { rows, errors } = await parseRecipients(text, { decimals: 8, exclude: [A, TKN] });
    assert.deepEqual(errors, []);
    const batches = toBatches(rows, batchSize);
    assert.equal(batches.length, 4);
    const before = await balanceOf(A);
    await chain.pauseBlocks();
    let pendingAtOnce = 0;
    const progress = await sendAirdrop({
      provider, signer: alice, network: 'test', token: TKN, sender: A, batches, codeSha256: tknSha, readUrl: url, rcPerTransfer,
      onStep: async ({ step }) => {
        if (step === 'wait' && pendingAtOnce === 0) {
          pendingAtOnce = (await provider.call('mempool.get_pending_transactions', { limit: '500' }).catch(() => ({}))).pending_transactions?.length ?? -1;
          await chain.resumeBlocks();
        }
      },
    });
    t.diagnostic(`waiting in the mempool at once: ${pendingAtOnce}`);
    assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed', 'confirmed']);
    assert.ok(progress.every((p) => p.eventsChecked && p.short.length === 0));
    assert.equal(pendingAtOnce, 4, 'all four were waiting in the mempool at once');
    // All four were accepted before any block: the nonces count up from the pending nonce.
    assert.deepEqual(progress.map((p) => BigInt(p.nonce) - BigInt(progress[0].nonce)), [0n, 1n, 2n, 3n]);
    // They did not all fit in one block: the chain's limit spread them over at least two.
    assert.ok(new Set(progress.map((p) => p.blockNumber)).size >= 2);
    for (const r of rows) assert.equal(await balanceOf(r.address), r.amount, r.address);
    assert.equal(before - (await balanceOf(A)), totalOf(rows));

    // Asked again: everything was confirmed, nothing is sent twice.
    const again = await resolveUnknown({ provider, sender: A, progress });
    assert.equal(again.waiting, false);
    assert.ok(progress.every((p) => p.status === 'confirmed'));
  });

  await t.test('a batch left "unknown" that did go through is not sent again', async () => {
    const rows = (await parseRecipients(fresh(3).join('\n'), { decimals: 8, sameAmount: '2' })).rows;
    const batches = toBatches(rows, 3);
    const progress = await sendAirdrop({ provider, signer: alice, network: 'test', token: TKN, sender: A, batches, codeSha256: tknSha, readUrl: url, rcPerTransfer });
    // Pretend the page closed before it heard back.
    progress[0] = { ...progress[0], status: 'unknown' };
    const r = await resolveUnknown({ provider, sender: A, progress });
    assert.equal(r.check, 0);
    assert.equal(progress[0].status, 'confirmed', 'found in its block by its own transaction id');
    assert.equal(typeof progress[0].final, 'boolean');
    // Continuing settles it the same way first, and sends nothing again.
    progress[0] = { ...progress[0], status: 'unknown' };
    const before = await balanceOf(A);
    await sendAirdrop({ provider, signer: alice, network: 'test', token: TKN, sender: A, batches, codeSha256: tknSha, readUrl: url, rcPerTransfer, progress });
    assert.equal(progress[0].status, 'confirmed');
    assert.equal(await balanceOf(A), before, 'nothing was sent twice');
    for (const r of rows) assert.equal(await balanceOf(r.address), r.amount);
  });

  await t.test('more than the wallet holds: the batch that fails in its block is reported failed', async () => {
    const poor = await chain.newAccount({ koin: '100', token: '1' });
    poor.provider = provider;
    const P = poor.getAddress();
    const rows = (await parseRecipients(fresh(2).join('\n'), { decimals: 8, sameAmount: '1' })).rows;
    const batches = toBatches(rows, 1);
    const progress = batches.map(() => null);
    // Both are accepted (each is checked against the last block, where 1 TKN is still there), but the
    // second fails in the block. It must be reported as failed, never as done.
    await chain.pauseBlocks();
    const run = sendAirdrop({ provider, signer: poor, network: 'test', token: TKN, sender: P, batches, codeSha256: tknSha, readUrl: url, rcPerTransfer, progress,
      onStep: ({ step }) => { if (step === 'wait') chain.resumeBlocks(); } });
    await assert.rejects(run, /Batch 2 failed in its block/);
    assert.equal(progress[0].status, 'confirmed');
    assert.equal(progress[1].status, 'sent', 'not re-sendable until its block is final');
    assert.match(progress[1].error, /failed in its block/);
    assert.equal(await balanceOf(rows[0].address), rows[0].amount);
    assert.equal(await balanceOf(rows[1].address), 0n);
  });

  await t.test('the web page: audit, list, test run, batches signed in a stand-in Kondor', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    const dave = await chain.newAccount({ koin: '1000', token: '500' });
    dave.provider = provider;
    const D = dave.getAddress();
    const recipients = fresh(85);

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
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
    });
    await page.route('**/source-verification/records/index.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(testIndex) }));

    let signRequests = 0;
    await page.exposeFunction('testWalletSign', async (txJson) => {
      signRequests += 1;
      return JSON.stringify(await dave.signTransaction(JSON.parse(txJson)));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'test', address: ${JSON.stringify(D)} }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => {
            if (!abis || !Object.keys(abis).length) throw new Error('no ABI given to the wallet');
            return JSON.parse(await window.testWalletSign(JSON.stringify(tx)));
          },
        }),
      };`,
    }));

    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/airdrop/`);
    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelector('#sender').value.length > 20);

    // A plain wallet address does not pass the gate, and the list cannot be checked.
    await page.fill('#token', A);
    await page.click('#audit');
    await page.waitForFunction(() => /did not pass/.test(document.querySelector('#audit-verdict').textContent), null, { timeout: 60_000 });
    await page.click('#plan');
    assert.match(await page.textContent('#status'), /Check the token first/);

    await page.fill('#token', TKN);
    await page.click('#audit');
    await page.waitForFunction(() => /passed the checks/.test(document.querySelector('#audit-verdict').textContent), null, { timeout: 60_000 });
    assert.match(await page.textContent('#audit-balance'), /holds 500 TKN/);

    // A list with a typo is refused, with the line.
    const typo = recipients[0].slice(0, -1) + (recipients[0].endsWith('2') ? '3' : '2');
    await page.fill('#list', `${typo}, 1\n${recipients[1]}, 1`);
    await page.click('#plan');
    await page.waitForFunction(() => /problem/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    assert.match(await page.textContent('#plan-errors'), /Line 1/);
    assert.equal(await page.isDisabled('#start'), true);

    await page.fill('#list', recipients.map((a) => `${a}, 2.25`).join('\n'));
    await page.click('#plan');
    await page.waitForFunction(() => /ready/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    assert.match(await page.textContent('#plan-summary'), /85 recipients, 191.25 TKN in total, in 3 transactions/); // 40 each until the test run
    assert.equal(await page.isDisabled('#start'), true, 'the box must be ticked first');
    await page.check('#confirm');
    await page.click('#start');
    await page.waitForFunction(() => /^Done:/.test(document.querySelector('#status').textContent), null, { timeout: 5 * 60_000 });
    assert.match(await page.textContent('#status'), /Done: 85 recipients, 4 transactions. Your wallet now holds 308.75 TKN/);
    assert.equal(signRequests, 5, 'one free test run, then one signature per transaction');
    for (const a of recipients) assert.equal(await balanceOf(a), 225000000n, a);

    // The report lists everyone.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#report')]);
    const csv = readFileSync(await download.path(), 'utf8').trim().split('\n');
    assert.equal(csv.length, 86);
    assert.match(csv[1], /,2\.25,1,confirmed,0x/);

    // The same list again: the page remembers it was sent and sends nothing more.
    await page.reload();
    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelector('#sender').value.length > 20);
    await page.fill('#token', TKN);
    await page.click('#audit');
    await page.waitForFunction(() => /passed the checks/.test(document.querySelector('#audit-verdict').textContent), null, { timeout: 60_000 });
    await page.fill('#list', recipients.map((a) => `${a}, 2.25`).join('\n'));
    await page.click('#plan');
    await page.waitForFunction(() => /started before/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    await page.check('#confirm');
    await page.click('#start');
    await page.waitForFunction(() => /Nothing is left to send/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.equal(signRequests, 5);

    // Holders of a token: everyone who holds TKN (contracts and the sender left out) gets 1 TKN.
    await page.check('input[name="source"][value="holders"]');
    await page.click('#read-holders');
    await page.waitForFunction(() => /holders of/.test(document.querySelector('#holders-status').textContent), null, { timeout: 120_000 });
    await page.fill('#holders-amount', '0.5');
    await page.fill('#min-held', '2');
    await page.click('#plan');
    await page.waitForFunction(() => /ready/.test(document.querySelector('#status').textContent), null, { timeout: 120_000 });
    const summary = await page.textContent('#plan-summary');
    t.diagnostic(summary);
    // The test run of this token was done, so the plan already uses its smaller batches.
    const holders = Number(summary.match(/^(\d+) recipients/)[1]);
    assert.ok(holders > 85, summary);
    assert.match(summary, new RegExp(`in ${Math.ceil(holders / batchSize)} transactions \\(Kondor opens ${Math.ceil(holders / batchSize)} times\\)`));

    assert.deepEqual(problems, []);
  });
});
