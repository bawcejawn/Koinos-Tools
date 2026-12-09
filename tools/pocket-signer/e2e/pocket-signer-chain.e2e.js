// Pocket Signer's sends on a real local chain in Docker: a key opened from its WIF and from a backup file
// sends KOIN and a token, with a note; nothing reaches the chain before send(); a send after Disconnect
// signs nothing; an empty account is refused; then the page itself in a browser, its node calls answered
// by this local chain. Test keys are made at run time and stay in memory. Never touches mainnet.
// Run it with:  npm run test:pocket-signer-chain  (needs Docker; the page part needs Playwright's Chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { MAX_RC, newKey, openKey, prepareSend } from '../src/pocket.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { exportSite } from '../src/export.js';

const PROJECT = 'koinos-tools-pocket-signer-test';
const RPC_PORT = 8620;

test('Pocket Signer on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'pocket-signer-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const KOIN = chain.koin.getId();
  const TOKEN = chain.token.getId();
  const provider = () => new TimeoutProvider([url]);
  const funded = await chain.newAccount({ koin: '50', token: '100' });
  const friend = await chain.newAccount({ koin: '1', token: '0' });
  const koin = async (who) => BigInt((await chain.koin.functions.balanceOf({ owner: who })).result?.value ?? 0);
  const tok = async (who) => BigInt((await chain.token.functions.balanceOf({ owner: who })).result?.value ?? 0);

  await t.test('a key opened from its WIF sends KOIN with a note, only after send()', async () => {
    const session = await openKey(funded.getPrivateKey('wif'));
    assert.equal(session.address, funded.getAddress());
    const before = await koin(friend.getAddress());
    const p = await prepareSend({ provider: provider(), session, token: KOIN, to: friend.getAddress(), raw: 150_000_000n, memo: 'lunch' });
    assert.equal(p.network, 'test');
    assert.equal(p.rcLimit, MAX_RC, 'the Mana limit is capped, never the whole account');
    assert.equal(await koin(friend.getAddress()), before, 'nothing moved before send()');
    const r = await p.send();
    assert.ok(r.blockNumber > 0);
    assert.equal(await koin(friend.getAddress()) - before, 150_000_000n);
    session.disconnect();
  });

  await t.test('a key opened from a backup file sends a token', async () => {
    const backup = (await openKey(funded.getPrivateKey('wif'))).backupText(new Date());
    const session = await openKey(backup);
    const before = await tok(friend.getAddress());
    const p = await prepareSend({ provider: provider(), session, token: TOKEN, to: friend.getAddress(), raw: 7n });
    await p.send();
    assert.equal(await tok(friend.getAddress()) - before, 7n);
  });

  await t.test('Disconnect before Sign: nothing is signed or sent', async () => {
    const session = await openKey(funded.getPrivateKey('wif'));
    const before = await koin(friend.getAddress());
    const p = await prepareSend({ provider: provider(), session, token: KOIN, to: friend.getAddress(), raw: 1n });
    session.disconnect();
    await assert.rejects(p.send(), /Disconnected/);
    await chain.advanceBlocks(1);
    assert.equal(await koin(friend.getAddress()), before);
  });

  await t.test('a brand new key with no KOIN has no Mana: refused before signing', async () => {
    const session = newKey();
    await assert.rejects(prepareSend({ provider: provider(), session, token: KOIN, to: friend.getAddress(), raw: 1n }), /no Mana/);
  });

  await t.test('more than the balance: the token refuses it on chain', async () => {
    const session = await openKey(friend.getPrivateKey('wif'));
    const p = await prepareSend({ provider: provider(), session, token: TOKEN, to: funded.getAddress(), raw: 10n ** 15n });
    await assert.rejects(p.send(), /./);
  });

  await t.test('the page sends KOIN on this chain (its node calls answered here)', async () => {
    const { chromium } = await import('playwright');
    buildSite();
    const out = mkdtempSync(join(tmpdir(), 'pocket-signer-site-'));
    exportSite({ out });
    const server = createSiteServer(out);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    try {
      const site = `http://127.0.0.1:${server.address().port}`;
      const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await page.route('**/*', (route) => (route.request().url().startsWith(site) ? route.continue() : route.abort()));
      for (const node of ['https://api.koinos.io', 'https://api.koinosblocks.com']) {
        await page.route(`${node}/**`, async (route) => {
          const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
          return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
        });
      }
      await page.goto(`${site}/?koin=${KOIN}`);
      await page.fill('#key-input', funded.getPrivateKey('wif'));
      await page.click('#open-key');
      await page.waitForFunction(() => /test chain/.test(document.querySelector('#balance').textContent), null, { timeout: 30_000 }).catch(async (e) => { throw new Error(`${e.message} balance: ${await page.textContent('#balance')} open: ${await page.textContent('body').then((b) => b.slice(0, 400))}`); });
      const before = await koin(friend.getAddress());
      await page.fill('#to', friend.getAddress());
      await page.fill('#amount', '0.25');
      await page.click('#review');
      await page.waitForSelector('#sign:not([disabled])', { timeout: 30_000 });
      await page.click('#sign');
      await page.waitForFunction(() => /Sent in block/.test(document.querySelector('#send-status').textContent), null, { timeout: 120_000 });
      assert.equal(await koin(friend.getAddress()) - before, 25_000_000n);
      await page.click('#disconnect');
      assert.deepEqual(problems, []);
    } finally {
      await browser.close();
      server.close();
      rmSync(out, { recursive: true, force: true });
    }
  });
});
