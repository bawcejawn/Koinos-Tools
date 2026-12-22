// The transaction explainer on a real local chain in Docker, then its web page in a real browser.
// Never touches mainnet: the page is pointed at the local chain. Not part of "npm test".
// Run it with:  npm run test:tx-explainer  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory
// only. The explainer itself only reads; the test sends its sample transactions on the local chain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { READ_METHODS as ABI_READS } from '../../abi-registry/src/chain.js';
import { READ_METHODS as UPGRADE_READS } from '../../upgrade-transparency/src/upgrades.js';
import { explainTransaction, fetchTransaction, makeContext } from '../src/explain.js';
import { abis, files, registry } from '../test/helpers.js';

const PROJECT = 'koinos-tools-tx-explainer-test';
const RPC_PORT = 8380;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const UNLIMITED = (2n ** 64n - 1n).toString();

test('transaction explainer on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'tx-explainer-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const provider = new TimeoutProvider(url, { readMs: 5000 });
  const TKN = info.testToken.address;

  const alice = await chain.newAccount({ koin: '100', token: '50' });
  alice.provider = provider;
  const A = alice.getAddress();
  const B = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const X = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const token = new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer: alice });

  // A real transaction: send 2 TKN to Bob, and allow X (a plain wallet) unlimited TKN.
  const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '20000000' } });
  await tx.pushOperation((await token.functions.transfer({ from: A, to: B, value: '200000000' }, { onlyOperation: true })).operation);
  await tx.pushOperation((await token.functions.approve({ owner: A, spender: X, value: UNLIMITED }, { onlyOperation: true })).operation);
  const unsigned = structuredClone(await tx.prepare());
  const receipt = await tx.send();
  await tx.wait('byBlock', 30_000);
  const signed = tx.transaction;

  const ctx = () => makeContext({ chainId: info.chainId, files, registry, abis, chain: { url } });

  await t.test('before signing: each operation in words, with the right warnings', async () => {
    const r = await explainTransaction({ transaction: unsigned }, ctx());
    assert.equal(r.operations[0].text, `Send 2 TKN from ${A} to ${B}.`);
    assert.match(r.operations[1].text, new RegExp(`^Allow ${X} to spend an unlimited amount of TKN from ${A}`));
    assert.equal(r.verdict.level, 'danger');
    assert.ok(r.findings.some((f) => f.level === 'danger' && /plain wallet, not an app/.test(f.text)));
    assert.ok(r.findings.some((f) => /standard token description/.test(f.text)), 'TKN is read with the standard token ABI');
    assert.ok(r.findings.some((f) => /not for Koinos mainnet/.test(f.text)) === false, 'the network matches the node');
    const rows = Object.fromEntries(r.header.map((h) => [h.label, h.value]));
    assert.equal(rows['Mana limit'], 'up to 0.2 Mana');
    assert.equal(rows.Signatures, 'none yet');
  });

  await t.test('after sending: the receipt and its real events, in words', async () => {
    const r = await explainTransaction({ transaction: signed, receipt }, ctx());
    assert.match(r.receiptText, /went through and used [0-9.]+ Mana/);
    assert.deepEqual(r.events.map((e) => e.text), [
      `2 TKN moved from ${A} to ${B}.`,
      `${A} allowed ${X} to spend an unlimited amount of TKN.`,
    ]);
    assert.match(Object.fromEntries(r.header.map((h) => [h.label, h.value])).Signatures, /already signed/);
  });

  await t.test('looking up a sent transaction by its id (the kit runs a transaction store)', async () => {
    // The store indexes a block a moment after the chain accepts it.
    let found;
    for (let i = 0; i < 60 && !found; i += 1) {
      found = await fetchTransaction(url, signed.id).catch(() => null);
      if (!found) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(found, 'the transaction store never found the sent transaction');
    assert.equal(found.transaction.id, signed.id);
    const r = await explainTransaction(found, ctx());
    assert.match(r.receiptText ?? '', /went through|Mana/);
    await assert.rejects(fetchTransaction(url, `0x1220${'0'.repeat(64)}`), /does not know this transaction/);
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
    const page = await browser.newPage();
    const problems = [];
    const nodeCalls = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
      if (u.port === String(RPC_PORT)) nodeCalls.push(JSON.parse(r.postData() ?? '{}').method);
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/tx-explainer/`);

    // An example, offline: no node calls at all.
    await page.waitForSelector('#examples button');
    await page.click('#examples button:nth-of-type(3)');
    await page.waitForFunction(() => /Nothing was signed or sent/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.match(await page.textContent('#verdict'), /Do not sign this until you understand it/);
    assert.match(await page.textContent('#verdict .answer-big'), /Do not sign\./);
    assert.equal(nodeCalls.length, 0);

    // The real transaction, read with the local chain.
    await page.fill('#input', JSON.stringify(unsigned));
    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', url);
    await page.click('#explain');
    await page.waitForFunction(() => /Nothing was signed or sent|Could not explain/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#status'), /Nothing was signed or sent/);
    const ops = await page.textContent('#operations');
    assert.match(ops, new RegExp(`Send 2 TKN from ${A} to ${B}`));
    assert.match(ops, /unlimited amount of TKN/);
    assert.match(await page.textContent('#findings'), /plain wallet, not an app/);
    assert.equal(await page.locator('#verdict button[data-copy-text]').count(), 0, 'no share link for a pasted transaction or another node');

    // The same transaction once it is sent, by its id: words that fit, never "do not sign".
    await page.fill('#input', signed.id);
    await page.click('#explain');
    await page.waitForFunction(() => /This page only read it|Could not explain/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#verdict'), /Already sent, with \d+ serious warning/);
    assert.doesNotMatch(await page.textContent('#results'), /do not sign/i);

    // Junk is refused before anything is read.
    const before = nodeCalls.length;
    await page.fill('#input', 'hello');
    await page.click('#explain');
    await page.waitForFunction(() => /not a transaction id/.test(document.querySelector('#status')?.textContent ?? ''));
    assert.equal(nodeCalls.length, before);

    for (const m of nodeCalls) assert.ok([...SCANNER_READS, ...ABI_READS, ...UPGRADE_READS].includes(m), `not a read: ${m}`);
    assert.deepEqual(problems, []);
  });
});
