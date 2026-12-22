// Pocket Signer from a small example site, the way A Few Pools and Knode Games use it: a page of its own, on its own
// address, that copied ONLY site/assets/pocket-link.js (nothing else from Koinos Tools) and builds its own
// transactions. Two sites on two addresses, talking only with postMessage; a pretend node answers and every other
// request is blocked, so nothing can reach mainnet. Keys are made at run time.
// Checks (security review 2026-12-22): a pool swap shows every detail (who receives, the minimum out) and who pays
// the Mana; an action Pocket Signer cannot read needs the extra tick; a request with an out-of-range function number
// is refused; a signed answer comes back for this key;
// the second request needs no Share step; Disconnect is heard by the site.
// Loaded by pocket-link.e2e.js. Run it with:  npm run test:pocket-signer  (needs Playwright's Chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode } from '../../kit/testing/pretend-node.js';
import { exportSite } from '../src/export.js';
import { MAINNET_CHAIN_ID, KOIN_MAINNET } from '../src/pocket.js';
import { VHP_MAINNET as VHP } from '../src/send-check.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const AFP_ABI = JSON.parse(readFileSync(join(ROOT, 'site/abi-registry/abis/afp-pool.json'), 'utf8'));

// The example site: one page, the copied client file, and its own two buttons.
const EXAMPLE_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Example site</title></head>
<body>
  <button id="connect" type="button">Use Pocket Signer</button>
  <button id="sign" type="button">Do it</button>
  <p id="out"></p>
  <script type="module">
    import { pocketAccounts, pocketSigner } from './pocket-link.js';
    window.results = [];
    window.disconnects = 0;
    document.addEventListener('koinos-tools:pocket-disconnected', () => { window.disconnects += 1; });
    document.getElementById('connect').addEventListener('click', async () => {
      try { window.address = (await pocketAccounts())[0]; } catch (e) { window.results.push({ error: e.message }); }
    });
    document.getElementById('sign').addEventListener('click', async () => {
      try {
        const signed = await pocketSigner(window.address).signTransaction(window.nextTx);
        window.results.push({ signed });
      } catch (e) { window.results.push({ error: e.message }); }
    });
  </script>
