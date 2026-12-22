// The My Koinos card page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:koinos-card  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.read_contract'];
const NICKNAMES = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
const MAIN = 1053665215;
const LIST = 1617918091;
const b64 = (bytes) => Buffer.from(bytes).toString('base64url').padEnd(Math.ceil(bytes.length / 3) * 4, '=');
const names = (list) => b64(list.flatMap((n) => [0x0a, n.length, ...Buffer.from(n)]));
// The Nicknames contract: @sam belongs to ME.
const nicknames = (owned) => ({ 'chain.read_contract': (p) => {
  if (p.contract_id !== NICKNAMES) throw new Error('unknown contract');
  return { result: p.entry_point === MAIN ? names(owned.slice(0, 1)) : p.entry_point === LIST ? names(owned) : '' };
} });

test('koinos-card page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/koinos-card/`;

  await t.test('make a card: the link, a QR code, and the card it opens', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: nicknames(['sam']) });
    await page.goto(base);
    assert.equal(await page.textContent('#look .sample-tag'), 'Example card');
    await page.fill('#address', ME.slice(0, -1) + 'J');
    await page.waitForTimeout(200);
    assert.ok(await page.locator('#look-qr').isHidden(), 'no QR code of an address with a typo');
    await page.fill('#address', ME);
    await page.waitForSelector('#look-qr:not([hidden])');
    assert.equal(await page.textContent('#look .sample-tag'), 'Your card so far');
    assert.equal(await page.textContent('#look-name'), 'Koinos card', 'the example words leave once the person types');
    await page.fill('#name', "Sam's <b>Bakery</b>");
    assert.equal(await page.textContent('#look-name'), "Sam's <b>Bakery</b>");
    assert.equal(await page.locator('#look b').count(), 0, 'shown as text');
    await page.fill('#name', "Sam's Bakery");
    await page.fill('#bio', 'Fresh bread every Saturday');
    await page.click('#links-box summary');
    await page.locator('.link-input').nth(0).fill('example.com/shop');
    await page.selectOption('#color', 'green');
    await page.click('#make-card');
    await page.waitForSelector('#made:not([hidden])');
    const link = await page.textContent('#made-link');
    assert.ok(link.startsWith(base), link);
    assert.match(await page.getAttribute('#made-qr-download', 'href'), /^data:image\/png;base64,/);
    // A bad link is refused in plain words.
    await page.locator('.link-input').nth(1).fill('javascript:alert(1)');
    await page.click('#make-card');
    await page.waitForFunction(() => /https/.test(document.querySelector('#make-status').textContent));
    assert.ok(await page.locator('#made').isHidden());

    await page.goto(link);
    await page.waitForFunction(() => /checked on the chain/.test(document.querySelector('#card-check').textContent));
    assert.equal(await page.textContent('#card-name'), "Sam's Bakery");
    assert.equal(await page.textContent('#card-nick'), '@sam');
    assert.match(await page.getAttribute('#card', 'class'), /kcard-green/);
    assert.equal(await page.getAttribute('#card-links a', 'href'), 'https://example.com/shop');
    assert.equal(await page.getAttribute('#card-links a', 'rel'), 'noopener noreferrer nofollow');
    assert.ok(await page.locator('#make').isHidden());
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a faked @name in the link is never shown; HTML in the link stays text; Pay me opens a Pay me link', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: nicknames([]) });
    await page.goto(`${base}?address=${ME}&name=${encodeURIComponent('<img src=x>@koinos')}&nick=koinos`);
    await page.waitForFunction(() => /no @name yet/.test(document.querySelector('#card-check').textContent));
    assert.equal(await page.textContent('#card-nick'), '');
    assert.equal(await page.textContent('#card-name'), '<img src=x>@koinos');
    assert.equal(await page.locator('#card img').count(), 0);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);

    await page.fill('#pay-amount', 'lots');
    await page.click('#pay');
    await page.waitForFunction(() => /amount as a number/.test(document.querySelector('#pay-status').textContent));
    await page.fill('#pay-amount', '5');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#pay')]);
    const u = new URL(popup.url());
    assert.equal(u.pathname, '/pay-links/');
    assert.equal(u.searchParams.get('to'), ME);
    assert.equal(u.searchParams.get('amount'), '5');
    assert.match(u.searchParams.get('id'), /^[1-9A-HJ-NP-Za-km-z]{12}$/);
    assert.equal(u.searchParams.get('network'), null, 'mainnet needs no word in the link');
    await popup.close();
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a damaged card link: a plain line, and the make form', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?address=${ME.slice(0, -1)}J`);
    await page.waitForFunction(() => /does not work: .*typo/.test(document.querySelector('#make-status').textContent));
    assert.ok(await page.locator('#view').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(`${base}?address=${ME}`);
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#card-check').textContent));
    assert.match(await page.textContent('#card-address'), /19GY jDBV/);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

});
