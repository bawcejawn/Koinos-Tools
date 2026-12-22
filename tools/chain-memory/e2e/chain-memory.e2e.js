// The chain memory page in a real browser (Chromium). The page reads only this site's own files, so every
// request to another host is refused: it never touches a node or mainnet.
// Not part of "npm test". Run it with:  npm run test:chain-memory  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { loadMemory, summarize } from '../src/memory.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const facts = summarize(loadMemory());
const n = (x) => x.toLocaleString('en-US');
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

test('chain memory page', { timeout: 5 * 60_000 }, async (t) => {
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

  async function open(query = '', prepare) {
    const page = await browser.newPage();
    const errors = [];
    const outside = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
      outside.push(url);
      return route.abort('internetdisconnected');
    });
    if (prepare) await prepare(page);
    await page.goto(`http://127.0.0.1:${port}/chain-memory/${query}`);
    await page.waitForSelector('#families li', { state: 'attached' });
    return { page, errors, outside };
  }

  await t.test('shows the whole chain at a glance from the open files, reading nothing outside the site', async () => {
    const { page, errors, outside } = await open();
    const overview = await page.textContent('#overview');
    for (const value of [facts.contracts, facts.upgraded, facts.codeFamilies, facts.otherTokens, facts.koindxPairs, facts.scannedTo]) {
      assert.ok(overview.includes(n(value)), `overview shows ${n(value)}`);
    }
    assert.equal(await page.locator('#families li').count(), 10);
    assert.match(await page.textContent('#families li:first-child'), /^653 contracts · likely KoinDX pool share \(LP\) token e\.g\./);
    assert.match(await page.textContent('#upgraded li:first-child'), /135 uploads/);
    assert.equal(await page.locator('#latest li').count(), 10);
    for (const file of ['contract-index.json', 'uploads.jsonl', 'scan-progress.json']) {
      const res = await page.request.get(`http://127.0.0.1:${port}/lib/chain-memory/mainnet/${file}`);
      assert.equal(res.status(), 200, file);
    }
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('Try KOIN fills the box; an empty look-up says what to do; the update time is shown', async () => {
    const { page, errors } = await open();
    assert.match(await page.textContent('#updated'), /Data last updated .+ UTC/);
    await page.getByRole('button', { name: 'Try KOIN' }).click();
    await page.waitForSelector('#result .card');
    assert.equal(await page.inputValue('#address'), LIVE_KOIN);
    assert.match(await page.textContent('#result'), /Koin \(KOIN\), verified token/);
    await page.fill('#address', '   ');
    await page.click('#lookup');
    assert.match(await page.textContent('#result'), /Type a contract address/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a blank code fingerprint does not wipe the lists, and a shared link still fills the box', async () => {
    const { page, errors } = await open(`?address=${LIVE_KOIN}`, async (page) => {
      await page.route('**/contract-index.json', async (route) => {
        const index = await (await route.fetch()).json();
        for (const c of index.contracts.filter((c) => c.address !== LIVE_KOIN).slice(0, 2)) c.codeSha256 = null;
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify(index) });
      });
    });
    assert.equal(await page.inputValue('#address'), LIVE_KOIN);
    await page.waitForSelector('#result .card');
    assert.match(await page.textContent('#result'), /verified token/);
    assert.match(await page.textContent('#overview'), /no code fingerprint yet/);
    assert.doesNotMatch(await page.textContent('#overview'), /Could not read/);
    assert.equal(await page.locator('#families li').count(), 10);
    assert.equal(await page.locator('#upgraded li').count(), 10);
    assert.equal(await page.locator('#latest li').count(), 10);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('looks up the live KOIN: verified name, history, and the old genesis KOIN that shares its name', async () => {
    const { page, errors } = await open();
    await page.fill('#address', LIVE_KOIN);
    await page.click('#lookup');
    const result = await page.textContent('#result');
    assert.match(result, /Koin \(KOIN\), verified token/);
    assert.match(result, /other contract calls itself KOIN too/);
    assert.match(result, /Upload history/);
    assert.ok(await page.locator(`#result a[href="?address=${OLD_KOIN}"]`).count() >= 1, 'links to the other KOIN');
    assert.ok(page.url().endsWith(`?address=${LIVE_KOIN}`), 'the address is in the link, to share');
    // Tapping the other KOIN looks it up on the page.
    await page.click(`#result a[href="?address=${OLD_KOIN}"]`);
    await page.waitForFunction((a) => document.querySelector('#result .addr')?.textContent === a, OLD_KOIN);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a link with ?address= opens straight to it; a wallet or a typo gets a plain answer', async () => {
    const lp = loadMemory().index.contracts.find((c) => c.token?.symbol === 'KOINDX-LP');
    const { page, errors } = await open(`?address=${lp.address}`);
    await page.waitForSelector('#result .card');
    assert.match(await page.textContent('#result'), /KoinDX pool share token/);
    assert.match(await page.textContent('#result'), /Some contracts with the same code/);
    await page.fill('#address', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    await page.press('#address', 'Enter');
    assert.match(await page.textContent('#result'), /Not a contract in the memory/);
    await page.fill('#address', '<img src=x onerror=alert(1)>');
    await page.click('#lookup');
    assert.match(await page.textContent('#result'), /not a Koinos address/);
    assert.equal(await page.locator('#result img').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('items 58, 59: what its code is, every function it answers, and its ABI to download', async () => {
    const audit = JSON.parse(await (await fetch(`http://127.0.0.1:${port}/known-contracts/code-audit.json`)).text());
    const veive = audit.families.find((f) => f.name === 'Veive smart account 1.1.1');
    const { page, errors, outside } = await open(`?address=${veive.addresses[0]}`);
    await page.waitForSelector('#result .cm-code');
    const box = await page.textContent('#result .cm-code');
    assert.match(box, /Veive smart account 1\.1\.1/);
    assert.match(box, /Named from its source or a known build/);
    assert.match(box, new RegExp(`Functions its code answers \\(${veive.methods.length}\\)`));
    assert.equal(await page.locator('#result .cm-fns a').count(), veive.methods.length);
    assert.equal(await page.getAttribute('#result .cm-fns a >> nth=0', 'href'), `../contract-finder/?q=${encodeURIComponent(veive.methods[0])}`);
    if (veive.abi) {
      const href = await page.getAttribute('#result .cm-code a[download]', 'href');
      const res = await fetch(new URL(href, page.url()));
      assert.equal(res.status, 200, 'the ABI file is on the site');
      assert.ok((await res.json()).methods);
    }
    // The overview counts named families, and the biggest family has its name.
    await page.waitForSelector('#overview');
    assert.match(await page.textContent('#overview'), /different codes, \d+ of them named/);
    assert.match(await page.textContent('#families li:first-child'), /likely KoinDX pool share/);
    // A damaged audit file is left out: the page still works, with no names from it.
    await page.route('**/known-contracts/code-audit.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...audit, families: [{ codeSha256: 'x' }] }) }));
    await page.reload();
    await page.waitForSelector('#result .cm-code');
    assert.match(await page.textContent('#result .cm-code'), /has not read this code yet/);
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    await page.close();
  });
  await t.test('item 66: the Koinos facts for AI helpers download, with lesson topics and a copyable line', async () => {
    const { page, errors, outside } = await open();
    await page.waitForSelector('#facts-topics li');
    const pack = await (await page.request.get(`http://127.0.0.1:${port}/lib/chain-memory/mainnet/koinos-facts.json`)).json();
    assert.equal(pack.standard, 'koinos-ai-facts/1');
    assert.equal(pack.scannedTo, facts.scannedTo);
    assert.equal(await page.textContent('#facts-count'), String(pack.lessons.length));
    assert.match(await page.textContent('#facts-topics'), /Security: \d+/);
    const md = await page.request.get(`http://127.0.0.1:${port}/lib/chain-memory/mainnet/koinos-facts.md`);
    assert.equal(md.status(), 200);
    assert.match(md.headers()['content-type'], /text\/markdown/);
    assert.match(await md.text(), new RegExp(`KOIN token: ${LIVE_KOIN}`));
    assert.match(await page.textContent('#ai-prompt'), /koinos-facts\.md/);
    assert.equal(await page.locator('[data-copy="ai-prompt"]').count(), 1);
    // A missing pack leaves the download links and the page working.
    await page.route('**/koinos-facts.json', (route) => route.fulfill({ status: 404, body: '' }));
    await page.reload();
    await page.waitForSelector('#families li', { state: 'attached' });
    assert.equal(await page.locator('#facts-topics li').count(), 0);
    assert.deepEqual(outside, []);
    assert.deepEqual(errors.filter((e) => !/404/.test(e)), []);
    await page.close();
  });
});
