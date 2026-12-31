// The Official links page in a real browser (Chromium). The page reads only its own links.json: every other
// request is refused, so a pasted link is never opened and no node is touched.
// Not part of "npm test". Run it with:  npm run test:official-links  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('official-links page', { timeout: 3 * 60_000 }, async (t) => {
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
  const base = `${site}/official-links/`;

  await t.test('the examples: real, fake and a real start that goes elsewhere; nothing outside the site is read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(site)) outside.push(r.url()); });
    await page.goto(base);
    await page.waitForSelector('.project-card');
    await page.click('[data-demo="https://afewpools.com"]');
    assert.match(await page.textContent('#verdict'), /Real site[\s\S]*A Few Pools' real site/);
    await page.click('[data-demo="https://k0indx.com/airdrop"]');
    assert.match(await page.textContent('#verdict'), /Fake[\s\S]*NOT KoinDX[\s\S]*real sites: koindx\.com/);
    await page.click('[data-demo="https://koinos.io.claim-now.xyz"]');
    assert.match(await page.textContent('#verdict'), /really claim-now\.xyz/);
    await page.click('[data-demo^="URGENT"]');
    assert.match(await page.textContent('#verdict'), /This looks like a scam/);
    assert.equal(await page.isVisible('.sample'), false, 'the example leaves once there is an answer');
    assert.deepEqual(node.calls, []);
    assert.deepEqual(outside, []);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('a whole message: scam signs, its links checked, shown as text, nothing opened', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(site)) outside.push(r.url()); });
    page.on('popup', () => outside.push('a new window'));
    await page.goto(base);
    await page.waitForSelector('.project-card');
    await page.fill('#link', 'URGENT <b>support team</b> here: claim your airdrop at https://k0indx.com/airdrop and type your seed phrase.');
    await page.click('#check');
    await page.waitForSelector('#verdict:not([hidden])');
    const text = await page.textContent('#verdict');
    assert.match(text, /This looks like a scam/);
    assert.match(text, /Asks for your seed phrase, key or password/);
    assert.match(text, /Rushes you/);
    assert.match(text, /k0indx\.com\/airdrop[\s\S]*NOT KoinDX/);
    assert.equal(await page.locator('#verdict b').count(), 0, 'the message is shown as text');
    await page.fill('#link', 'See you at 7 for pizza');
    await page.click('#check');
    await page.waitForFunction(() => /No common scam signs found/.test(document.querySelector('#verdict').textContent));
    await page.fill('#link', '');
    await page.click('#check');
    await page.waitForFunction(() => /Paste a link or a message first/.test(document.querySelector('#status').textContent));
    assert.deepEqual(node.calls, []);
    assert.deepEqual(outside, []);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('project cards: A Few Pools first among apps, a filter, links open in a new tab, contracts link to the safety check', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site });
    await page.goto(base);
    await page.waitForSelector('.project-card');
    const names = await page.locator('.project-card h3').allTextContents();
    assert.deepEqual(names.slice(0, 3), ['Koinos', 'Kondor wallet', 'A Few Pools']);
    for (const a of await page.locator('.project-card .project-sites a').all()) {
      assert.equal(await a.getAttribute('target'), '_blank');
      assert.equal(await a.getAttribute('rel'), 'noopener noreferrer');
    }
    await page.fill('#filter', 'vUSDC');
    assert.deepEqual(await page.locator('.project-card h3').allTextContents(), ['Vortex bridge']);
    assert.match(await page.getAttribute('.project-card details a', 'href'), /^\.\.\/contract-safety\/\?address=1/);
    assert.match(await page.textContent('.project-card .project-warning'), /hacked on December 10, 2026/);
    assert.equal(await page.locator('.project-card .project-sites a').count(), 0, 'a hacked site is not one press away');
    await page.fill('#link', 'https://vortexbridge.io');
    await page.click('#check');
    assert.match(await page.textContent('#verdict'), /Be careful.*real site, but do not use it for now/s);
    await page.fill('#filter', 'zzzz-nothing');
    assert.match(await page.textContent('#projects'), /No project matches/);
    await page.close();
  });

  await t.test('a contract address, an empty box, a ?link= and a list that did not load', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(`${base}?link=${encodeURIComponent('https://afewpool.com')}`);
    await page.waitForSelector('#verdict:not([hidden])');
    assert.match(await page.textContent('#verdict'), /NOT A Few Pools/);
    await page.fill('#link', '17JXKTCKbhAemkUnU7414frEXBj2X6DebR');
    await page.click('#check');
    assert.match(await page.textContent('#verdict'), /A Few Pools pool contract, a contract of A Few Pools/);
    await page.fill('#link', '');
    await page.click('#check');
    assert.match(await page.textContent('#status'), /Paste a link or a message first/);
    await page.route('**/official-links/links.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"standard":"nope"}' }));
    await page.reload();
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
