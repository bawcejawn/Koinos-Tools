// Pocket Signer from a Koinos Tools page, in a real browser (Chromium): two sites on two addresses, like the real
// ones (Koinos Tools on localhost, Pocket Signer on 127.0.0.1), talking only with postMessage. A pretend node
// answers; every other request is blocked, so nothing can reach mainnet. Keys are made at run time.
// Checks: "Use Pocket Signer" in the Connect wallet menu opens Pocket Signer; the address is shared only after
// "Share my address"; a page's transaction is signed only after Sign in Pocket Signer's own box, and comes back
// signed by that key; Cancel signs nothing; a transaction for another wallet is refused; the next page in the
// same tab links up again by itself; Disconnect in Pocket Signer is heard; neither site stores the key.
// Fewer taps (2026-12-18): a site's request shows first, at the top, and again when the tab comes back; "Back to
// <site>" after Sign and Cancel; the same key opened again in the same tab is shared without the Share step.
// Run it with:  npm run test:pocket-signer  (needs Playwright's Chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode } from '../../kit/testing/pretend-node.js';
import { exportSite } from '../src/export.js';
import { MAINNET_CHAIN_ID, KOIN_MAINNET } from '../src/pocket.js';
// The same link from a small example site (A Few Pools / Knode Games style): its own test, run with this file so
// `npm run test:pocket-signer` covers it.
import './example-site.part.js';
import { waitUntil } from '../../kit/testing/wait-until.js';

const SITE_DIR = fileURLToPath(new URL('../../../site/', import.meta.url));

function uint64Message(value) {
  const bytes = [0x08];
  let v = BigInt(value);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return utils.encodeBase64(new Uint8Array(bytes));
}

// A finished KOIN transfer from `from`, as a Koinos Tools page builds it (unsigned).
async function transfer(from, to, value = '100000000') {
  const koin = new Contract({ id: KOIN_MAINNET, abi: utils.tokenAbi });
  const { operation } = await koin.functions.transfer({ from, to, value }, { onlyOperation: true });
  const tx = new Transaction({ options: { chainId: MAINNET_CHAIN_ID, payer: from, nonce: utils.encodeBase64url(new Uint8Array([0x08, 0x01])), rcLimit: '10000000' } });
  await tx.pushOperation(operation);
  await tx.prepare();
  return JSON.parse(JSON.stringify(tx.transaction));
}

