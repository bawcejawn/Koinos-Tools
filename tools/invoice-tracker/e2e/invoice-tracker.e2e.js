// The Invoice tracker page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:invoice-tracker  (needs Playwright's Chromium).
// History answers use the real account history layout (Pay me links test helpers).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { memoFor, readRequestLink } from '../../pay-links/src/request.js';
import { payEntry } from '../../pay-links/test/helpers.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = addressFrom('invoice-e2e-me');
const CLIENT = addressFrom('invoice-e2e-client');
const E8 = 100000000n;

function historyAnswer(entries) {
  return (params) => {
    const list = [...(params.address === ME ? entries : [])].sort((a, b) => Number(b.seq_num) - Number(a.seq_num));
    const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    return { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
  };
}

async function fillInvoice(page, { billTo, lines, payTo, payAmount, due }) {
  await page.fill('#bill-to', billTo);
  if (due) await page.fill('#due', due);
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await page.click('#add-line');
    const row = page.locator('#lines tr').nth(i);
    await row.locator('input').nth(0).fill(lines[i][0]);
    await row.locator('input').nth(1).fill(lines[i][1]);
    await row.locator('input').nth(2).fill(lines[i][2]);
  }
  if (payTo) {
    await page.click('#koin-box summary');
    await page.fill('#pay-to', payTo);
    await page.fill('#pay-amount', payAmount);
  }
}

test('invoice-tracker page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const base = `${site}/invoice-tracker/`;

  await t.test('make, print view, mark paid by hand, kept after a reload, no node read', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    assert.match(await page.inputValue('#number'), /^\d{4}-001$/);
    await fillInvoice(page, { billTo: 'Sam\'s Bakery <b>', lines: [['Logo', '1', '250'], ['Flyers', '2.5', '40.10']] });
    assert.equal(await page.textContent('#total'), '350.25 USD');
    await page.click('#save');
    await page.waitForSelector('#paper-box:not([hidden])');
    const paper = await page.textContent('#paper');
    assert.match(paper, /Sam's Bakery <b>/, 'shown as text');
    assert.match(paper, /Total 350\.25 USD/);
    assert.equal(await page.locator('#paper b').count(), 0);
    assert.ok(await page.locator('#copy-link').isHidden());
    assert.match(await page.getAttribute('#copy-text', 'data-copy-text'), /Flyers: 2\.5 x 40\.10 = 100\.25 USD/);
    assert.match(await page.inputValue('#number'), /^\d{4}-002$/, 'next number ready');
    await page.click('#list button:has-text("Mark paid")');
    await page.waitForFunction(() => /Paid/.test(document.querySelector('#list').textContent));
    await page.reload();
    await page.waitForSelector('#list-table:not([hidden])');
    assert.match(await page.textContent('#list'), /Sam's Bakery[\s\S]*350\.25 USD[\s\S]*Paid/);
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    await page.click('#list button:has-text("Open")');
    await page.click('#print');
    assert.equal(await page.evaluate(() => window.printed), true);
    assert.equal(await page.evaluate(() => document.querySelector('#paper').classList.contains('printing')), true);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('a KOIN invoice: Pay me link, part paid then paid from the chain, history reads only', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const history = [];
    const node = await pretendNode(page, { site, answers: { 'account_history.get_account_history': historyAnswer(history) } });
    await page.goto(base);
    await fillInvoice(page, { billTo: 'Lee', lines: [['Lessons', '4', '25']], payTo: ME, payAmount: '100' });
    await page.click('#save');
    await page.waitForSelector('#copy-link:not([hidden])');
    const link = await page.getAttribute('#copy-link', 'data-copy-text');
    assert.ok(link.startsWith(`${site}/pay-links/?`), link);
    const req = await readRequestLink(new URL(link).search);
    assert.equal(req.to, ME);
    assert.equal(req.amount, '100');
    history.push(await payEntry(1, { from: CLIENT, to: ME, value: 40n * E8, memo: memoFor(req.id) }));
    await page.click('#check');
    await page.waitForFunction(() => /No new payments/.test(document.querySelector('#list-status').textContent));
    assert.match(await page.textContent('#list'), /Part paid[\s\S]*40\.00 of 100 KOIN/);
    history.push(await payEntry(2, { from: CLIENT, to: ME, value: 60n * E8, memo: memoFor(req.id) }));
    await page.click('#check');
    await page.waitForFunction(() => /1 invoice\(s\) are now paid/.test(document.querySelector('#list-status').textContent));
    assert.match(await page.textContent('#list'), /Paid/);
    assert.match(await page.textContent('#paper'), /Paid/);
    for (const c of node.calls) assert.equal(c.method, 'account_history.get_account_history');
    assert.deepEqual(seen.errors, []);
    await context.close();
  });

  await t.test('mistakes in plain words; a saved file opens on another device; delete asks twice', async () => {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.click('#save');
    await page.waitForFunction(() => /Say who the invoice is for/.test(document.querySelector('#status').textContent));
    await fillInvoice(page, { billTo: 'Ana', lines: [['Cake', '1', '1,000']] });
    await page.click('#save');
    await page.waitForFunction(() => /leave out commas/.test(document.querySelector('#status').textContent));
    await page.locator('#lines tr input').nth(2).fill('80');
    await page.click('#save');
    await page.waitForSelector('#list-table:not([hidden])');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-file')]);
    const file = await download.path();
    const other = await (await browser.newContext()).newPage();
    await pretendNode(other, { site, answers: {} });
    await other.goto(base);
    await other.setInputFiles('#open-file', file);
    await other.waitForFunction(() => /Added 1 invoice/.test(document.querySelector('#list-status').textContent));
    assert.match(await other.textContent('#list'), /Ana[\s\S]*80\.00 USD/);
    // Upgrade pass: a file dropped on the list box goes in as if picked (shared drop-files.js).
    const listText = await (await import('node:fs/promises')).readFile(file, 'utf8');
    const third = await (await browser.newContext()).newPage();
    await pretendNode(third, { site, answers: {} });
    await third.goto(base);
    await third.waitForSelector('.drop-zone');
    await third.evaluate((text) => {
      const zone = document.getElementById('open-file').closest('.drop-zone');
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'list.json', { type: 'application/json' }));
      zone.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
      zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, listText);
    await third.waitForFunction(() => /Added 1 invoice/.test(document.querySelector('#list-status').textContent));
    assert.equal(await third.evaluate(() => document.querySelector('.drop-over')), null);
    await other.setInputFiles('#open-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
    await other.waitForFunction(() => /not an invoice list/.test(document.querySelector('#list-status').textContent));
    // Upgrades: what is still to come in, a reminder to copy, and Copy as new.
    assert.match(await page.textContent('#summary'), /Still to come in: 80\.00 USD\./);
    assert.match(await page.getAttribute('#list button:has-text("Copy reminder")', 'data-copy-text'), /^Hi Ana,\n\nA friendly reminder about invoice \S+ for 80\.00 USD\./);
    await page.click('#list button:has-text("Copy as new")');
    assert.equal(await page.inputValue('#bill-to'), 'Ana');
    assert.equal(await page.locator('#lines tr input').nth(0).inputValue(), 'Cake');
    assert.match(await page.textContent('#status'), /Copied from/);
    await page.click('#list button:has-text("Delete")');
    assert.equal(await page.locator('#list tr').count(), 1, 'first press only asks');
    await page.click('#list button:has-text("Sure? Delete")');
    await page.waitForSelector('#list-table[hidden]', { state: 'attached' });
    await context.close();
  });
});
