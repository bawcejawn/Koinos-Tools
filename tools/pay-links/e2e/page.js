// The Pay me links page in a real browser (Chromium), against the local chain of pay-links.e2e.js.
// The page's "Local test chain" node (127.0.0.1:8280) is answered by the test chain; Kondor is a stand-in
// that signs with the payer's test key (memory only). Nothing reaches the internet.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { sentKey } from '../src/pay.js';
import { findPayment, newRequestId, readRequestLink } from '../src/request.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PAGE_NODE = 'http://127.0.0.1:8280';

export async function pageTests(t, { url, KOIN, sam, jo }) {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}/pay-links/`;

  async function open(query, signer, context = null, before = async () => {}) { // a context given: another tab of the same browser
    context ??= await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const problems = [];
    const signed = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); d.dismiss(); });
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1'].includes(u.hostname) && u.protocol !== 'data:') problems.push(`left this computer: ${r.url()}`);
    });
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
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
    await before(page);
    await page.goto(site + query);
    return { page, problems, signed, context };
  }

  let link;
  await t.test('Sam makes a link: Connect fills the address, the link and QR code appear', async () => {
    const { page, problems, context } = await open('?network=local', sam);
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    assert.equal(await page.isHidden('#pay'), true);
    await page.click('#connect'); // the same button the header's Connect wallet presses
    await page.waitForFunction(() => /Connected/.test(document.getElementById('make-status').textContent), null, { timeout: 10_000 })
      .catch(async (e) => { throw new Error(`${e.message}; status: ${await page.textContent('#make-status')}; ${problems.join(' | ')}`); });
    assert.equal(await page.inputValue('#to'), sam.getAddress());
    await page.fill('#amount', '1');
    await page.click('#make-link'); // the kit has no name service: the page asks for the test KOIN address
    await page.waitForFunction(() => /paste the test KOIN address/.test(document.getElementById('make-status').textContent));
    await page.selectOption('#token-pick', 'other');
    await page.fill('#token', KOIN);
    await page.fill('#amount', '0.0000000001');
    await page.click('#make-link');
    await page.waitForFunction(() => /8 decimal places/.test(document.getElementById('make-status').textContent), null, { timeout: 10_000 })
      .catch(async (e) => { throw new Error(`${e.message}; status: ${await page.textContent('#make-status')}; ${problems.join(' | ')}`); });
    await page.fill('#amount', '2.50');
    await page.fill('#note', 'Two loaves <b>fresh</b>');
    assert.equal(await page.textContent('#look-big'), 'Pay 2.50 your token', 'what they will see fills in while typing');
    assert.equal(await page.textContent('#look-note'), '“Two loaves <b>fresh</b>”');
    await page.click('#make-link');
    await page.waitForSelector('#made:not([hidden])');
    link = await page.textContent('#made-link');
    assert.match(await page.textContent('#made-title'), /^Pay 2\.5 \S+ to 1\S+…: Two loaves <b>fresh<\/b>$/);
    assert.equal(await page.locator('#made b').count(), 0, 'the note is text');
    const req = await readRequestLink(new URL(link).searchParams);
    assert.deepEqual([req.to, req.token, req.amount, req.note], [sam.getAddress(), KOIN, '2.5', 'Two loaves <b>fresh</b>']);
    assert.match(link, /\?network=local&to=/);
    assert.match(await page.getAttribute('#qr-download', 'href'), /^data:image\/png;base64,/);
    await page.click('#made button.copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('Jo opens the link, checks the preview, pays in Kondor, and sees Paid', async () => {
    const { page, problems, signed, context } = await open(new URL(link).search, jo);
    await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
    assert.match(await page.textContent('#request'), /^Pay 2\.5 \S+ to this address“Two loaves <b>fresh<\/b>”Address: 1/);
    assert.equal(await page.isDisabled('#pay-now'), true, 'connect first');
    await page.click('#connect');
    await page.waitForFunction(() => !document.getElementById('pay-now').disabled);
    const preview = await page.textContent('#preview');
    assert.match(preview, new RegExp(`You send 2\\.5 \\S+ from ${jo.getAddress()}`));
    assert.match(preview, new RegExp(`To ${sam.getAddress()}`));
    assert.match(preview, /public memo "pay:[1-9A-HJ-NP-Za-km-z]{12}"\. The note is not sent/);
    await page.click('#pay-now');
    await page.waitForFunction(() => /Paid:/.test(document.getElementById('paid-status').textContent), null, { timeout: 120_000 });
    assert.match(await page.textContent('#pay-status'), /^Paid 2\.5 \S+ \(block \d+\)\. Transaction 0x/);
    assert.equal(signed.length, 2, 'the free test run, then the real one');
    assert.ok(signed[1][KOIN]?.methods?.transfer, 'Kondor was given the built-in token ABI');
    assert.equal(await page.isDisabled('#pay-now'), true, 'a paid link cannot be paid again');
    // The receipt (item 78): who paid, how much, the transaction, and the link to check it again.
    await page.waitForSelector('#receipt-box:not([hidden])');
    const receipt = await page.textContent('#receipt');
    assert.match(receipt, /Receipt[\s\S]*Paid/);
    assert.match(receipt, new RegExp(`Paid to: ${sam.getAddress()}`));
    assert.match(receipt, new RegExp(`${jo.getAddress()}2\\.5 \\S+`));
    assert.match(receipt, /Total paid 2\.5 /);
    assert.match(await page.getAttribute('#receipt a[href^="../tx-explainer/"]', 'href'), /^\.\.\/tx-explainer\/\?id=0x1220/);
    const check = await page.getAttribute('#receipt .paper-check a', 'href');
    assert.equal((await readRequestLink(new URL(check).searchParams)).id, (await readRequestLink(new URL(link).searchParams)).id);
    assert.match(await page.getAttribute('#copy-receipt', 'data-copy-text'), /^Receipt [1-9A-HJ-NP-Za-km-z]{12}\nPaid: 2\.5 /);
    await page.evaluate(() => { window.print = () => { window.printedReceipt = document.getElementById('receipt').classList.contains('printing'); }; });
    await page.click('#print-receipt');
    assert.equal(await page.evaluate(() => window.printedReceipt), true);
    const req = await readRequestLink(new URL(link).searchParams);
    assert.equal((await findPayment(url, req, 250_000_000n)).status, 'paid');
    // Save the payee: the address book of this browser.
    await page.click('#save-payee');
    await page.waitForFunction(() => /Saved as "Paid via link/.test(document.getElementById('pay-status').textContent));
    await page.click('#save-payee');
    await page.waitForFunction(() => /Already in your address book/.test(document.getElementById('pay-status').textContent));
    // The make view now offers the saved contact.
    await page.goto(`${site}?network=local`);
    await page.waitForSelector('#contacts-row:not([hidden])');
    await page.selectOption('#contacts', sam.getAddress());
    assert.equal(await page.inputValue('#to'), sam.getAddress());
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('the node takes a payment and loses its answer: the page says it was sent, and Pay stays off until Check again', async () => {
    const again = new URL(link);
    again.searchParams.set('id', newRequestId());
    const { page, problems, context } = await open(again.search, jo);
    let sends = 0;
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const sent = JSON.parse(route.request().postData());
      if (sent.method !== 'chain.submit_transaction' || sent.params.broadcast === false) return route.fallback();
      sends += 1;
      await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() }); // the chain has it
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: sent.id, error: { code: -32603, message: 'rpc failed, context deadline exceeded' } }) });
    });
    await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
    await page.click('#connect');
    await page.waitForFunction(() => !document.getElementById('pay-now').disabled);
    await page.click('#pay-now');
    await page.waitForFunction(() => /^It was sent \(transaction 0x1220[0-9a-f]+\), but the result is not confirmed\. Press Check again in a minute/.test(document.getElementById('pay-status').textContent), null, { timeout: 60_000 });
    assert.equal(await page.isDisabled('#pay-now'), true, 'no second payment before looking');
    for (let i = 0; i < 30 && !/✅ Paid/.test(await page.textContent('#paid-status')); i += 1) {
      await new Promise((r) => { setTimeout(r, 1000); });
      await page.click('#check');
      await page.waitForFunction(() => !/Looking/.test(document.getElementById('paid-status').textContent));
    }
    assert.match(await page.textContent('#paid-status'), /✅ Paid: 2\.5 /);
    assert.equal(await page.isDisabled('#pay-now'), true);
    assert.equal(sends, 1);
    assert.deepEqual(problems, []);
    await context.close();
  });

  for (const [blind, lost] of [[false, false], [true, false], [false, true], [false, 'reload']]) await t.test(`${lost === 'reload' ? 'a reload while the payment is on its way' : lost ? 'a payment whose answer got lost' : 'a payment its block kept'}, while the node's history is behind${blind ? ' and its amount cannot be read' : ''}: Pay never comes back for the same money`, async () => {
    const again = new URL(link);
    again.searchParams.set('id', newRequestId());
    const { page, problems, context } = await open(again.search, jo);
    let sends = 0;
    let behind = false;
    const reply = (route, id, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, ...body }) });
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const { id, method, params } = JSON.parse(route.request().postData());
      if (method === 'chain.submit_transaction' && params.broadcast !== false) {
        sends += 1;
        behind = true;
        if (lost) {
          await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() }); // the chain has it
          if (lost === 'reload') return undefined; // no answer at all: the page still says Sending
          return reply(route, id, { error: { code: -32603, message: 'rpc failed, context deadline exceeded' } });
        }
      }
      if (behind && method === 'account_history.get_account_history') return reply(route, id, { result: {} });
      if (behind && blind && method === 'block_store.get_blocks_by_id') return reply(route, id, { error: { code: -32603, message: 'busy' } });
      return route.fallback();
    });
    const paidLine = () => page.textContent('#paid-status');
    const look = async () => {
      await page.click('#check');
      await page.waitForFunction(() => !/Looking/.test(document.getElementById('paid-status').textContent));
    };
    await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
    await page.click('#connect');
    await page.waitForFunction(() => !document.getElementById('pay-now').disabled);
    await page.click('#pay-now');
    if (lost === 'reload') {
      await page.waitForFunction(() => /^Sending/.test(document.getElementById('pay-status').textContent), null, { timeout: 60_000 });
      while (!sends) await new Promise((r) => { setTimeout(r, 50); });
      await page.reload();
    } else if (lost) {
      await page.waitForFunction(() => /^It was sent/.test(document.getElementById('pay-status').textContent), null, { timeout: 60_000 });
      assert.equal(await page.isDisabled('#pay-now'), true);
      await look();
    }
    const expected = lost ? /^Your payment is not listed yet\. It may still arrive, so Pay stays off for 10 minutes/ : blind ? /^Your payment is in block \d+, but the node does not list it yet\. Do not pay again/ : /^✅ Paid: 2\.5 \S+ arrived \(in block \d+; the history list catches up/;
    await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('paid-status').textContent), expected.source, { timeout: 90_000 });
    if (!lost) assert.match(await page.textContent('#pay-status'), /^Paid 2\.5 \S+ \(block \d+\)/);
    assert.equal(await page.isDisabled('#pay-now'), true);
    await look();
    assert.match(await paidLine(), expected, 'the same after Check again');
    assert.equal(await page.isDisabled('#pay-now'), true, 'and Pay is still off');
    await page.reload();
    await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('paid-status').textContent), expected.source, { timeout: 30_000 });
    assert.equal(await page.isDisabled('#pay-now'), true, 'a reload does not forget it');
    behind = false;
    for (let i = 0; i < 30 && !/first from/.test(await paidLine()); i += 1) {
      await look();
      await new Promise((r) => { setTimeout(r, 1000); });
    }
    assert.match(await paidLine(), /✅ Paid: 2\.5 \S+ arrived \(first from /, 'the history caught up');
    assert.equal(await page.isVisible('#receipt-box'), true);
    assert.equal(sends, 1);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('two tabs of one browser: a payment from one stops the other, before and after its wallet opens, also while the node\'s history is behind', async () => {
    const reply = (route, id, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, ...body }) });
    const count = { sends: 0, behind: false };
    const watch = (page) => page.route(`${PAGE_NODE}/**`, async (route) => {
      const { id, method, params } = JSON.parse(route.request().postData());
      if (method === 'chain.submit_transaction' && params.broadcast !== false) Object.assign(count, { sends: count.sends + 1, behind: true });
      if (count.behind && method === 'account_history.get_account_history') return reply(route, id, { result: {} });
      return route.fallback();
    });
    // A wallet that waits at the real signature until it is told to go on.
    let letGo;
    const held = new Promise((r) => { letGo = r; });
    let asked = 0;
    const slow = { getAddress: () => jo.getAddress(), signTransaction: async (tx) => { asked += 1; if (asked === 2) await held; return jo.signTransaction(tx); } };
    const again = new URL(link);
    again.searchParams.set('id', newRequestId());
    const one = await open(again.search, jo);
    const tabs = [one, await open(again.search, slow, one.context), await open(again.search, jo, one.context)];
    for (const { page } of tabs) {
      await watch(page);
      await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
      if (await page.isEnabled('#pay-now')) continue; // connected from memory
      await page.click('#connect');
      await page.waitForFunction(() => !document.getElementById('pay-now').disabled);
    }
    const [first, second, third] = tabs.map((x) => x.page);
    await second.click('#pay-now');
    while (asked < 2) await new Promise((r) => { setTimeout(r, 50); });
    assert.equal(await second.isDisabled('#network'), true, 'the network stays put while a payment is under way');
    assert.equal(await second.isDisabled('#check'), true, 'no new look while a payment is under way: it would count the other tab\'s payment as known');
    await first.click('#pay-now');
    const paid = () => /^✅ Paid: 2\.5 \S+ arrived \(in block \d+/.test(document.getElementById('paid-status').textContent);
    await first.waitForFunction(paid, null, { timeout: 90_000 });
    await third.waitForFunction(paid, null, { timeout: 30_000 }); // by itself
    assert.equal(await third.isDisabled('#pay-now'), true);
    letGo();
    await second.waitForFunction(() => /just sent from another tab, so this one stopped\. Nothing was sent from here/.test(document.getElementById('pay-status').textContent), null, { timeout: 30_000 });
    assert.equal(await second.isDisabled('#pay-now'), true);
    assert.equal(await second.isDisabled('#network'), false);
    await second.click('#check');
    await second.waitForFunction(paid, null, { timeout: 30_000 });
    assert.equal(count.sends, 1);
    // Another network: nothing read or kept for this one is carried over.
    await third.route('https://api.koinos.io/**', (route) => route.abort());
    await third.selectOption('#network', 'mainnet', { force: true });
    await third.waitForFunction(() => document.getElementById('paid-status').classList.contains('bad'), null, { timeout: 60_000 });
    assert.equal(await third.isDisabled('#pay-now'), true);
    assert.equal(await third.isHidden('#receipt-box'), true);
    for (const x of tabs.slice(0, 2)) assert.deepEqual(x.problems, []);
    await one.context.close();
  });

  const freshLink = () => {
    const again = new URL(link);
    again.searchParams.set('id', newRequestId());
    return again;
  };
  const answer = (route, id, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, ...body }) });
  const connected = async (page) => {
    await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
    if (await page.isEnabled('#pay-now')) return;
    await page.click('#connect');
    await page.waitForFunction(() => !document.getElementById('pay-now').disabled);
  };

  await t.test('the node stops answering after a payment, and the browser keeps nothing: Pay stays off, also after another network', async () => {
    const { page, problems, context } = await open(freshLink().search, jo, null, (p) => p.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage is blocked'); } });
    }));
    const count = { sends: 0, down: false, behind: false };
    await page.route(`${PAGE_NODE}/**`, async (route) => {
      const { id, method, params } = JSON.parse(route.request().postData());
      if (method === 'chain.submit_transaction' && params.broadcast !== false) Object.assign(count, { sends: count.sends + 1, down: true, behind: true });
      if (method === 'account_history.get_account_history' && count.down) return answer(route, id, { error: { code: -32603, message: 'busy' } });
      if (method === 'account_history.get_account_history' && count.behind) return answer(route, id, { result: {} });
      return route.fallback();
    });
    await connected(page);
    await page.click('#pay-now');
    await page.waitForFunction(() => /node did not answer the last look/.test(document.getElementById('paid-status').textContent), null, { timeout: 120_000 });
    assert.equal(await page.isDisabled('#pay-now'), true);
    await page.click('#check');
    await page.waitForFunction(() => document.getElementById('paid-status').classList.contains('bad'), null, { timeout: 60_000 });
    assert.equal(await page.isDisabled('#pay-now'), true, 'a look that failed does not bring Pay back');
    count.down = false;
    await page.route('https://api.koinos.io/**', (route) => route.abort());
    await page.selectOption('#network', 'mainnet', { force: true });
    await page.waitForFunction(() => document.getElementById('paid-status').classList.contains('bad'), null, { timeout: 60_000 });
    await page.selectOption('#network', 'local', { force: true });
    await page.waitForFunction(() => /^✅ Paid: 2\.5 \S+ arrived \(in block.*Keep this page open/.test(document.getElementById('paid-status').textContent), null, { timeout: 60_000 });
    assert.equal(await page.isDisabled('#pay-now'), true, 'this tab still knows what it sent');
    assert.equal(count.sends, 1);
    assert.deepEqual(problems.filter((x) => !/ERR_FAILED|api\.koinos\.io/.test(x)), []);
    await context.close();
  });

  await t.test('a payment nobody listed for an hour: Pay comes back only when the person says it never arrived', async () => {
    const again = freshLink();
    const req = await readRequestLink(again.searchParams);
    const old = JSON.stringify([{ txId: `0x1220${'ab'.repeat(32)}`, at: Date.now() - 2 * 3600_000, blockNumber: 5, arrived: null }]);
    const { page, problems, context } = await open(again.search, jo, null, (p) => p.addInitScript(([key, value]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(key, value);
    }, [sentKey('local', req), old]));
    await page.waitForSelector('#never-arrived');
    assert.match(await page.textContent('#paid-status'), /in block 5, but the node does not list it yet.*more than an hour ago/);
    assert.equal(await page.isDisabled('#pay-now'), true);
    // A payment the chain does hold is never dropped, whatever the history says.
    const paidOne = await findPayment(url, await readRequestLink(new URL(link).searchParams), 250_000_000n);
    const real = JSON.stringify([{ txId: paidOne.payments[0].txId, at: Date.now() - 2 * 3600_000, blockNumber: 5, arrived: null }]);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [sentKey('local', req), real]);
    const phantom = page.locator('#never-arrived');
    await page.reload();
    await phantom.click();
    await page.waitForFunction(() => /The chain holds this payment, in block \d+/.test(document.getElementById('pay-status').textContent));
    assert.equal(await page.isDisabled('#pay-now'), true);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [sentKey('local', req), old]);
    await page.reload();
    await phantom.click();
    await connected(page);
    await page.reload();
    await connected(page);
    assert.deepEqual(problems, []);
    await context.close();
  });

  await t.test('Check again pressed while the address is still being checked: the warnings still come, and Pay waits for them', async () => {
    let letGo;
    const held = new Promise((r) => { letGo = r; });
    const { page, context } = await open(freshLink().search, jo, null, (p) => p.route('**/token-list/mainnet.json', async (route) => { await held; return route.abort(); }));
    await page.click('#connect');
    await page.waitForFunction(() => document.getElementById('request').textContent !== '');
    await page.click('#check');
    await page.waitForFunction(() => /Not paid yet/.test(document.getElementById('paid-status').textContent));
    assert.equal(await page.isDisabled('#pay-now'), true, 'the address check is not done');
    letGo();
    await page.waitForFunction(() => !document.getElementById('pay-now').disabled, null, { timeout: 30_000 });
    assert.ok(await page.locator('#payee-checks li').count() > 0, 'the warning is there');
    await context.close();
  });

  await t.test('a damaged link pays nothing and says why', async () => {
    const bad = new URL(link);
    bad.searchParams.set('id', 'x');
    const { page, problems, context } = await open(bad.search, jo);
    await page.waitForFunction(() => /request number in this link is damaged/.test(document.getElementById('paid-status').textContent));
    assert.equal(await page.isDisabled('#connect'), true);
    assert.equal(await page.isDisabled('#pay-now'), true);
    assert.deepEqual(problems, []);
    await context.close();
  });
}
