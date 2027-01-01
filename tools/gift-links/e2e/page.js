// The Gift links page in a real browser (Chromium), against the local chain of gift-links.e2e.js.
// The page's "Local test chain" node (127.0.0.1:8280) is answered by the test chain; Kondor is a stand-in
// that signs with the test account's key (memory only). Nothing reaches the internet.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Contract, utils } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { findGiftByKey, newGiftKey, readGift, readGiftLink } from '../src/gifts.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PAGE_NODE = 'http://127.0.0.1:8280';

export async function pageTests(t, { chain, nodeUrl, G, KOIN, alice, bob }) {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}/gift-links/`;
  const { provider } = chain;
  const balance = async (who) => BigInt((await new Contract({ id: KOIN, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');

  async function open(path, signer) {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const problems = [];
    const signed = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    // named in the log, so a failure from another lane's Docker dropping the page's files is known for what it is (full-check.js)
    page.on('requestfailed', (r) => { if (/NETWORK_CHANGED/.test(r.failure()?.errorText)) t.diagnostic(`${r.failure().errorText}: ${r.url()}`); });
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.hostname !== '127.0.0.1' && u.protocol !== 'data:') problems.push(`left this computer: ${r.url()}`);
    });
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const res = await fetch(nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
      return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    await page.exposeFunction('testWalletSign', async (txJson, abisJson) => {
      signed.push(JSON.parse(abisJson));
      return JSON.stringify(await signer.signTransaction(JSON.parse(txJson)));
    });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = {
        getAccounts: async () => [{ name: 'test', address: ${JSON.stringify(signer.getAddress())} }],
        getSigner: (address) => ({
          getAddress: () => address,
          signTransaction: async (tx, abis) => JSON.parse(await window.testWalletSign(JSON.stringify(tx), JSON.stringify(abis ?? {}))),
        }),
      };`,
    }));
    await page.goto(site + path);
    return { page, problems, signed, context };
  }
  const status = (page, id, re, timeout = 120_000) => page.waitForFunction(([i, src]) => new RegExp(src).test(document.getElementById(i).textContent), [id, re.source], { timeout })
    .catch(async (e) => { throw new Error(`${e.message}; ${id}: ${await page.textContent(`#${id}`)}`); });

  async function makeGift(page, amount, note) {
    await page.selectOption('#token-pick', 'other');
    await page.fill('#token', KOIN);
    await page.fill('#amount', amount);
    await page.fill('#days', '3');
    await page.fill('#note', note);
    await page.click('#make-gift');
    await status(page, 'make-status', /is ready: send the link/);
    return page.textContent('#made-link');
  }

  await t.test('Alice sends Bob a gift straight to his wallet with a note; Bob sees it under Gifts I got', async () => {
    const { page, problems, signed, context } = await open('?network=local', alice);
    assert.equal(await page.isVisible('#send'), true, 'Send a gift is the first thing on the page');
    assert.equal(await page.evaluate(() => document.getElementById('link-gift').open), false, 'gift links are folded away');
    await page.click('#send-check');
    await status(page, 'send-status', /Connect Kondor first/);
    await page.click('#connect');
    await status(page, 'send-status', /Connected/);
    await page.fill('#send-to', bob.getAddress());
    await page.fill('#send-amount', '1.25');
    await page.selectOption('#send-token-pick', 'other');
    await page.fill('#send-token', KOIN);
    await page.fill('#send-note', 'Hi <b>Bob</b>, enjoy');
    assert.equal(await page.textContent('#look-big'), '1.25 your token', 'the gift fills in while typing');
    assert.equal(await page.textContent('#look-note'), '“Hi <b>Bob</b>, enjoy”');
    await page.click('#send-check');
    await page.waitForSelector('#send-preview:not([hidden])');
    const lines = await page.textContent('#send-lines');
    assert.match(lines, /You send 1\.25 /);
    assert.match(lines, new RegExp(bob.getAddress()));
    assert.match(lines, /nothing for them to claim/);
    assert.match(lines, /“Hi <b>Bob<\/b>, enjoy”/);
    const before = await balance(bob.getAddress());
    await page.click('#send-now');
    await status(page, 'send-status', /Sent! 1\.25 \S+ arrived/);
    assert.match(await page.textContent('#look-big'), /^… /, 'the picture does not keep the gift that was just sent');
    assert.equal(await balance(bob.getAddress()) - before, 125000000n);
    assert.equal(signed.length, 2, 'the free test run, then the real one');
    assert.equal(await page.locator('#send-status b, #send-lines b').count(), 0, 'the note is text');
    assert.deepEqual(problems, []);
    await context.close();

    // Bob: no claiming. The gift is already his; the page lists it with Alice's note.
    const bobPage = await open('?network=local', bob);
    await bobPage.page.click('#connect');
    assert.equal(await bobPage.page.inputValue('#got-address'), bob.getAddress());
    await bobPage.page.evaluate(() => { document.getElementById('got-box').open = true; });
    // the node's account history can lag its blocks by a minute or more: look again until it catches up
    for (let i = 0; i < 180; i += 1) {
      await bobPage.page.waitForFunction(() => !/Looking/.test(document.getElementById('got-status').textContent), null, { timeout: 60_000 });
      if (/Hi <b>Bob<\/b>, enjoy/.test(await bobPage.page.textContent('#got-list'))) break;
      await new Promise((r) => setTimeout(r, 1000));
      await bobPage.page.click('#got-show');
    }
    assert.match(await bobPage.page.textContent('#got-list'), /🎁 1\.25 \S+ sent by .*Note written by the sender \(anyone can write anything\): “Hi <b>Bob<\/b>, enjoy/s, `status: ${await bobPage.page.textContent('#got-status')} problems: ${bobPage.problems.join('; ')}`);
    // AB-044: on a test network the token is not checked against any list, and the page says so
    assert.match(await bobPage.page.textContent('#got-list'), /Test network: this token \(\S+\) is not checked against any list/);
    assert.equal(await bobPage.page.locator('#got-list b').count(), 0, 'the note is text');
    assert.deepEqual(bobPage.problems, []);
    await bobPage.context.close();
  });

  let link;
  await t.test('the node takes a gift and loses its answer: the page says it was sent, and no Send button is left to give twice', async () => {
    const { page, problems, context } = await open('?network=local', alice);
    let sends = 0;
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const sent = JSON.parse(route.request().postData());
      if (sent.method !== 'chain.submit_transaction' || sent.params.broadcast === false) return route.fallback();
      sends += 1;
      await fetch(nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() }); // the chain has it
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: sent.id, error: { code: -32603, message: 'rpc failed, context deadline exceeded' } }) });
    });
    await page.click('#connect');
    await status(page, 'send-status', /Connected/);
    await page.fill('#send-to', bob.getAddress());
    await page.fill('#send-amount', '1.5');
    await page.selectOption('#send-token-pick', 'other');
    await page.fill('#send-token', KOIN);
    await page.click('#send-check');
    await page.waitForSelector('#send-preview:not([hidden])');
    const before = await balance(bob.getAddress());
    await page.click('#send-now');
    await status(page, 'send-status', /^It was sent \(transaction 0x1220[0-9a-f]+\), but the result is not confirmed\. Look in your wallet history/);
    assert.equal(await page.isVisible('#send-now'), false, 'one more press cannot give twice');
    for (let i = 0; i < 30 && await balance(bob.getAddress()) === before; i += 1) await new Promise((r) => { setTimeout(r, 1000); });
    assert.equal(await balance(bob.getAddress()) - before, 150000000n, 'it did arrive, once');
    assert.equal(sends, 1);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('Alice makes a gift: the link shows before Kondor signs, and the gift is listed under My gifts', async () => {
    const { page, problems, signed, context } = await open(`?network=local&contract=${G}`, alice);
    assert.match(await page.textContent('#where'), /local test chain/);
    await page.click('#make-gift');
    await status(page, 'make-status', /Connect Kondor first/);
    await page.click('#connect');
    await status(page, 'make-status', /Connected/);
    await page.uncheck('#pay-mana'); // this one is claimed the old way: Bob's Kondor pays the Mana
    link = await makeGift(page, '2', 'Happy birthday <b>Bob</b>');
    const parsed = readGiftLink(new URL(link).hash);
    assert.equal(parsed.contract, G);
    assert.equal(parsed.network, 'local');
    assert.equal(new URL(link).search, '', 'the key is only after the #');
    const gift = await findGiftByKey({ provider, contract: G, address: parsed.address });
    assert.equal(gift.amount, 200000000n);
    assert.equal(gift.note, 'Happy birthday <b>Bob</b>');
    assert.match(await page.getAttribute('#qr-download', 'href'), /^data:image\/png;base64,/);
    assert.equal(signed.length, 2, 'the free test run, then the real one');
    assert.ok(signed[1][G]?.methods?.create, 'Kondor was given the gift contract\'s ABI');
    await page.click('#made button.copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
    await page.waitForSelector(`#mine [data-take-back="${gift.id}"]`);
    assert.equal(await page.locator('#mine b').count(), 0, 'the note is text');
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('Bob opens the link, connects and claims it to his wallet', async () => {
    const { page, problems, context } = await open(new URL(link).hash, bob);
    await page.waitForFunction(() => /2 \S+/.test(document.getElementById('gift-box').textContent));
    assert.match(await page.textContent('#gift-box'), /Happy birthday <b>Bob<\/b>/);
    assert.equal(await page.isDisabled('#claim'), true, 'connect first');
    assert.equal(await page.textContent('#claim'), 'Claim to my wallet', 'no KOIN was added for Mana: Kondor pays');
    await page.click('#connect');
    assert.equal(await page.inputValue('#claim-to'), bob.getAddress());
    await page.waitForFunction(() => !document.getElementById('claim').disabled);
    const before = await balance(bob.getAddress());
    await page.click('#claim');
    await status(page, 'open-status', /Claimed!/);
    assert.equal(await balance(bob.getAddress()) - before, 200000000n);
    // the key left the address bar; the link opened again shows Claimed, with nothing to press
    assert.equal(new URL(page.url()).hash, '');
    await page.goto(`${site}?again=1${new URL(link).hash}`);
    await page.waitForSelector('#open:not([hidden])');
    assert.ok(await page.locator('#got-box').isHidden(), 'someone opening a gift sees no empty "Gifts I got" box');
    await page.waitForFunction(() => /Claimed:/.test(document.getElementById('gift-box').textContent));
    assert.equal(await page.isDisabled('#claim'), true);
    assert.deepEqual(problems, []);
    await context.close();
  });

  for (const lost of [false, true]) await t.test(`someone with NO wallet app and NO KOIN claims a free gift by pasting an address${lost ? ', and the node loses its answer' : ''}`, async () => {
    const maker = await open(`?network=local&contract=${G}`, alice);
    await maker.page.click('#connect');
    await status(maker.page, 'make-status', /Connected/);
    assert.equal(await maker.page.isChecked('#pay-mana'), true, 'free to claim is on by default');
    const free = await makeGift(maker.page, '3', 'for a newcomer');
    await maker.context.close();
    const newcomer = newGiftKey().address; // an address that never had anything
    const context = await browser.newContext();
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname !== '127.0.0.1' && u.protocol !== 'data:') problems.push(`left this computer: ${r.url()}`); });
    const landed = async () => {
      for (const until = Date.now() + 60_000; await balance(newcomer) === 0n && Date.now() < until;) await new Promise((done) => { setTimeout(done, 500); });
    };
    const toNode = (body) => fetch(nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    let held = '';
    let claimCame = false;
    let timeRefused = 0;
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const sent = JSON.parse(route.request().postData());
      // the worst moment: the page has read the gift (not claimed yet), then the claim's block comes, then it asks if the key was used
      if (held && sent.method === 'chain.get_account_nonce') { const body = held; held = ''; await toNode(body); await landed(); claimCame = true; }
      // and then the node no longer tells the time: the gift stays on screen all the same
      if (claimCame && sent.method === 'chain.get_head_info') { timeRefused += 1; return route.abort(); }
      // the claim is on its way, but its answer got lost: it reaches the chain at the worst moment (above), the same every run
      if (lost && sent.method === 'chain.submit_transaction' && sent.params.broadcast !== false) { held = route.request().postData(); return route.abort(); }
      const res = await toNode(route.request().postData());
      return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() });
    });
    // no Kondor at all on this computer
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.goto(site + new URL(free).hash);
    await page.waitForFunction(() => /3 \S+/.test(document.getElementById('gift-box').textContent));
    assert.equal(await page.textContent('#claim'), 'Claim for free');
    assert.match(await page.textContent('#claim-how'), /You sign nothing/);
    await page.fill('#claim-to', newcomer);
    await page.waitForFunction(() => !document.getElementById('claim').disabled);
    await page.click('#claim');
    if (lost) {
      await status(page, 'open-status', /^It was sent \(transaction 0x\w+\), but the result is not confirmed.*Reload this page/);
      assert.doesNotMatch(await page.textContent('#open-status'), /Nothing was sent/);
      // no second press: the page read the gift again by itself, and never says a claim that worked did not go through
      await page.waitForFunction((to) => document.getElementById('gift-box').textContent.includes(`went to ${to}`), newcomer, { timeout: 90_000 });
      assert.ok(timeRefused > 0, 'the second look at the time failed');
      assert.equal(await page.isDisabled('#claim'), true);
      assert.doesNotMatch(await page.textContent('#claim-how'), /did not go through/);
    } else await status(page, 'open-status', /Claimed!/);
    assert.equal(await balance(newcomer), 300000000n, 'the 3 KOIN arrived; the newcomer paid nothing');
    const gift = await readGift({ provider, contract: G, id: (await findGiftByKey({ provider, contract: G, address: readGiftLink(new URL(free).hash).address })).id });
    assert.equal(gift.manaUsed, true);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('Alice takes back a gift nobody claimed; its link then opens nothing to claim', async () => {
    const { page, problems, context } = await open(`?network=local&contract=${G}`, alice);
    await page.click('#connect');
    await status(page, 'make-status', /Connected/);
    const second = await makeGift(page, '1.5', 'maybe later');
    const gift = await findGiftByKey({ provider, contract: G, address: readGiftLink(new URL(second).hash).address });
    const before = await balance(alice.getAddress());
    await page.click(`#mine [data-take-back="${gift.id}"]`);
    await status(page, 'mine-status', new RegExp(`Gift ${gift.id} is back in your wallet`));
    assert.ok(await balance(alice.getAddress()) > before);
    assert.equal((await readGift({ provider, contract: G, id: gift.id })).state, 'returned');
    await page.goto(site + new URL(second).hash);
    await page.waitForFunction(() => /Taken back/.test(document.getElementById('gift-box').textContent));
    assert.equal(await page.isDisabled('#claim'), true);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('a damaged link claims nothing and says why', async () => {
    // "0", "O", "I" and "l" are not base58 letters: a link with a mistyped key
    const { page, problems, context } = await open(`#gift=${G}.0OIl&network=local`, bob);
    await page.waitForFunction(() => /damaged/.test(document.getElementById('gift-box').textContent));
    assert.equal(await page.isDisabled('#claim'), true);
    assert.deepEqual(problems, []);
    await context.close();
  });
}
