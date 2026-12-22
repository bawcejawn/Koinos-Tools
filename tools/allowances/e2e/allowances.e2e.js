// The allowance checker on a real local chain in Docker, then the web page in a real browser.
// Never touches mainnet. Not part of "npm test". Run it with:  npm run test:allowances  (needs Docker)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory
// only. In the browser test, a stand-in for the Kondor extension forwards each signing request to
// this test process, where the throwaway test key signs it, the same way Kondor would.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, utils } from 'koilib';
import { randomBytes } from 'node:crypto';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider, getMana } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import {
  UNLIMITED, checkWallet, findApprovedTokens, listAllowances, revokeAllowances,
} from '../src/allowances.js';

const PROJECT = 'koinos-tools-allowances-test';
const RPC_PORT = 8310;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('allowance checker on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'allowances-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });

  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 5000 });
  const TKN = info.testToken.address;
  const KOIN = info.koin.address;

  const alice = await chain.newAccount({ koin: '100', token: '50' });
  alice.provider = provider;
  const A = alice.getAddress();
  const spenders = Array.from({ length: 4 }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());
  const tokenAs = (signer) => new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer });

  // Alice approves four spenders (one unlimited) in one transaction, with a small Mana limit.
  const approveAll = async () => {
    const values = ['100000000', '250000000', UNLIMITED.toString(), '1'];
    const ops = [];
    for (const [i, spender] of spenders.entries()) {
      ops.push((await tokenAs(alice).functions.approve({ owner: A, spender, value: values[i] }, { onlyOperation: true })).operation);
    }
    const { Transaction } = await import('koilib');
    const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '20000000' } });
    for (const op of ops) await tx.pushOperation(op);
    await tx.send();
    await tx.wait('byBlock', 30_000);
  };
  await approveAll();
  // Someone else approves Alice as THEIR spender: that is not an allowance Alice gave.
  const carol = await chain.newAccount({ koin: '10', token: '5' });
  const c = tokenAs(carol);
  const { transaction: ct } = await c.functions.approve({ owner: carol.getAddress(), spender: A, value: '7' }, { rcLimit: '20000000' });
  await ct.wait('byBlock', 30_000);

  await t.test('the test token TKN has KCS-4 allowances', async () => {
    const { result } = await tokenAs().functions.allowance({ owner: A, spender: spenders[0] });
    assert.equal(result.value, '100000000');
  });

  await t.test('account history finds the token Alice approved, and only that', async () => {
    const found = await findApprovedTokens(provider, A);
    assert.equal(found.available, true);
    assert.equal(found.complete, true);
    assert.deepEqual(found.tokens, [TKN]);
    // One entry per page: the paging by sequence number on the real service skips nothing.
    const paged = await findApprovedTokens(provider, A, { pageSize: 1 });
    assert.deepEqual(paged.tokens, [TKN]);
    assert.equal(paged.scanned, found.scanned);
    assert.ok(paged.scanned >= 3, `history entries: ${paged.scanned}`);
  });

  await t.test('listAllowances reads every allowance, across pages', async () => {
    const all = await listAllowances(provider, TKN, A, { pageSize: 3 });
    assert.equal(all.supported, true);
    assert.equal(all.complete, true);
    assert.deepEqual(new Set(all.allowances.map((a) => a.spender)), new Set(spenders));
    // tKOIN here is local-koinos's old KOIN build, without get_allowances.
    const koin = await listAllowances(provider, KOIN, A);
    assert.equal(koin.supported, false);
  });

  await t.test('checkWallet shows each allowance, unlimited first', async () => {
    const result = await checkWallet(provider, A, { extraTokens: [KOIN] });
    assert.equal(result.rows.length, 4);
    assert.equal(result.rows[0].unlimited, true);
    assert.equal(result.rows[0].token.symbol, 'TKN');
    assert.equal(result.rows[0].token.decimals, 8);
    assert.deepEqual(result.unsupported.map((x) => x.address), [KOIN]);
    assert.equal(result.failed.length, 0);
  });

  await t.test('revoke cancels two allowances in one transaction, with a small Mana limit', async () => {
    const before = await getMana(provider, A);
    const result = await revokeAllowances({
      provider, signer: alice, owner: A, network: 'test',
      items: [{ token: TKN, spender: spenders[0] }, { token: TKN, spender: spenders[2] }],
    });
    t.diagnostic(`revoke of 2: ${result.rcUsed} rc used, limit ${result.rcLimit} rc, of ${before.mana} rc`);
    assert.deepEqual(result.confirmed.map((x) => x.value), [0n, 0n]);
    assert.ok(result.rcLimit < before.mana / 100n, 'the Mana limit is far below all of the account\'s Mana');
    const left = await listAllowances(provider, TKN, A);
    assert.deepEqual(new Set(left.allowances.map((a) => a.spender)), new Set([spenders[1], spenders[3]]));
    // The other allowances and balances are untouched.
    const { result: bal } = await tokenAs().functions.balanceOf({ owner: A });
    assert.equal(bal.value, '5000000000');
  });

  await t.test('a second revoke right away is not blocked by held Mana (no error 104)', async () => {
    const result = await revokeAllowances({ provider, signer: alice, owner: A, network: 'test', items: [{ token: TKN, spender: spenders[1] }] });
    assert.deepEqual(result.confirmed.map((x) => x.value), [0n]);
  });

  await t.test('refuses: wrong signer, mainnet picked, and Carol cannot cancel Alice\'s allowance', async () => {
    const items = [{ token: TKN, spender: spenders[3] }];
    await assert.rejects(revokeAllowances({ provider, signer: carol, owner: A, network: 'test', items }), /not the wallet/);
    await assert.rejects(revokeAllowances({ provider, signer: alice, owner: A, network: 'mainnet', items }), /not Koinos mainnet/);
    // Even if a page were tricked into it, the token contract itself refuses an approve by someone else.
    const forged = new Contract({ id: TKN, abi: utils.tokenAbi, provider, signer: carol });
    const { operation } = await forged.functions.approve({ owner: A, spender: spenders[3], value: '0' }, { onlyOperation: true });
    const { Transaction } = await import('koilib');
    const tx = new Transaction({ signer: carol, provider, options: { rcLimit: '20000000' } });
    await tx.pushOperation(operation);
    await assert.rejects(tx.send(), /not authorized/);
    const { result } = await tokenAs().functions.allowance({ owner: A, spender: spenders[3] });
    assert.equal(result.value, '1');
  });

  await t.test('the web page lists and cancels allowances in a real browser', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    // Fresh allowances for the page to find.
    const dave = await chain.newAccount({ koin: '100', token: '10' });
    dave.provider = provider;
    const D = dave.getAddress();
    const pageSpenders = [spenders[0], spenders[1], spenders[2]];
    for (const [i, spender] of pageSpenders.entries()) {
      const { transaction } = await tokenAs(dave).functions.approve({ owner: D, spender, value: ['', '300000000', '1'][i] || UNLIMITED.toString() }, { rcLimit: '20000000' });
      await transaction.wait('byBlock', 30_000);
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
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) problems.push(`left this computer: ${r.url()}`);
    });

    // Stand-in for the Kondor extension: the page talks to it exactly like to kondor-js.
    let signRequests = 0;
    let refuseAt = 0; // item 72: the wallet says no at this request (0 = never)
    await page.exposeFunction('testWalletSign', async (txJson) => {
      signRequests += 1;
      if (signRequests === refuseAt) throw new Error('Request declined by the user');
      const tx = JSON.parse(txJson);
      const signed = await dave.signTransaction(tx);
      return JSON.stringify(signed);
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
    await page.goto(`${base}/allowances/`);
    await page.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    assert.equal(await page.isVisible('#connect'), false, 'one Connect button to start with');
    await page.click('.connect-cta button');
    await page.waitForFunction(() => document.querySelector('#owner').value.length > 20);
    assert.equal(await page.inputValue('#owner'), D);
    await page.click('#check');
    await page.waitForSelector('#rows tr', { timeout: 60_000 });
    const rows = await page.$$eval('#rows tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())));
    assert.equal(rows.length, 3);
    assert.match(rows[0][1], /TKN/);
    assert.ok(rows[0][2].includes(pageSpenders[0]), rows[0][2]);
    // Each spender is named: these are plain wallets, the riskiest kind.
    await page.waitForFunction(() => [...document.querySelectorAll('#rows .spender')].every((s) => /A plain wallet, not an app/.test(s.textContent)), null, { timeout: 30_000 });
    assert.equal(rows[0][3], 'Unlimited'); // exact 64-bit math in the browser (2^64 - 1)
    const amounts = Object.fromEntries(rows.map((r) => [pageSpenders.find((s) => r[2].includes(s)), r[3]]));
    assert.equal(amounts[pageSpenders[1]], '3');
    assert.equal(amounts[pageSpenders[2]], '0.00000001');

    // Cancel the unlimited one with its own button.
    await page.click('#rows tr:first-child button');
    await page.waitForSelector('#rows tr:first-child .ok', { timeout: 90_000 });
    assert.match(await page.textContent('#status'), /Cancelled 1 allowance in block/);
    assert.equal(signRequests, 2, 'the wallet is asked twice: dry run, then the real one');
    const { result } = await tokenAs().functions.allowance({ owner: D, spender: pageSpenders[0] });
    assert.equal(result?.value ?? '0', '0');
    const { result: other } = await tokenAs().functions.allowance({ owner: D, spender: pageSpenders[1] });
    assert.equal(other.value, '300000000');

    // Tick the other two and cancel them together, in one transaction (two more wallet requests).
    // The big button in the report is awake after a check and after a cancel (it used to stay greyed out for good).
    assert.equal(await page.locator('#report button').isEnabled(), true);
    assert.match(await page.textContent('#report button'), /Cancel all 2 now/);
    await page.check('#rows tr:nth-child(2) input.pick');
    await page.check('#rows tr:nth-child(3) input.pick');
    assert.match(await page.textContent('#revoke-selected'), /\(2\)/);
    await page.click('#revoke-selected');
    await page.waitForFunction(() => document.querySelectorAll('#rows .ok').length === 3, null, { timeout: 90_000 });
    assert.match(await page.textContent('#status'), /Cancelled 2 allowances in block/);
    assert.equal(signRequests, 4);
    const left = await listAllowances(provider, TKN, D);
    assert.deepEqual(left.allowances, []);

    // Item 72: twelve approvals (two unlimited). Quick picks, then batches of 10, and a "no" half way.
    const many = Array.from({ length: 12 }, () => new Signer({ privateKey: randomBytes(32) }).getAddress());
    {
      const { Transaction } = await import('koilib');
      for (const part of [many.slice(0, 6), many.slice(6)]) {
        const tx = new Transaction({ signer: dave, provider, options: { rcLimit: '40000000' } });
        for (const spender of part) {
          const value = spender === many[0] || spender === many[7] ? UNLIMITED.toString() : '5';
          await tx.pushOperation((await tokenAs(dave).functions.approve({ owner: D, spender, value }, { onlyOperation: true })).operation);
        }
        await tx.send();
        await tx.wait('byBlock', 30_000);
      }
    }
    await page.click('#check');
    await page.waitForFunction(() => document.querySelectorAll('#rows tr').length === 12, null, { timeout: 60_000 });
    await page.click('#pick-unlimited');
    assert.equal(await page.$$eval('#rows input.pick:checked', (b) => b.length), 2);
    assert.match(await page.textContent('#revoke-selected'), /\(2\)$/);
    await page.click('#pick-none');
    assert.equal(await page.$$eval('#rows input.pick:checked', (b) => b.length), 0);
    await page.click('#pick-all');
    assert.match(await page.textContent('#revoke-selected'), /\(12\), in 2 transactions/);
    // The wallet says no to batch 2's test run: batch 1 stays cancelled, batch 2 is never sent.
    refuseAt = signRequests + 3;
    await page.click('#revoke-selected');
    await page.waitForFunction(() => /Batch 2 of 2/.test(document.querySelector('#status').textContent) && !document.querySelector('#check').disabled, null, { timeout: 120_000 });
    assert.match(await page.textContent('#status'), /10 were already cancelled in earlier batches\. The rest were not sent\./);
    assert.equal(await page.$$eval('#rows .ok', (x) => x.length), 10);
    assert.equal((await listAllowances(provider, TKN, D)).allowances.length, 2);
    // Pick all again: only the two left, in one transaction.
    refuseAt = 0;
    await page.click('#pick-all');
    assert.match(await page.textContent('#revoke-selected'), /\(2\)$/);
    await page.click('#pick-none');
    // This time with the big "Cancel all 2 now" button in the report.
    await page.click('#report button');
    await page.waitForFunction(() => document.querySelectorAll('#rows .ok').length === 12, null, { timeout: 90_000 });
    assert.match(await page.textContent('#status'), /Cancelled 2 allowances in block/);
    assert.deepEqual((await listAllowances(provider, TKN, D)).allowances, []);

    // A check that fails is never shown as "No allowances found": make the node fail token reads.
    const failing = await browser.newPage();
    await failing.route(`${chain.rpcUrl}/**`, async (route) => {
      const body = route.request().postData() ?? '';
      if (body.includes('chain.read_contract')) return route.fulfill({ status: 502, body: 'bad gateway' });
      return route.continue();
    });
    await failing.goto(`${base}/allowances/`);
    await failing.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await failing.selectOption('#network', 'custom');
    await failing.fill('#custom-url', chain.rpcUrl);
    await failing.fill('#owner', D);
    await failing.click('#check');
    await failing.waitForFunction(() => /checks? failed/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.doesNotMatch(await failing.textContent('#status'), /No allowances found/);
    await failing.close();

    // A wallet address typed by hand (not the connected one) can be checked, but not cancelled.
    await page.fill('#owner', A);
    await page.click('#check');
    await page.waitForFunction(() => /Found|No allowances/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.equal(await page.$$eval('#rows button, #rows input', (b) => b.length), 0, 'nothing to press for a wallet that is not connected');
    assert.equal(await page.isVisible('#cancel-tools'), false);
    // The next step is the person's own wallet, one click away.
    assert.match(await page.textContent('#report button'), /Check my own wallet/);
    await page.click('#report button');
    await page.waitForFunction((d) => document.querySelector('#owner').value === d && /No allowances|Found/.test(document.querySelector('#status').textContent), D, { timeout: 60_000 });

    // A link with an address, opened by a person whose wallet is remembered: connected and checked by itself, no click.
    const toKit = (route) => route.continue({ url: route.request().url().replace('http://127.0.0.1:8280', chain.rpcUrl.replace(/\/$/, '')) });
    const { transaction: again } = await tokenAs(dave).functions.approve({ owner: D, spender: many[1], value: '7' }, { rcLimit: '20000000' });
    await again.wait('byBlock', 30_000);
    await page.route('http://127.0.0.1:8280/**', toKit);
    await page.evaluate((d) => localStorage.setItem('koinos-tools.wallet.koinos', JSON.stringify([d])), D);
    const asked = signRequests;
    await page.goto(`${base}/allowances/?address=${D}&network=local`);
    await page.waitForFunction(() => /Found 1 allowance\./.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    await page.waitForFunction(() => /Cancel it now/.test(document.querySelector('#report button')?.textContent ?? '') && !document.querySelector('#report button').disabled);
    assert.equal(signRequests, asked, 'a link never asks the wallet to sign');
    // The same link when token reads fail: never a green all-clear, and connecting never wipes the warning away.
    await page.route('http://127.0.0.1:8280/**', (route) => ((route.request().postData() ?? '').includes('chain.read_contract') ? route.fulfill({ status: 502, headers: { 'access-control-allow-origin': '*' }, body: 'bad gateway' }) : toKit(route)));
    const seen = problems.length;
    await page.goto(`${base}/allowances/?address=${D}&network=local`);
    await page.waitForFunction(() => /checks? failed/.test(document.querySelector('#status').textContent), null, { timeout: 90_000 });
    await page.waitForTimeout(1500);
    assert.match(await page.textContent('#status'), /checks? failed/);
    assert.match(await page.textContent('#report'), /not everything could be checked/);
    assert.doesNotMatch(await page.textContent('#report'), /Nothing to do/);
    problems.splice(seen, problems.length - seen, ...problems.slice(seen).filter((p) => !/502/.test(p)));

    assert.deepEqual(problems, []);

    // Without the "long" library, koilib in the browser gets big numbers wrong: the page must refuse.
    const broken = await browser.newPage();
    await broken.route('**/lib/long/index.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await broken.goto(`${base}/allowances/`);
    await broken.$$eval('details.advanced', (folds) => folds.forEach((f) => { f.open = true; })); // the network sits under Advanced
    await broken.selectOption('#network', 'custom');
    await broken.fill('#custom-url', chain.rpcUrl);
    await broken.fill('#owner', D);
    await broken.click('#check');
    await broken.waitForFunction(() => /large token amounts/.test(document.querySelector('#status').textContent), null, { timeout: 30_000 });
    assert.equal(await broken.$$eval('#rows tr', (r) => r.length), 0);
  });
});
