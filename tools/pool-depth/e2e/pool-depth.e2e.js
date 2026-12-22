// The pool depth board in a real browser (Chromium). Never touches mainnet: node calls are answered by a
// pretend node holding real mainnet answers (test/fixtures.js), and the published data files are made here.
// Not part of "npm test". Run it with:  npm run test:pool-depth  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { HISTORY_FORMAT, MAINNET, latestFile } from '../src/depth.js';
import { fixtureFetch } from '../test/fixtures.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const E8 = 100_000_000n;

test('pool depth page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/pool-depth/`;

  async function open(query, { node = fixtureFetch(), files = null } = {}) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    await page.route('**/pool-depth/data/*.json', (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      if (!files?.[name]) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(files[name]) });
    });
    for (const url of ['https://api.koinos.io', 'http://127.0.0.1:8280']) {
      await page.route(`${url}/**`, async (route) => {
        const answer = await node.fetchFn(url, { body: route.request().postData() }).catch(() => null);
        if (!answer) return route.abort('internetdisconnected');
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await answer.json()) });
      });
    }
    await page.goto(base + query);
    return { page, errors, node };
  }

  await t.test('published check: the drain warning on top, A Few Pools first, day change, swap links; no chain call', async () => {
    const now = Date.now();
    const pools = [
      { id: `afp:${VUSDT}`, venue: 'afp', contract: MAINNET.afp, token: VUSDT, koin: 4_000n * E8, other: 60n * E8 },
      { id: `afp:${UP}`, venue: 'afp', contract: MAINNET.afp, token: UP, koin: 900n * E8, other: 5n * E8 },
      { id: `koindx:${MAINNET.koindxPairs[1]}`, venue: 'koindx', contract: MAINNET.koindxPairs[1], token: VUSDT, koin: 2_500n * E8, other: 39n * E8 },
    ];
    const symbols = { [VUSDT]: 'vUSDT', [UP]: '<img src=x onerror=alert(1)>' };
    const latest = latestFile({ t: now - 10 * 60_000, pools, problems: [], drops: [{ id: `afp:${VUSDT}`, high: 20_000, now: 4_000, pct: 80 }], symbols });
    const history = { format: HISTORY_FORMAT, entries: [{ t: now - 20 * 3600_000, k: { [`afp:${VUSDT}`]: 20_000, [`koindx:${MAINNET.koindxPairs[1]}`]: 2_000 } }] };
    const { page, errors, node } = await open('', { files: { 'latest.json': latest, 'history.json': history } });
    await page.waitForSelector('#results:not([hidden])');
    assert.match(await page.textContent('#summary'), /^Look before you swap: a pool lost a lot of KOIN\.KOIN \/ vUSDT on A Few Pools lost 80% of its KOIN: from 20,000 KOIN to 4,000 KOIN/s);
    assert.match(await page.textContent('#summary'), /3 KOIN pools hold 7,400 KOIN\./);
    assert.match(await page.textContent('#summary .answer-big'), /Look before you swap: a pool lost a lot of KOIN\./);
    const afp = page.locator('#afp-pools .card');
    assert.equal(await afp.count(), 2);
    assert.match(await afp.nth(0).textContent(), /KOIN \/ vUSDT.*4,000 KOIN in the pool.*20 hours ago: 20,000 KOIN \(-80%\).*Lost 80% in a day.*Swap on A Few Pools/s);
    assert.match(await afp.nth(1).textContent(), /KOIN \/ imgsrcxonerr900/, 'a symbol keeps letters and digits only');
    assert.equal(await page.locator('#results img').count(), 0);
    assert.equal(await afp.nth(0).locator('a:has-text("Swap on A Few Pools")').getAttribute('href'), `https://afewpools.com/swap.html?from=${KOIN}&to=${VUSDT}&ref=tools`);
    assert.match(await page.textContent('#koindx-pools'), /2,500 KOIN in the pool.*\+25%/s);
    assert.match(await afp.nth(0).textContent(), /Selling about 101 KOIN worth moves its price down 5%/);
    // Find a pool: the filter and order redraw without reading again.
    await page.fill('#pool-filter', 'IMGSRC');
    assert.equal(await afp.count(), 1);
    assert.match(await page.textContent('#koindx-pools'), /No pool matches/);
    await page.fill('#pool-filter', '');
    assert.equal(await afp.count(), 2);
    assert.equal(node.calls.length, 0, 'the published check needs no node');
    assert.ok(!(await page.textContent('main')).includes('null'), 'no stray "null" on the page');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a published check from days ago: the page reads the chain itself, and says how old the numbers are if it cannot', async () => {
    const t0 = Date.now() - 3 * 86_400_000;
    const latest = latestFile({ t: t0, pools: [{ id: `afp:${VUSDT}`, venue: 'afp', contract: MAINNET.afp, token: VUSDT, koin: 4_000n * E8, other: 60n * E8 }], problems: [], drops: [], symbols: { [VUSDT]: 'vUSDT' } });
    const { page, errors, node } = await open('', { files: { 'latest.json': latest } });
    await page.waitForFunction(() => /^Read /.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.equal(await page.locator('#afp-pools .card').count(), 5);
    assert.ok(node.calls.length > 0);
    assert.deepEqual(errors, []);
    await page.close();
    const down = await open('', { files: { 'latest.json': latest }, node: { calls: [], fetchFn: async () => { throw new Error('down'); } } });
    await down.page.waitForFunction(() => /The numbers below are from 3 days ago/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.equal(await down.page.locator('#afp-pools .card').count(), 1);
    await down.page.close();
  });

  await t.test('nothing published yet: it reads mainnet itself from the verified token list', async () => {
    const { page, errors, node } = await open('');
    await page.waitForSelector('#results:not([hidden])', { timeout: 60_000 });
    assert.equal(await page.locator('#afp-pools .card').count(), 5, 'the five A Few Pools KOIN pools');
    assert.ok(await page.locator('#koindx-pools .card').count() >= 4);
    assert.equal(await page.locator('#drops *').count(), 0, 'no history, no warning');
    assert.match(await page.textContent('#summary .answer-big'), /not enough history|could not be read/, 'and no all clear either');
    assert.ok(node.calls.every((c) => ['chain.get_chain_id', 'chain.read_contract'].includes(c.method)));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('local test chain: waits for pasted copies, checks them, then reads them', async () => {
    const node = fixtureFetch({ chainId: 'local-test-chain' });
    const { page, errors } = await open('?network=local', { node });
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    await page.waitForTimeout(300);
    assert.equal(node.calls.length, 0, 'nothing is read before the click');
    await page.click('#check');
    assert.match(await page.textContent('#status'), /test KOIN token/);
    await page.fill('#koin-token', KOIN);
    await page.click('#check');
    assert.match(await page.textContent('#status'), /pool contract with its tokens, or a pair contract/);
    await page.fill('#afp-contract', MAINNET.afp);
    await page.fill('#afp-tokens', `${VUSDT}\nnope`);
    await page.click('#check');
    assert.match(await page.textContent('#status'), /"nope" is not a token address/);
    await page.fill('#afp-tokens', `${VUSDT}\n${UP}`);
    await page.fill('#koindx-pairs', MAINNET.koindxPairs[2]);
    await page.click('#check');
    await page.waitForSelector('#results:not([hidden])');
    assert.equal(await page.locator('#afp-pools .card').count(), 2);
    assert.equal(await page.locator('#koindx-pools .card').count(), 1);
    assert.equal(await page.locator('#results .card a').count(), 0, 'no explorer or swap links off mainnet');
    assert.match(await page.textContent('#notes'), /Local test chain/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
