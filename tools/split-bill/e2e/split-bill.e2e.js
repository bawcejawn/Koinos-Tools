// The split the bill page in a real browser (Chromium). Never touches mainnet: every call the page makes
// to a node is answered by a pretend node (the token report card's test node, with a payee history).
// Not part of "npm test". Run it with:  npm run test:split-bill  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { makeAnswer } from '../../token-report-card/test/fake-node.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';
import { payEntry } from '../../pay-links/test/helpers.js';
import { KOIN, memoFor, readRequestLink } from '../../pay-links/src/request.js';
import { readBillLink } from '../src/split.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const READS = ['chain.get_chain_id', 'chain.read_contract', 'account_history.get_account_history'];
const JO = addressFrom('split-e2e-jo');
const SAM = addressFrom('split-e2e-sam');
const LEE = addressFrom('split-e2e-lee');
const E8 = 100000000n;

const koinOnly = (history = []) => ({
  calls: [],
  tokens: {
    [KOIN]: { name: 'Koin', symbol: 'KOIN', decimals: 8, supply: 1, history: [] },
    [JO]: { name: 'x', symbol: 'x', decimals: 0, supply: 0, history }, // only its history is read
  },
});

test('split the bill page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/split-bill/`;

  async function open(url, state) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const answer = makeAnswer(state);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    await page.route('https://api.koinos.io/**', async (route) => {
      const call = JSON.parse(route.request().postData());
      let body;
      try {
        body = { jsonrpc: '2.0', id: call.id, result: await answer(call.method, call.params) };
      } catch (e) {
        body = { jsonrpc: '2.0', id: call.id, error: { message: e.message } };
      }
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    });
    await page.goto(url);
    return { page, errors, dialogs };
  }

  let billUrl;

  await t.test('split a bill: shares add up, one link, nothing signed', async () => {
    const state = koinOnly();
    const { page, errors, dialogs } = await open(base, state);
    await page.click('#koin-bill > summary');
    await page.fill('#to', JO);
    await page.fill('#total', '100');
    await page.fill('#note', 'Pizza <b>Friday</b>');
    await page.fill('#people', 'Sam\nLee\nAna: 30');
    await page.click('#split');
    await page.waitForSelector('#made:not([hidden])');
    assert.match(await page.textContent('#made-title'), /^100 KOIN split 3 ways, paid back to 1/);
    assert.deepEqual(await page.locator('#made-shares li').allTextContents(), ['Sam: 35 KOIN', 'Lee: 35 KOIN', 'Ana: 30 KOIN']);
    billUrl = await page.textContent('#made-link');
    assert.ok(billUrl.startsWith(base), 'the link points at this page');
    const bill = await readBillLink(new URL(billUrl).search);
    assert.equal(bill.to, JO);
    assert.equal(bill.note, 'Pizza <b>Friday</b>');
    assert.equal(await page.locator('#made b').count(), 0, 'the note is shown as text');
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('plain calculator: any money, a tip, no wallet and no node; one button fills the KOIN bill', async () => {
    const state = koinOnly();
    const { page, errors, dialogs } = await open(base, state);
    await page.waitForLoadState('networkidle');
    const before = state.calls.length;
    await page.fill('#calc-total', '100');
    await page.fill('#calc-tip', '15');
    await page.fill('#calc-people', '3');
    assert.deepEqual(await page.locator('#look-shares li span').allTextContents(), ['38.34', '38.33', '38.33'], 'each share shows while typing');
    await page.click('#calc-go');
    await page.waitForSelector('#calc-result:not([hidden])');
    assert.deepEqual(await page.locator('#calc-shares li').allTextContents(), ['Person 1 pays 38.34', 'Person 2 pays 38.33', 'Person 3 pays 38.33']);
    assert.match(await page.textContent('#calc-sum'), /Bill 100\.00 \+ tip 15\.00 = 115\.00/);
    await page.fill('#calc-people', 'Sam\n<b>Lee</b>');
    await page.waitForFunction(() => document.querySelectorAll('#calc-shares li').length === 2);
    assert.equal(await page.locator('#calc-shares b').count(), 0, 'names are shown as text');
    await page.fill('#calc-tip', '200');
    await page.waitForFunction(() => /Tip: a number from 0 to 100/.test(document.querySelector('#calc-status').textContent));
    assert.ok(await page.locator('#calc-result').isHidden());
    await page.fill('#calc-tip', '10');
    await page.fill('#calc-people', 'Sam\nLee');
    await page.waitForSelector('#calc-result:not([hidden])');
    assert.equal(state.calls.length, before, 'the calculator reads nothing from a node');
    // Dollars are changed at the price the people agree on, while no pool gives a sure one; never copied one for one.
    assert.ok(await page.isVisible('#calc-price'));
    assert.match(await page.textContent('#calc-price-why'), /can't be turned back into USDT or USDC.*paused since December 12/);
    await page.click('#calc-koin');
    await page.waitForSelector('#calc-koin-status.bad');
    assert.match(await page.textContent('#calc-koin-status'), /Type the dollars for 1 KOIN as a number above zero/);
    assert.equal(await page.inputValue('#total'), '', 'nothing is filled in without a price');
    await page.fill('#calc-price', '0.01546');
    await page.click('#calc-koin');
    await page.waitForSelector('#calc-koin-status.ok');
    const koin = Number(await page.inputValue('#total'));
    assert.ok(koin > 7000 && koin < 7250, `110 dollars is about 7,115 KOIN, got ${koin}`);
    assert.match(await page.textContent('#koin-note'), /^\$110\.00 is about [\d.]+ KOIN at \$0\.01546 per KOIN, the price you typed/);
    assert.equal(await page.textContent('#calc-price-ways'), 'So $1 is about 64.68 KOIN.');
    await page.fill('#calc-price', '0.02');
    assert.ok(await page.isHidden('#koin-note'));
    assert.match(await page.textContent('#calc-koin-status'), /are from before: press the button again/, 'a new price never sits beside old amounts unsaid');
    await page.click('#calc-koin');
    await page.waitForFunction(() => document.querySelector('#total').value === '5500.00');
    await page.fill('#total', '7000');
    assert.ok(await page.isHidden('#koin-note'), 'the price line goes when the amounts are changed by hand');
    assert.equal(state.calls.length, before, 'no price is read from a node');
    await page.selectOption('#calc-money', 'koin');
    assert.ok(await page.isHidden('#calc-price'), 'KOIN already needs no price');
    await page.click('#calc-koin');
    await page.waitForFunction(() => document.querySelector('#total').value === '110.00');
    assert.equal(await page.inputValue('#people'), 'Sam: 55.00\nLee: 55.00');
    await page.fill('#to', JO);
    await page.click('#split');
    await page.waitForSelector('#made:not([hidden])');
    assert.deepEqual(await page.locator('#made-shares li').allTextContents(), ['Sam: 55 KOIN', 'Lee: 55 KOIN']);
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('mistakes get a plain message', async () => {
    const { page } = await open(base, koinOnly());
    await page.click('#koin-bill > summary');
    await page.fill('#to', JO);
    await page.fill('#total', '10');
    await page.fill('#people', 'Sam: 20\nLee');
    await page.click('#split');
    await page.waitForSelector('#make-status.bad');
    assert.match(await page.textContent('#make-status'), /more than the total/);
    await page.fill('#people', 'Sam\nsam');
    await page.click('#split');
    await page.waitForFunction(() => /twice/.test(document.querySelector('#make-status').textContent));
    await page.close();
  });

  await t.test('opening the bill shows who has paid; Pay my share opens the right Pay me link', async () => {
    const bill = await readBillLink(new URL(billUrl).search);
    const [sam, lee, ana] = bill.shares;
    const state = koinOnly([
      await payEntry(1, { from: SAM, to: JO, value: 35n * E8, memo: memoFor(sam.id) }),
      await payEntry(2, { from: LEE, to: JO, value: 5n * E8, memo: memoFor(lee.id) }),
      await payEntry(3, { from: LEE, to: JO, value: 30n * E8, memo: memoFor(ana.id), reverted: true }),
    ]);
    const { page, errors, dialogs } = await open(billUrl, state);
    await page.waitForFunction(() => /of 3 paid/.test(document.querySelector('#bill-status').textContent));
    assert.equal(await page.isVisible('#make'), false);
    assert.match(await page.textContent('#bill-head'), /100 KOIN split 3 ways/);
    assert.doesNotMatch(await page.textContent('#bill-head'), /null/, 'a bill with no note must not print the word null');
    assert.match(await page.textContent('#bill-status'), /^1 of 3 paid \(40 of 100 KOIN\)\.$/);
    assert.equal(await page.getAttribute('#bill-progress', 'value'), '40');
    const rows = await page.locator('#shares li').allTextContents();
    assert.match(rows[0], /Sam.*35 KOIN.*✅ Paid/);
    assert.match(rows[1], /Lee.*35 KOIN.*Part paid \(5\)/);
    assert.match(rows[2], /Ana.*30 KOIN.*Not paid yet/);
    assert.equal(await page.locator('#shares li').nth(0).locator('a').count(), 0, 'no button for a paid share');
    const href = await page.locator('#shares li').nth(2).locator('a').getAttribute('href');
    assert.ok(href.startsWith(`http://127.0.0.1:${port}/pay-links/?`));
    const req = await readRequestLink(new URL(href).search);
    assert.deepEqual([req.to, req.amount, req.id, req.note], [JO, '30', ana.id, "Pizza <b>Friday</b>: Ana's share"]);
    // Upgrade pass: a reminder to copy, with what is left and the share's own link.
    const nudge = await page.locator('#shares li').nth(1).locator('button[data-copy-text]').getAttribute('data-copy-text');
    assert.match(nudge, /^Hi Lee, a friendly reminder for Pizza <b>Friday<\/b>: your share is 30 KOIN\. You can pay it here: http:\/\/127\.0\.0\.1:\d+\/pay-links\/\?/);
    assert.equal(await page.locator('#shares li').nth(0).locator('button[data-copy-text]').count(), 0);
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('everyone paid: a tick for all; a damaged link says so', async () => {
    const bill = await readBillLink(new URL(billUrl).search);
    const history = await Promise.all(bill.shares.map((s, i) => payEntry(i + 1, { from: SAM, to: JO, value: (i === 2 ? 30n : 35n) * E8, memo: memoFor(s.id) })));
    let { page } = await open(billUrl, koinOnly(history));
    await page.waitForSelector('#bill-status.ok');
    assert.match(await page.textContent('#bill-status'), /Everyone has paid: 3 of 3/);
    assert.equal(await page.locator('#shares a').count(), 0);
    await page.close();
    const damaged = new URL(billUrl);
    damaged.searchParams.append('s', `Bo~1~${bill.shares[0].id}`);
    ({ page } = await open(damaged.href, koinOnly()));
    await page.waitForSelector('#bill-status.bad');
    assert.match(await page.textContent('#bill-status'), /same request number.*Ask for a new link/);
    await page.close();
  });

  await t.test('on the test chain, links keep ?network=local', async () => {
    const local = new URL(billUrl);
    local.search = `?network=local&${local.search.slice(1)}`;
    const { page } = await open(local.href, koinOnly());
    await page.waitForSelector('#bill-status.bad'); // no local node here: the read fails plainly
    assert.equal(await page.inputValue('#network'), 'local');
    assert.equal(await page.isVisible('#network'), true, 'the test chain choice is never hidden');
    await page.close();
  });
});