test('Pocket Signer from the Connect wallet menu', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const out = mkdtempSync(join(tmpdir(), 'pocket-signer-site-'));
  exportSite({ out });
  const pocketServer = createSiteServer(out);
  const toolsServer = createSiteServer(SITE_DIR);
  await new Promise((r) => pocketServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => toolsServer.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    pocketServer.close();
    toolsServer.close();
    rmSync(out, { recursive: true, force: true });
  });
  const pocket = `http://127.0.0.1:${pocketServer.address().port}`;
  const tools = `http://localhost:${toolsServer.address().port}`;

  let historyGate = null; // holds the history read back while set
  const waitFor = async (ok) => { for (let i = 0; i < 200 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), 'waited 10 s'); };
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const problems = [];
  context.on('page', (p) => {
    p.on('pageerror', (e) => problems.push(`pageerror ${p.url()}: ${e.message}`));
    p.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
    // On a busy machine a script that fails to load leaves no trace: name it, so a failure says why.
    p.on('requestfailed', (r) => { if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(r.url())) problems.push(`requestfailed ${r.url()}: ${r.failure()?.errorText}`); });
  });
  // Both test sites load; everything else is blocked; the public nodes are answered by the pretend node.
  await context.route('**/*', (route) => {
    const url = route.request().url();
    return url.startsWith(pocket) || url.startsWith(tools) ? route.continue() : route.abort('internetdisconnected');
  });
  const node = await pretendNode(context, {
    site: pocket,
    answers: {
      'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
      'chain.get_account_rc': { rc: '300000000' },
      'chain.get_account_nonce': { nonce: 'KAA=' },
      // History for the look-alike receiver check: none, unless a test holds it back to keep a Review building.
      'account_history.get_account_history': async () => { await historyGate?.promise; return { values: [] }; },
      'chain.read_contract': ({ contract_id: id, entry_point: entry }) => {
        if (id === KOIN_MAINNET && entry === 0x5c721497) return { result: uint64Message(2_500_000_000n) };
        // KOIN's symbol and decimals: Pocket Signer's own sends read them from both nodes.
        if (id === KOIN_MAINNET && entry === 0xb76a7ca1) return { result: utils.encodeBase64(new Uint8Array([0x0a, 4, ...new TextEncoder().encode('KOIN')])) };
        if (id === KOIN_MAINNET && entry === 0x82a3537f) return { result: utils.encodeBase64(new Uint8Array([0x0a, 4, ...new TextEncoder().encode('Koin')])) };
        if (id === KOIN_MAINNET && entry === 0xee80fd2f) return { result: uint64Message(8) };
        throw new Error('pretend node: unknown read');
      },
    },
  });
  // pretendNode's own catch-all only lets the Pocket Signer site through: let Koinos Tools through too.
  await context.route(`${tools}/**`, (route) => route.continue());

  const me = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  const other = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) }).getAddress();
  const page = await context.newPage();
  const toolsUrl = (path) => `${tools}/${path}?pocket=${encodeURIComponent(pocket)}`;
  await page.goto(toolsUrl('token-holders/'));
  await page.waitForSelector('details.wallet-bar > summary', { timeout: 20_000 })
    .catch((e) => { throw new Error(`the Connect wallet spot was never drawn (${e.message}). Page problems: ${problems.join(' | ') || 'none'}`); });
  let popup;

  await t.test('"Don\'t share" leaves the wallet choice as it was', async () => {
    await page.click('details.wallet-bar > summary');
    const [p] = await Promise.all([context.waitForEvent('page'), page.click('.wallet-row[data-chain="koinos"] button.pocket-connect')]);
    await p.waitForSelector('#share-card:not([hidden])');
    await p.click('#share-no');
    await page.waitForFunction(() => /not to share/.test(document.querySelector('.wallet-row[data-chain="koinos"] .wallet-address')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos-via')), null, 'not left on Pocket Signer');
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos')), null);
    await p.close();
  });

  await t.test('"Use Pocket Signer" opens Pocket Signer, which shares the address only after Share', async () => {
    const [p] = await Promise.all([context.waitForEvent('page'), page.click('.wallet-row[data-chain="koinos"] button.pocket-connect')]);
    popup = p;
    assert.match(await popup.textContent('#open-card .address-check'), /pocket-signer\.pages\.dev/, 'says which address to check, right above the key box');
    // a random name for this tab's Pocket Signer tab, never a fixed public one another page could look up
    const name = await popup.evaluate(() => window.name);
    assert.match(name, /^pocket-[0-9a-f]{24}$/);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('koinos-tools.pocket-window')), name);
    const otherTab = await context.newPage();
    await otherTab.goto(toolsUrl('token-holders/'));
    assert.equal(await otherTab.evaluate(() => sessionStorage.getItem('koinos-tools.pocket-window')), null, 'each tab makes its own');
    await otherTab.close();
    await popup.waitForSelector('#link-card:not([hidden])');
    assert.equal(await popup.textContent('#link-origin'), tools);
    assert.equal(await popup.textContent('#link-name'), 'A test page on this computer');
    await popup.waitForSelector('#share-card:not([hidden])');
    assert.equal(await popup.isDisabled('#share-yes'), true, 'no key open yet');
    await popup.fill('#key-input', me.getPrivateKey('wif'));
    await popup.click('#open-key');
    await popup.waitForSelector('#share-yes:not([disabled])');
    // not shared yet: the Koinos Tools page still waits
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos')), null);
    await popup.click('#share-yes');
    await page.waitForFunction(() => /Connected with Pocket Signer/.test(document.querySelector('.wallet-row[data-chain="koinos"] .wallet-address')?.textContent ?? ''));
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos-via')), 'pocket');
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos'))), [me.getAddress()]);
  });

  const ask = (tx) => page.evaluate(async ({ tx: t1, address }) => {
    const { walletSigner } = await import('/assets/wallet.js');
    window.answer = walletSigner(address).signTransaction(t1, {}).then((s) => ({ ok: s }), (e) => ({ error: e.message }));
    return true;
  }, { tx, address: me.getAddress() });
  const answer = () => page.evaluate(() => window.answer);

  await t.test('a page\'s transaction is signed only after Sign in Pocket Signer\'s own box', async () => {
    const tx = await transfer(me.getAddress(), other);
    await ask(tx);
    await popup.waitForSelector('#check-card:not([hidden])');
    await popup.waitForFunction(() => document.querySelector('#verdict').textContent.length > 0 && !/Reading/.test(document.querySelector('#verdict').textContent));
    assert.match(await popup.textContent('#check-who'), /asks you to sign this/);
    assert.match(await popup.textContent('#check-ops'), /1 KOIN/);
    assert.match(await popup.textContent('#check-headline'), new RegExp(`^Send 1 KOIN to ${other}\\.$`), 'one plain sentence first');
    assert.equal(await popup.evaluate(() => document.getElementById('check-details').open), false, 'a plain, warning-free request keeps the raw details folded');
    assert.match(await popup.textContent('#check-note'), /real transaction/);
    assert.equal(await popup.textContent('#sign'), 'Sign');
    // the site's request is at the top, right under the link card, not below the wallet and send cards
    assert.equal(await popup.evaluate(() => document.querySelector('#check-card').previousElementSibling.id), 'link-card');
    assert.equal(await popup.isVisible('#back-box'), false, 'no "Back" button while a request waits');
    // scrolled away, then the tab comes back to the front: the request is in view again, and Sign waits its moment
    // again so a tap meant for something else cannot land on it
    await popup.waitForSelector('#sign:not([disabled])');
    await popup.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await popup.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await popup.isDisabled('#sign'), true, 'Sign is off right after the tab comes back');
    const top = await popup.evaluate(() => document.querySelector('#check-card').getBoundingClientRect().top);
    assert.ok(top > -2 && top < 60, `the request box is at the top of the screen (${top})`);
    // nothing came back yet
    const pending = await page.evaluate(() => Promise.race([window.answer, new Promise((r) => setTimeout(() => r('waiting'), 300))]));
    assert.equal(pending, 'waiting');
    await popup.waitForSelector('#sign:not([disabled])');
    await popup.click('#sign');
    const r = await answer();
    assert.ok(r.ok, r.error);
    assert.equal(r.ok.id, tx.id);
    assert.deepEqual(r.ok.operations, tx.operations);
    const recovered = Signer.recoverAddress(utils.toUint8Array(r.ok.id.slice(6)), utils.decodeBase64url(r.ok.signatures[0]));
    assert.equal(recovered, me.getAddress());
    await popup.waitForSelector('#check-card', { state: 'hidden' });
    // a big "Back to <site>" button; pressing it never closes this tab (that would drop the key)
    await popup.waitForSelector('#back-box:not([hidden])');
    assert.equal(await popup.textContent('#back-to-site'), 'Back to A test page on this computer');
    assert.match(await popup.textContent('#back-box'), /tab button/);
    await popup.click('#back-to-site');
    assert.equal(popup.isClosed(), false);
    assert.equal(await popup.isVisible('#wallet-card'), true, 'the key is still open');
  });

  await t.test('Cancel in Pocket Signer signs nothing', async () => {
    await ask(await transfer(me.getAddress(), other, '5'));
    await popup.waitForSelector('#check-card:not([hidden])');
    assert.equal(await popup.isVisible('#back-box'), false, 'the next request hides the old "Back" button');
    await popup.click('#cancel');
    const r = await answer();
    assert.match(r.error, /Cancel/);
    await popup.waitForSelector('#back-box:not([hidden])');
  });

  await t.test('one request at a time; a send started in Pocket Signer refuses the page\'s open request', async () => {
    await ask(await transfer(me.getAddress(), other, '11'));
    await popup.waitForSelector('#check-card:not([hidden])');
    const second = await page.evaluate(async ({ t1, address }) => {
      const { walletSigner } = await import('/assets/wallet.js');
      return walletSigner(address).signTransaction(t1, {}).then(() => 'signed', (e) => e.message);
    }, { t1: await transfer(me.getAddress(), other, '12'), address: me.getAddress() });
    assert.match(second, /busy/);
    // the first request is still there; starting a send in Pocket Signer itself refuses it
    await popup.fill('#to', other);
    await popup.fill('#amount', '1');
    await popup.click('#review');
    const r = await answer();
    assert.match(r.error, /started a send in Pocket Signer/);
    await popup.waitForSelector('#check-card:not([hidden])');
    assert.equal(await popup.evaluate(() => document.querySelector('#check-card').previousElementSibling.id), 'send-card', 'its own send: the box under the send form');
    await popup.click('#cancel');
  });

  await t.test('Disconnect while a send is still being built leaves Pocket Signer free for the page\'s next request', async () => {
    let open;
    historyGate = { promise: new Promise((r) => { open = r; }) };
    await popup.fill('#to', other);
    await popup.fill('#amount', '1');
    await popup.click('#review');
    // Disconnect while the Review waits on the history read (the last step before the box).
    await popup.waitForFunction(() => /Building/.test(document.querySelector('#send-status')?.textContent ?? ''));
    await waitFor(() => node.calls.some((c) => c.method === 'account_history.get_account_history'));
    await popup.click('#disconnect');
    open();
    historyGate = null;
    await popup.fill('#key-input', me.getPrivateKey('wif'));
    await popup.click('#open-key');
    await popup.waitForSelector('#wallet-card:not([hidden])');
    await ask(await transfer(me.getAddress(), other, '13'));
    await popup.waitForSelector('#check-card:not([hidden]), #share-yes:not([disabled]):visible');
    if (await popup.isVisible('#share-yes')) await popup.click('#share-yes');
    await popup.waitForSelector('#check-card:not([hidden])');
    assert.doesNotMatch(await popup.textContent('#check-card'), /busy/);
    await popup.click('#cancel');
    assert.match((await answer()).error, /Cancel/);
  });

  await t.test('a transaction for another wallet is refused before any box', async () => {
    await ask(await transfer(other, me.getAddress()));
    const r = await answer();
    assert.match(r.error, /another wallet|Nothing was signed/);
  });

  await t.test('the next Koinos Tools page in the same tab links up again by itself, and "Open Pocket Signer" never reloads it', async () => {
    await page.goto(toolsUrl('portfolio/'));
    // pressed before the Pocket Signer tab said hello to this page: it is found by name and only brought forward
    let opened = 0;
    const count = () => { opened += 1; };
    context.on('page', count);
    await page.click('details.wallet-bar > summary');
    await page.click('.wallet-row[data-chain="koinos"] button.pocket-open');
    await page.waitForTimeout(500);
    context.off('page', count);
    assert.equal(opened, 0, 'no new tab');
    assert.equal(await popup.isVisible('#wallet-card'), true, 'the key is still open');
    await waitUntil(page, async () => (await import('/assets/pocket-link.js')).pocketOpen(), null, { timeout: 10_000 });
    const tx = await transfer(me.getAddress(), other, '7');
    await ask(tx);
    await popup.waitForSelector('#sign:not([disabled])');
    await popup.click('#sign');
    const r = await answer();
    assert.equal(r.ok?.id, tx.id, r.error);
  });

  await t.test('the same key opened again in the same tab is shared without the Share step; another key still asks', async () => {
    // the key is dropped without the person pressing Disconnect (as after 5 quiet minutes)
    await popup.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await popup.waitForSelector('#open-card:not([hidden])');
    const tx = await transfer(me.getAddress(), other, '3');
    await ask(tx);
    await popup.waitForSelector('#share-card:not([hidden])');
    await popup.fill('#key-input', me.getPrivateKey('wif'));
    await popup.click('#open-key');
    // no Share press: the address goes back by itself, then the request comes straight to the box
    await popup.waitForSelector('#check-card:not([hidden])');
    assert.equal(await popup.isVisible('#share-card'), false);
    assert.match(await popup.textContent('#link-status'), /shared with .* again|asks you to sign|Check the box/);
    const kept = await popup.evaluate(() => sessionStorage.getItem('pocket-signer.shared.v1'));
    assert.deepEqual(JSON.parse(kept), { v: 1, origin: tools, address: me.getAddress() }, 'only the site and the public address');
    await popup.waitForSelector('#sign:not([disabled])');
    await popup.click('#sign');
    const r = await answer();
    assert.equal(r.ok?.id, tx.id, r.error);

    // a different key in the same tab: the Share step is back
    const stranger = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
    await popup.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await popup.waitForSelector('#open-card:not([hidden])');
    await ask(await transfer(me.getAddress(), other, '4'));
    await popup.waitForSelector('#share-card:not([hidden])');
    await popup.fill('#key-input', stranger.getPrivateKey('wif'));
    await popup.click('#open-key');
    await popup.waitForSelector('#share-yes:not([disabled])');
    await popup.waitForTimeout(300);
    assert.equal(await popup.isVisible('#share-card'), true, 'a different key still asks');
    await popup.click('#share-no');
    const r2 = await answer();
    assert.match(r2.error, /not to share/);
    assert.equal(await popup.evaluate(() => sessionStorage.getItem('pocket-signer.shared.v1')), null, '"Don\'t share" forgets it');
  });

  await t.test('Disconnect in Pocket Signer is heard, and nothing is kept on either site', async () => {
    // share again first, so Disconnect has something to forget
    await popup.click('#disconnect');
    await popup.fill('#key-input', me.getPrivateKey('wif'));
    await popup.click('#open-key');
    await popup.waitForSelector('#wallet-card:not([hidden])');
    await page.evaluate(async () => { window.shared = (await import('/assets/pocket-link.js')).pocketAccounts(); return true; });
    await popup.waitForSelector('#share-yes:not([disabled])');
    await popup.click('#share-yes');
    assert.deepEqual(await page.evaluate(() => window.shared), [me.getAddress()]);
    assert.ok(await popup.evaluate(() => sessionStorage.getItem('pocket-signer.shared.v1')));
    await popup.click('#disconnect');
    assert.equal(await popup.evaluate(() => sessionStorage.getItem('pocket-signer.shared.v1')), null, 'Disconnect forgets the share');
    assert.equal(await popup.isVisible('#back-box'), false, 'no "Back" button left after Disconnect');
    assert.doesNotMatch(await popup.textContent('#link-status'), /shared with/, 'no "shared" line left after Disconnect');
    assert.match(await popup.textContent('#link-status'), /Disconnected/);
    assert.match(await popup.textContent('#link-title'), /is not connected/, 'nothing is asking now');
    await ask(await transfer(me.getAddress(), other, '9'));
    // the address must be shared again (no key is open): the share card asks, the page waits
    await popup.waitForSelector('#share-card:not([hidden])');
    assert.equal(await popup.isDisabled('#share-yes'), true);
    await popup.click('#share-no');
    const r = await answer();
    assert.match(r.error, /not to share/);
    const wif = me.getPrivateKey('wif');
    for (const p of [page, popup]) {
      const kept = await p.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
      assert.ok(!kept.includes(wif), 'the key is never stored');
    }
    assert.deepEqual(problems, []);
  });

  for (const how of ['while Kondor is asked', 'and the person takes 3 minutes']) {
    await t.test(`a page's own Connect button: "Use Pocket Signer" in the waiting box connects that page, ${how}`, async () => {
      const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36' });
      await fresh.route('**/*', (route) => (route.request().url().startsWith(pocket) || route.request().url().startsWith(tools) ? route.continue() : route.abort('internetdisconnected')));
      const p1 = await fresh.newPage();
      if (how.includes('3 minutes')) await p1.clock.install();
      await p1.goto(toolsUrl('allowances/'));
      // The page's own button ("Connect Kondor to cancel") sits under the list of approvals.
      await p1.evaluate(() => { document.querySelector('#results').hidden = false; });
      await p1.click('#connect');
      await p1.waitForSelector('#kondor-pocket');
      assert.match(await p1.textContent('#kondor-wait-text'), /On a phone, use Pocket Signer/);
      const [signer] = await Promise.all([fresh.waitForEvent('page'), p1.click('#kondor-pocket')]);
      await signer.waitForSelector('#share-card:not([hidden])');
      if (how.includes('3 minutes')) {
        await p1.clock.fastForward(180_000);
        await p1.waitForFunction(() => /did not answer/.test(document.querySelector('#status').textContent));
      }
      await signer.fill('#key-input', me.getPrivateKey('wif'));
      await signer.click('#open-key');
      await signer.waitForSelector('#share-yes:not([disabled])');
      await signer.click('#share-yes');
      await p1.waitForFunction((a) => document.querySelector('#owner').value === a, me.getAddress());
      assert.equal(await p1.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos-via')), 'pocket');
      await p1.waitForFunction(() => !/did not answer/.test(document.querySelector('#status').textContent));
      await fresh.close();
    });
  }

  await t.test('Pocket Signer picked while Kondor\'s script still loads counts, even when that script never comes', async () => {
    const fresh = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let stopKondor;
    const held = new Promise((yes) => { stopKondor = yes; });
    await fresh.route('**/*', (route) => (route.request().url().startsWith(pocket) || route.request().url().startsWith(tools) ? route.continue() : route.abort('internetdisconnected')));
    await fresh.route('**/kondor.min.js', async (route) => { await held; await route.abort(); });
    const p1 = await fresh.newPage();
    await p1.goto(toolsUrl('connect-button-kit/')); // this page has no Kondor script of its own: wallet.js fetches it
    await p1.evaluate(async () => {
      const { kondorAccounts } = await import('../assets/wallet.js');
      const b = document.createElement('button');
      b.id = 'connect';
      b.textContent = 'Connect';
      b.addEventListener('click', () => { kondorAccounts().then((a) => { b.dataset.got = a[0].address; }, (e) => { b.dataset.got = e.message; }); });
      document.querySelector('main').prepend(b);
    });
    await p1.click('#connect');
    const [signer] = await Promise.all([fresh.waitForEvent('page'), p1.click('#kondor-pocket')]);
    stopKondor();
    await signer.waitForSelector('#share-card:not([hidden])');
    await signer.fill('#key-input', me.getPrivateKey('wif'));
    await signer.click('#open-key');
    await signer.waitForSelector('#share-yes:not([disabled])');
    await signer.click('#share-yes');
    await p1.waitForFunction(() => document.getElementById('connect').dataset.got);
    assert.equal(await p1.getAttribute('#connect', 'data-got'), me.getAddress());
    await fresh.close();
  });

  for (const slow of [false, true]) {
    await t.test(`the big "see your own" button connects with Pocket Signer and fills the page${slow ? ', also after 3 minutes' : ''}`, async () => {
      const fresh = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await fresh.route('**/*', (route) => (route.request().url().startsWith(pocket) || route.request().url().startsWith(tools) ? route.continue() : route.abort('internetdisconnected')));
      const p1 = await fresh.newPage();
      if (slow) await p1.clock.install();
      await p1.goto(toolsUrl('wallet-history/'));
      await p1.click('.connect-button');
      const [signer] = await Promise.all([fresh.waitForEvent('page'), p1.click('.connect-cta #kondor-pocket')]);
      await signer.waitForSelector('#share-card:not([hidden])');
      if (slow) {
        await p1.clock.fastForward(180_000);
        await p1.waitForFunction(() => /did not answer/.test(document.querySelector('.connect-cta').textContent));
      }
      await signer.fill('#key-input', me.getPrivateKey('wif'));
      await signer.click('#open-key');
      await signer.waitForSelector('#share-yes:not([disabled])');
      await signer.click('#share-yes');
      await p1.waitForFunction((a) => document.querySelector('[data-wallet-cta]').value === a, me.getAddress());
      await p1.waitForSelector('.connect-cta.connected');
      assert.equal(await p1.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos-via')), 'pocket');
      await fresh.close();
    });
  }
});
