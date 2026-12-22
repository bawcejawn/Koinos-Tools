// The Pay me links page in a real browser (Chromium), against the local chain of pay-links.e2e.js.
// The page's "Local test chain" node (127.0.0.1:8280) is answered by the test chain; Kondor is a stand-in
// that signs with the payer's test key (memory only). Nothing reaches the internet.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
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

  async function open(query, signer) {
    const context = await browser.newContext();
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
