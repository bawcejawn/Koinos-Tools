// The preview-before-signing add-on, end to end: a pretend app on its own origin loads preview.js
// (with the integrity hash from our page), uses a Kondor-style signer, and sends REAL transactions
// on a local Koinos test chain in Docker. Continue lets the transaction through; Cancel, Esc and a
// box that cannot load must stop it before the wallet is asked. Never touches mainnet.
// Run it with:  npm run test:sign-preview  (needs Docker and Playwright's Chromium)
//
// Keys: the test account comes from the local chain kit, made at random when the test runs, memory
// only, and stays in Node: the page's pretend wallet hands each transaction to Node to sign.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { READ_METHODS as SCANNER_READS } from '../../wallet-scanner/src/scanner.js';
import { READ_METHODS as ABI_READS } from '../../abi-registry/src/chain.js';
import { READ_METHODS as UPGRADE_READS } from '../../upgrade-transparency/src/upgrades.js';

const PROJECT = 'koinos-tools-sign-preview-test';
const RPC_PORT = 8400;
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SITE = join(ROOT, 'site');
const UNLIMITED = (2n ** 64n - 1n).toString();
const READS = new Set([...SCANNER_READS, ...ABI_READS, ...UPGRADE_READS]);

// The script tag exactly as our page tells app builders to copy it, pointed at the local site.
function scriptTag(base, extra = '') {
  const page = readFileSync(join(SITE, 'sign-preview', 'index.html'), 'utf8');
  const tag = page.match(/&lt;script src="([^"]+)" integrity="([^"]+)" crossorigin="anonymous" data-wrap="kondor"&gt;/);
  assert.ok(tag, 'the page shows the script tag');
  const src = tag[1].replace('https://koinos-tools.pages.dev', base);
  return `<script src="${src}" integrity="${tag[2]}" crossorigin="anonymous" data-wrap="kondor" ${extra}></script>`;
}

