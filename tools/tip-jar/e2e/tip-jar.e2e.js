// The tip jar page in a real browser (Chromium). Never touches mainnet: every call the page makes to a node
// is answered by a pretend node (the token report card's test node).
// Not part of "npm test". Run it with:  npm run test:tip-jar  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { makeAnswer } from '../../token-report-card/test/fake-node.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';
import { KOIN, readRequestLink } from '../../pay-links/src/request.js';
import { readJarLink } from '../src/tip.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const READS = ['chain.get_chain_id', 'chain.read_contract', 'account_history.get_account_history'];
const SAM = addressFrom('tip-e2e-sam');
const koin = () => ({ calls: [], tokens: { [KOIN]: { name: 'Koin', symbol: 'KOIN', decimals: 8, supply: 1, history: [] } } });

test('tip jar page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/tip-jar/`;

  async function open(url, state, { goto = true } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const answer = makeAnswer(state);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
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
    if (goto) await page.goto(url);
    return { page, errors, dialogs };
  }

  let snippet;

  await t.test('make a button: one escaped line, a Markdown line, a link and a QR code; nothing signed', async () => {
    const state = koin();
    const { page, errors, dialogs } = await open(base, state);
    await page.fill('#to', SAM);
    await page.fill('#title', 'Coffee <b>& cake</b>');
    await page.fill('#amounts', '2, 5, 20');
    assert.equal(await page.textContent('#look-button'), '🫙 Coffee <b>& cake</b>', 'the button fills in while typing');
    assert.deepEqual(await page.locator('#look-amounts span').allTextContents(), ['2 KOIN', '5 KOIN', '20 KOIN']);
    await page.click('#make-jar');
    await page.waitForSelector('#made:not([hidden])');
    assert.ok(await page.locator('#look').isHidden(), 'the picture leaves when the real button is there');
    snippet = await page.textContent('#made-html');
    assert.doesNotMatch(snippet, /\n|<script/i);
    assert.match(snippet, /^<a href="http:\/\/127\.0\.0\.1:\d+\/tip-jar\/\?to=/);
    assert.match(snippet, />🫙 Coffee &lt;b&gt;&amp; cake&lt;\/b&gt;<\/a>$/);
    assert.match(await page.textContent('#made-md'), /^\[🫙 Coffee b& cake\/b\]\(http:\/\/127\.0\.0\.1:\d+\/tip-jar\/\?/);
    assert.equal(await page.textContent('#made-button'), '🫙 Coffee <b>& cake</b>');
    assert.equal(await page.locator('#made b').count(), 0, 'the title is shown as text');
    const jar = await readJarLink(new URL(await page.textContent('#made-link')).search);
    assert.deepEqual(jar.amounts, ['2', '5', '20']);
    assert.notEqual(await page.getAttribute('#qr-download', 'href'), '#', 'the QR code can be saved');
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('too many decimal places or a bad amount get a plain message', async () => {
    const { page } = await open(base, koin());
    await page.fill('#to', SAM);
    await page.fill('#amounts', '1, 0.000000001');
    await page.click('#make-jar');
    await page.waitForSelector('#make-status.bad');
    assert.match(await page.textContent('#make-status'), /decimal places/);
    await page.close();
  });

  await t.test('the pasted button on another site opens the jar; a tip opens its own Pay me link', async () => {
    const state = koin();
    const { page, errors, dialogs } = await open(null, state, { goto: false });
    // A blog that pastes the one line: the snippet is a plain link, so nothing of ours runs there.
    await page.goto(`http://127.0.0.1:${port}/assets/style.css`);
    await page.setContent(`<!DOCTYPE html><p>My blog</p>${snippet}`);
    assert.equal(await page.locator('a').count(), 1);
    const href = await page.getAttribute('a', 'href');
    await page.goto(href);
    await page.waitForSelector('#amount-buttons button');
    assert.equal(await page.isVisible('#make'), false);
    assert.doesNotMatch(await page.textContent('#jar-head'), /null/, 'a tip jar must not print the word null under the title');
    assert.deepEqual(await page.locator('#amount-buttons button').allTextContents(), ['2 KOIN', '5 KOIN', '20 KOIN']);
    assert.equal(await page.getAttribute('#amount-buttons button >> nth=1', 'aria-pressed'), 'true', 'the middle amount is picked first');
    await page.click('#amount-buttons button >> nth=2');
    await Promise.all([page.waitForURL(/\/pay-links\/\?/), page.click('#tip-now')]);
    const req = await readRequestLink(new URL(page.url()).search);
    assert.deepEqual([req.to, req.amount, req.note], [SAM, '20', 'Tip: Coffee <b>& cake</b>']);
    const first = req.id;
    await page.goBack();
    await page.waitForSelector('#amount-buttons button');
    // A typed amount wins; cleared again, the button that is picked is the one that is sent; a press beats what was typed.
    await page.fill('#custom', '1.5');
    assert.equal(await page.textContent('#tip-now'), 'Tip 1.5 KOIN');
    assert.equal(await page.locator('#amount-buttons [aria-pressed="true"]').count(), 0);
    await page.fill('#custom', '');
    assert.equal(await page.textContent('#tip-now'), 'Tip 5 KOIN');
    assert.equal(await page.getAttribute('#amount-buttons button >> nth=1', 'aria-pressed'), 'true');
    await page.fill('#custom', '9');
    await page.click('#amount-buttons button >> nth=0');
    assert.equal(await page.textContent('#tip-now'), 'Tip 2 KOIN');
    assert.equal(await page.inputValue('#custom'), '');
    await page.fill('#custom', '0,5');
    await page.click('#tip-now');
    await page.waitForFunction(() => /Use a dot for decimals/.test(document.querySelector('#tip-status').textContent));
    await page.fill('#custom', '1.5');
    await Promise.all([page.waitForURL(/\/pay-links\/\?/), page.click('#tip-now')]);
    const again = await readRequestLink(new URL(page.url()).search);
    assert.equal(again.amount, '1.5');
    assert.notEqual(again.id, first, 'every tip gets its own request number');
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    assert.deepEqual(dialogs, []);
    assert.deepEqual(errors.filter((e) => !/kondor/i.test(e)), []);
    await page.close();
  });

  await t.test('a damaged jar link says so and offers nothing to tip', async () => {
    const { page } = await open(`${base}?to=${SAM}&to=${SAM}`, koin());
    await page.waitForSelector('#tip-status.bad');
    assert.match(await page.textContent('#tip-status'), /appears twice/);
    assert.equal(await page.isDisabled('#tip-now'), true);
    await page.close();
    // A suggested amount the token can't pay (too many decimal places) is caught when the jar opens.
    const tiny = await open(`${base}?to=${SAM}&amounts=1,0.000000001`, koin());
    await tiny.page.waitForSelector('#tip-status.bad');
    assert.match(await tiny.page.textContent('#tip-status'), /decimal places/);
    assert.equal(await tiny.page.isDisabled('#tip-now'), true);
    await tiny.page.close();
  });
  await t.test('supporters wall: names from the build\'s file, expired ones left out, a link to tip; a missing file says so', async () => {
    const now = Date.now();
    const ANA = addressFrom('wall-ana');
    const BEN = addressFrom('wall-ben');
    const OLD = addressFrom('wall-old');
    const file = { format: 'koinos-tools-supporters/1', jar: '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB', days: 30, updated: now, min: '100000000', complete: true,
      supporters: [
        { address: ANA, name: 'ana', last: now - 86_400_000, until: now + 29 * 86_400_000 },
        { address: BEN, name: null, last: now - 2 * 86_400_000, until: now + 28 * 86_400_000 },
        { address: OLD, name: 'old', last: now - 31 * 86_400_000, until: now - 86_400_000 },
      ] };
    const { page, errors, dialogs } = await open(base, koin(), { goto: false });
    await page.route('**/tip-jar/supporters.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(file) }));
    await page.goto(base);
    await page.waitForFunction(() => /Thank you! 2 supporters/.test(document.querySelector('#wall-status').textContent));
    const names = await page.$$eval('#wall-list strong', (els) => els.map((e) => e.textContent));
    assert.deepEqual(names, ['@ana', `${BEN.slice(0, 6)}…${BEN.slice(-4)}`]);
    assert.equal(await page.getAttribute('#wall-tip', 'href'), '/tip-jar/?to=199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB&title=Support+Koinos+Tools');
    assert.doesNotMatch(await page.textContent('#wall-list'), /KOIN|\d\.\d/, 'no amounts');
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
    const other = await open(base, koin(), { goto: false });
    await other.page.route('**/tip-jar/supporters.json', (route) => route.fulfill({ status: 404, body: 'none' }));
    await other.page.goto(base);
    await other.page.waitForFunction(() => /each site update/.test(document.querySelector('#wall-status').textContent));
    await other.page.close();
  });
});