</body></html>
`;

async function prepared(from, operation, { rcLimit = '10000000' } = {}) {
  const tx = new Transaction({ options: { chainId: MAINNET_CHAIN_ID, payer: from, nonce: utils.encodeBase64url(new Uint8Array([0x08, 0x01])), rcLimit } });
  await tx.pushOperation(operation);
  await tx.prepare();
  return JSON.parse(JSON.stringify(tx.transaction));
}

test('Pocket Signer from a small example site (A Few Pools / Knode Games style)', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const out = mkdtempSync(join(tmpdir(), 'pocket-signer-site-'));
  const example = mkdtempSync(join(tmpdir(), 'pocket-example-'));
  exportSite({ out });
  writeFileSync(join(example, 'index.html'), EXAMPLE_HTML);
  copyFileSync(join(ROOT, 'site/assets/pocket-link.js'), join(example, 'pocket-link.js'));
  const pocketServer = createSiteServer(out);
  const exampleServer = createSiteServer(example);
  await new Promise((r) => pocketServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => exampleServer.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    pocketServer.close();
    exampleServer.close();
    rmSync(out, { recursive: true, force: true });
    rmSync(example, { recursive: true, force: true });
  });
  const pocket = `http://127.0.0.1:${pocketServer.address().port}`;
  const site = `http://localhost:${exampleServer.address().port}`;

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const problems = [];
  context.on('page', (p) => {
    p.on('pageerror', (e) => problems.push(`pageerror ${p.url()}: ${e.message}`));
    p.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
  });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    return url.startsWith(pocket) || url.startsWith(site) ? route.continue() : route.abort('internetdisconnected');
  });
  await pretendNode(context, {
    site: pocket,
    answers: {
      'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
      'chain.get_account_rc': { rc: '300000000' },
      'chain.get_account_nonce': { nonce: 'KAA=' },
      'chain.read_contract': () => { throw new Error('pretend node: unknown read'); },
    },
  });
  await context.route(`${site}/**`, (route) => route.continue());

  const me = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  const other = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
  const unlisted = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
  const page = await context.newPage();
  await page.goto(`${site}/?pocket=${encodeURIComponent(pocket)}`);
  let popup;
  const results = () => page.evaluate(() => window.results.length);
  const lastResult = () => page.evaluate(() => window.results.at(-1));
  async function ask(tx) {
    const before = await results();
    await page.evaluate((x) => { window.nextTx = x; }, tx);
    await page.click('#sign');
    return before;
  }
  const answered = (before) => page.waitForFunction((n) => window.results.length > n, before);

  await t.test('connect: open the key, Share, the site gets the address', async () => {
    const [p] = await Promise.all([context.waitForEvent('page'), page.click('#connect')]);
    popup = p;
    await popup.waitForSelector('#share-card:not([hidden])');
    assert.match(await popup.textContent('#open-card .address-check'), /check the address bar/i, 'the key box says to check the address bar');
    assert.match(await popup.textContent('#link-title'), /wants to connect/, 'step 1: the site wants to connect');
    assert.match(await popup.textContent('#link-card'), /Coming back to this tab\? Check the address bar first/, 'the link card keeps the "check again when you come back" line');
    assert.match(await popup.textContent('#share-title'), /Share your address with .+\?/, 'step 2 names the site');
    await popup.fill('#key-input', me.getPrivateKey('wif'));
    await popup.click('#open-key');
    await popup.click('#share-yes');
    await page.waitForFunction(() => Boolean(window.address));
    assert.equal(await page.evaluate(() => window.address), me.getAddress());
  });

  const pool = new Contract({ id: AFP_POOL, abi: AFP_ABI });
  const swapOp = async (more = {}) => (await pool.functions.swap({ from: me.getAddress(), token_in: KOIN_MAINNET, token_out: VHP, amount_in: '100000000', min_out: '4242', receiver: me.getAddress(), ...more }, { onlyOperation: true })).operation;
  const readBox = async () => {
    await popup.waitForSelector('#check-card:not([hidden])');
    await popup.waitForFunction(() => !/Reading/.test(document.getElementById('verdict').textContent));
    return {
      headline: await popup.textContent('#check-headline'),
      open: await popup.evaluate(() => document.getElementById('check-details').open),
      verdict: await popup.getAttribute('#verdict', 'class'),
    };
  };

  await t.test('a pool swap opens with one plain sentence from our own lists; every raw field and the payer stay under Every detail; Sign returns it signed', async () => {
    const tx = await prepared(me.getAddress(), await swapOp());
    const before = await ask(tx);
    const box = await readBox();
    assert.equal(box.headline, 'Swap 1 KOIN for at least 0.00004242 VHP, on A Few Pools. The coins go to you.');
    assert.equal(box.open, false, 'nothing to warn about: the details stay folded');
    assert.match(await popup.textContent('#verdict'), /Still check the amounts and addresses above\.$/, 'the sentence is above the verdict');
    assert.ok(await popup.isVisible('#check-headline'));
    assert.ok(await popup.isHidden('#check-ops'), 'raw fields folded away');
    const ops = await popup.textContent('#check-ops');
    assert.match(ops, /swap/);
    assert.match(ops, /min_out: 4,?242|min_out: 4242/, 'the raw minimum out is still there under Every detail');
    assert.ok((await popup.textContent('#check-summary')).includes(`Mana paid by: ${me.getAddress()} (you)`));
    assert.ok(await popup.isHidden('#risk-box'), 'a readable call to you needs no extra tick');
    // the order: sentence, verdict, buttons, the one-line note, then the fold
    const order = await popup.evaluate(() => [...document.querySelectorAll('#check-card > *')].filter((e) => !e.hidden).map((e) => e.id || e.className));
    assert.deepEqual(order.filter((x) => ['check-headline', 'verdict', 'check-note', 'check-details'].includes(x)), ['check-headline', 'verdict', 'check-note', 'check-details']);
    await popup.waitForFunction(() => !document.getElementById('sign').disabled);
    await popup.click('#sign');
    await answered(before);
    const r = await lastResult();
    assert.ok(r.signed, JSON.stringify(r));
    assert.equal(r.signed.signatures.length, 1);
    assert.equal(r.signed.id, tx.id);
    assert.ok(await popup.isVisible('#back-to-site'), '"Back to" the site after Sign');
  });

  await t.test('a swap whose coins go to someone else says so in red, opens the details and waits for the tick', async () => {
    const before = await ask(await prepared(me.getAddress(), await swapOp({ receiver: other })));
    const box = await readBox();
    assert.match(box.headline, new RegExp(`The coins go to ${other}, NOT to your wallet`));
    assert.equal(await popup.evaluate(() => document.querySelector('#check-headline li').classList.contains('bad')), true, 'in red');
    assert.match(box.verdict, /\bdanger\b/);
    assert.equal(box.open, true);
    await popup.waitForSelector('#risk-box:not([hidden])');
    await popup.waitForTimeout(1000);
    assert.ok(await popup.isDisabled('#sign'), 'Sign waits for the tick');
    await popup.click('#cancel');
    await answered(before);
  });

  await t.test('a token not on our list keeps its raw number, whatever the token calls itself', async () => {
    const before = await ask(await prepared(me.getAddress(), await swapOp({ token_out: unlisted })));
    const box = await readBox();
    assert.match(box.headline, new RegExp(`at least 4242 \\(raw units\\) of a token we do not know \\(${unlisted}\\)`));
    assert.equal(box.open, true, 'a warning opens the details');
    assert.match(await popup.textContent('#check-warnings'), /do not know the token/);
    await popup.click('#cancel');
    await answered(before);
  });

  await t.test('a call to a look-alike of the pool is never called A Few Pools, whatever the page says', async () => {
    const fakePool = new Contract({ id: unlisted, abi: AFP_ABI });
    const { operation } = await fakePool.functions.swap({ from: me.getAddress(), token_in: KOIN_MAINNET, token_out: VHP, amount_in: '100000000', min_out: '1', receiver: me.getAddress() }, { onlyOperation: true });
    const before = await ask(await prepared(me.getAddress(), operation));
    const box = await readBox();
    assert.doesNotMatch(box.headline, /A Few Pools/);
    assert.equal(box.headline, 'Pocket Signer cannot put this into plain words. Read Every detail below.', 'a fixed line, never a name the contract chose');
    assert.equal(box.open, true, 'a call we cannot say plainly opens the details');
    await popup.click('#cancel');
    await answered(before);
  });

  await t.test('a readable call we have no sentence for: the fixed line, the details open, and the green line points to them', async () => {
    const { operation } = await pool.functions.transfer_shares({ from: me.getAddress(), to: me.getAddress(), token_a: KOIN_MAINNET, token_b: VHP, shares: '1' }, { onlyOperation: true });
    const before = await ask(await prepared(me.getAddress(), operation));
    const box = await readBox();
    assert.equal(box.headline, 'Pocket Signer cannot put this into plain words. Read Every detail below.');
    assert.equal(box.open, true);
    const verdict = await popup.textContent('#verdict');
    assert.doesNotMatch(verdict, /addresses above/, 'never points up at a line with no amounts');
    assert.match(verdict, /^Nothing worrying found .*under Every detail below\.$/, verdict);
    await popup.click('#cancel');
    await answered(before);
  });

  await t.test('several actions: one numbered sentence each', async () => {
    const koin = new Contract({ id: KOIN_MAINNET, abi: utils.tokenAbi });
    const send = (await koin.functions.transfer({ from: me.getAddress(), to: other, value: '250000000' }, { onlyOperation: true })).operation;
    const tx = new Transaction({ options: { chainId: MAINNET_CHAIN_ID, payer: me.getAddress(), nonce: utils.encodeBase64url(new Uint8Array([0x08, 0x01])), rcLimit: '10000000' } });
    await tx.pushOperation(send);
    await tx.pushOperation(await swapOp());
    await tx.prepare();
    const before = await ask(JSON.parse(JSON.stringify(tx.transaction)));
    await readBox();
    const lines = await popup.$$eval('#check-headline li', (l) => l.map((x) => x.textContent));
    assert.deepEqual(lines, [`1. Send 2.5 KOIN to ${other}.`, '2. Swap 1 KOIN for at least 0.00004242 VHP, on A Few Pools. The coins go to you.']);
    await popup.click('#cancel');
    await answered(before);
  });

  await t.test('an action Pocket Signer cannot read is a "Do not sign" that waits for the tick; Cancel refuses', async () => {
    const tx = await prepared(me.getAddress(), { call_contract: { contract_id: unlisted, entry_point: 0x12345678, args: '' } });
    const before = await ask(tx);
    await popup.waitForSelector('#check-card:not([hidden])');
    await popup.waitForSelector('#risk-box:not([hidden])');
    assert.match(await popup.textContent('#check-warnings'), /cannot read one action/);
    const box = await popup.textContent('#check-card');
    assert.ok((box.match(/not on any list|none of our lists/g) || []).length <= 1, `"not on any list" said at most once: ${box}`);
    await popup.waitForTimeout(1000);
    assert.ok(await popup.isDisabled('#sign'), 'Sign waits for the tick');
    await popup.check('#risk-ok');
    assert.ok(await popup.isEnabled('#sign'));
    await popup.click('#cancel');
    await answered(before);
    assert.match((await lastResult()).error, /Cancel/);
  });

  await t.test('an out-of-range function number is refused before any box is shown', async () => {
    const koin = new Contract({ id: KOIN_MAINNET, abi: utils.tokenAbi });
    const { operation } = await koin.functions.transfer({ from: me.getAddress(), to: other, value: '100000000000' }, { onlyOperation: true });
    const op = JSON.parse(JSON.stringify(operation));
    op.call_contract.entry_point += 2 ** 32;
    const tx = new Transaction({ options: { chainId: MAINNET_CHAIN_ID, payer: me.getAddress(), nonce: utils.encodeBase64url(new Uint8Array([0x08, 0x01])), rcLimit: '10000000' } });
    tx.transaction.operations = [op];
    await tx.prepare();
    const before = await ask(JSON.parse(JSON.stringify(tx.transaction)));
    await answered(before);
    assert.match((await lastResult()).error, /odd function number/);
    assert.ok(await popup.isHidden('#check-card'));
  });

  await t.test('Disconnect in Pocket Signer is heard by the site; nothing was stored on either site', async () => {
    await popup.click('#disconnect');
    await page.waitForFunction(() => window.disconnects > 0);
    for (const p of [page, popup]) {
      const stored = await p.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
      assert.ok(!stored.includes(me.getPrivateKey('wif')), 'no key stored');
    }
    assert.deepEqual(problems, []);
  });
});