// A pretend app. Its "Kondor" hands every transaction to Node (window.walletSend) to sign and send.
function appPage(base, extra) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test app</title>
<script>
window.kondor = { getSigner(address) { return {
  address, getAddress() { return address; },
  async sendTransaction(tx, opts) { return JSON.parse(await window.walletSend(JSON.stringify(tx))); },
  async signTransaction(tx) { return JSON.parse(await window.walletSign(JSON.stringify(tx))); },
  async signHash(hash) { window.hashSigned = true; return new Uint8Array(65); },
}; } };
</script>
${scriptTag(base, extra)}
<script>
window.send = async (address, tx) => {
  try {
    const r = await window.kondor.getSigner(address).sendTransaction(tx);
    return 'sent ' + r.transaction.id;
  } catch (e) {
    return KoinosTxPreview.isCancelled(e) ? 'cancelled: ' + e.message : 'error: ' + e.message;
  }
};
window.signThenSend = async (address, tx) => {
  try {
    const signer = window.kondor.getSigner(address);
    const signed = await signer.signTransaction(tx);
    const r = await signer.sendTransaction(signed);
    return 'sent ' + r.transaction.id;
  } catch (e) {
    return KoinosTxPreview.isCancelled(e) ? 'cancelled: ' + e.message : 'error: ' + e.message;
  }
};
window.signHashOnly = async (address) => {
  try {
    await window.kondor.getSigner(address).signHash(new Uint8Array(32).fill(7));
    return 'signed';
  } catch (e) {
    return KoinosTxPreview.isCancelled(e) ? 'cancelled: ' + e.message : 'error: ' + e.message;
  }
};
</script></head><body><h1>Test app</h1><button id="b">Send</button>
<dialog id="swap"><p>Confirm swap?</p><button id="confirm-swap">Confirm swap</button></dialog></body></html>`;
}

test('preview before signing, with real transactions on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    t.skip('playwright is not installed');
    return;
  }
  const runDir = mkdtempSync(join(tmpdir(), 'sign-preview-test-'));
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
  const balanceB = async () => (await token.functions.balanceOf({ owner: B })).result?.value ?? '0';

  async function build(ops) {
    const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '20000000' } });
    for (const [method, args] of ops) await tx.pushOperation((await token.functions[method](args, { onlyOperation: true })).operation);
    return structuredClone(await tx.prepare());
  }

  // The site (the frame's origin) and the browser.
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });

  let walletCalls = 0;
  const nodeCalls = [];
  const problems = [];
  async function openApp(extra = `data-node="${url}"`) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname)) problems.push(`left this computer: ${r.url()}`);
      if (u.port === String(RPC_PORT)) nodeCalls.push(JSON.parse(r.postData() ?? '{}').method);
    });
    await page.exposeFunction('walletSign', async (json) => {
      walletCalls += 1;
      return JSON.stringify(await alice.signTransaction(JSON.parse(json)));
    });
    await page.exposeFunction('walletSend', async (json) => {
      walletCalls += 1;
      const tx = JSON.parse(json);
      const { transaction, receipt } = await alice.sendTransaction(tx);
      await transaction.wait('byBlock', 30_000);
      return JSON.stringify({ transaction: { id: transaction.id }, receipt });
    });
    // The app is another site (localhost, not 127.0.0.1): the box really runs cross-origin. Both are on
    // this computer, so Chromium's private network rules do not get in the way.
    const html = appPage(base, extra);
    const appServer = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
    await new Promise((r) => appServer.listen(0, '127.0.0.1', r));
    page.on('close', () => appServer.close());
    const APP = `http://localhost:${appServer.address().port}`;
    // Cloudflare Pages answers with Access-Control-Allow-Origin: *, which the integrity check needs.
    await page.route(`${base}/sign-preview/v2/preview.js`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    });
    // TEST ONLY, in every frame: remember the id the add-on sends the box (to forge the box's own answer, AB-141)
    await page.addInitScript(() => {
      window.addEventListener('message', (e) => { if (e.data && e.data.kind === 'explain') window.__explainId = e.data.id; });
    });
    await page.goto(`${APP}/`);
    return page;
  }
  const frameOf = async (page) => {
    for (let i = 0; i < 150; i += 1) {
      const f = page.frames().find((fr) => fr.url().includes('/sign-preview/v2/frame.html'));
      if (f) return f;
      await page.waitForTimeout(100);
    }
    throw new Error('no preview frame');
  };

  await t.test('Continue: the box explains the real transfer, then the wallet sends it', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '200000000' }]]);
    const page = await openApp();
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    assert.match(await frame.textContent('#app'), /^http:\/\/localhost:\d+$/, 'the box says which site asked');
    assert.match(await frame.textContent('#operations'), new RegExp(`Send 2 TKN from ${A} to ${B}`));
    assert.equal(walletCalls, 0, 'the wallet is not asked while the box is open');
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    assert.match(await result, /^sent 0x1220/);
    assert.equal(walletCalls, 1);
    assert.equal(await balanceB(), '200000000');
    await page.close();
  });

  await t.test('Cancel on a risky transaction: nothing is signed or sent', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '300000000' }], ['approve', { owner: A, spender: X, value: UNLIMITED }]]);
    const page = await openApp();
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    assert.match(await frame.textContent('#verdict'), /Do not sign/);
    assert.match(await frame.textContent('#operations'), /unlimited amount of TKN/);
    assert.match(await frame.textContent('#operations'), /plain wallet, not an app/);
    assert.equal(await page.textContent('[data-preview=continue]'), 'Continue anyway');
    // The app's own page cannot answer for the person: fake answers are ignored.
    await page.evaluate(() => {
      for (const id of ['', 'x', '0'.repeat(32)]) window.postMessage({ type: 'koinos-tx-preview', kind: 'answer', id, confirm: true }, '*');
    });
    // AB-141: nor can the frame (it can't be pinned): its own "Continue" message, with the right id, is ignored
    const forged = await frame.evaluate(() => {
      if (!window.__explainId) return false;
      window.parent.postMessage({ type: 'koinos-tx-preview', kind: 'answer', id: window.__explainId, confirm: true }, '*');
      return true;
    });
    assert.equal(forged, true, 'the test sent the frame\'s own Continue message, with the right id');
    await page.waitForTimeout(500);
    assert.ok(await page.$('[data-koinos-tx-preview]'), 'the box is still open');
    // a red verdict: Continue stays off until the person ticks "I read the warning"
    await page.waitForTimeout(1200);
    assert.equal(await page.getAttribute('[data-preview=continue]', 'disabled'), '', 'off before the tick');
    await page.check('[data-preview=tick]');
    await page.waitForSelector('[data-preview=continue]:not([disabled])');
    await page.uncheck('[data-preview=tick]');
    assert.equal(await page.getAttribute('[data-preview=continue]', 'disabled'), '');
    await page.click('[data-preview=cancel]');
    assert.match(await result, /^cancelled: You cancelled this transaction/);
    assert.equal(await page.$('[data-koinos-tx-preview]'), null, 'the box is gone');
    assert.equal(walletCalls, 1, 'the wallet was never asked');
    assert.equal(await balanceB(), '200000000', 'nothing moved');
    await page.close();
  });

  await t.test('Esc cancels too', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '100000000' }]]);
    const page = await openApp();
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    await page.keyboard.press('Escape');
    assert.match(await result, /^cancelled/);
    assert.equal(walletCalls, 1);
    await page.close();
  });

  await t.test('the box cannot load: a plain box says so, and Cancel stops it', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '100000000' }]]);
    const page = await openApp('data-frame="http://127.0.0.1:9/nothing.html"');
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    await page.waitForFunction(() => /could not explain/.test(document.querySelector('[data-koinos-tx-preview]')?.shadowRoot?.textContent ?? ''), null, { timeout: 30_000 });
    const text = await page.evaluate(() => document.querySelector('[data-koinos-tx-preview]').shadowRoot.textContent);
    assert.match(text, new RegExp(`Calls contract ${TKN}`));
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.match(await result, /^cancelled/);
    assert.equal(walletCalls, 1);
    await page.close();
  });

  await t.test('sign, then send: one box; the wallet signs exactly what was shown', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '100000000' }]]);
    const page = await openApp();
    const result = page.evaluate(([a, x]) => window.signThenSend(a, x), [A, tx]);
    const frame = await frameOf(page);
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    assert.match(await result, /^sent 0x1220/);
    assert.equal(walletCalls, 3, 'signed once, sent once, and only one box');
    assert.equal(await balanceB(), '300000000');
    await page.close();
  });

  await t.test('the box sits above the app\'s own pop-up (a modal <dialog>) and can be clicked', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '100000000' }]]);
    const page = await openApp();
    await page.evaluate(() => document.getElementById('swap').showModal());
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    await page.click('[data-preview=cancel]', { timeout: 10_000 });
    assert.match(await result, /^cancelled/);
    assert.equal(walletCalls, 3);
    await page.close();
  });

  await t.test('operations swapped after the header was made: the box says so and cannot continue', async () => {
    const tx = await build([['transfer', { from: A, to: B, value: '100000000' }]]);
    const other = await build([['transfer', { from: A, to: X, value: '4000000000' }]]);
    tx.operations = other.operations; // the id and fingerprint still belong to the 1 TKN transfer
    const page = await openApp();
    const result = page.evaluate(([a, x]) => window.send(a, x), [A, tx]);
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    assert.match(await frame.textContent('#verdict'), /Do not sign/);
    assert.match(await frame.textContent('#top-warnings'), /not the ones this transaction would sign/);
    await page.waitForTimeout(1500);
    assert.equal(await page.getAttribute('[data-preview=continue]', 'disabled'), '', 'Continue stays off');
    assert.equal(await page.textContent('[data-preview=continue]'), 'Cannot continue');
    await page.click('[data-preview=cancel]');
    assert.match(await result, /^cancelled/);
    assert.equal(walletCalls, 3);
    await page.close();
  });

  await t.test('signHash (raw data) shows a plain warning box; Cancel stops it', async () => {
    const page = await openApp();
    const result = page.evaluate((a) => window.signHashOnly(a), A);
    await page.waitForFunction(() => /signature we cannot read/.test(document.querySelector('[data-koinos-tx-preview]')?.shadowRoot?.textContent ?? ''));
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.match(await result, /^cancelled: You cancelled this signature/);
    assert.equal(await page.evaluate(() => window.hashSigned === true), false);
    await page.close();
  });

  await t.test('our page: "Try it" shows the same box, for an example', async () => {
    const page = await browser.newPage();
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    await page.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname), (r) => r.abort());
    await page.goto(`${base}/sign-preview/`);
    await page.waitForSelector('#examples button');
    await page.click('#examples button:nth-of-type(4)'); // code upload
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])');
    assert.match(await frame.textContent('#operations'), /program code/);
    await page.click('[data-preview=cancel]');
    await page.waitForFunction(() => /You pressed Cancel/.test(document.querySelector('#status')?.textContent ?? ''));
    await page.close();
  });

  for (const m of nodeCalls) assert.ok(READS.has(m), `the box sent something that is not a read: ${m}`);
  assert.ok(nodeCalls.length > 0, 'the box read the local chain');
  assert.deepEqual(problems, []);
});
