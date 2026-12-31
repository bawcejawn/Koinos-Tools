// The liquidity positions page in a real browser (Chromium). Never touches mainnet: every call the page
// makes to a node is answered by a pretend node (test/fake-node.js) in A Few Pools' and KoinDX's layouts,
// checked against real mainnet answers in test/positions.test.js.
// Not part of "npm test". Run it with:  npm run test:liquidity-positions  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { MAINNET } from '../src/positions.js';
import { afpLiquidity, koindxMint, lpMint, makeAnswer, tx } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const OWNER = '15qL1J9nMqs3aaNqh2CipJCkF2R8KS4MT3';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const PAIR = MAINNET.koindx.pairs[1];
const AFP = MAINNET.afp.contract;
const LOCAL_AFP = '1DvxckhWxqbnbyXZPEYjbvQLqYQno7nmh5';
const LOCAL_PAIR = '143CLkKmfqa6trCbjxDMKojjeLq2q4RGD8';
const E8 = 100000000n;

async function chainState({ afpContract = AFP, pair = PAIR, evil = false } = {}) {
  const ev = (source, name, data) => ({ source, name, data, impacted: [OWNER] });
  const koindx = Object.fromEntries(MAINNET.koindx.pairs.map((p) => [p, { tokens: [KOIN, VUSDT], reserves: [1n, 1n], total: 1n, balances: {} }]));
  // Holding would have been better on KoinDX here: 200 KOIN + 7 vUSDT in (550 KOIN at 50 KOIN each), now 250 KOIN + 5 vUSDT (500 KOIN).
  koindx[pair] = { tokens: [KOIN, VUSDT], reserves: [5000n * E8, 100n * E8], total: 1000n, balances: { [OWNER]: 50n } };
  return {
    afpContract,
    afp: [{ tokens: [UP, KOIN], reserves: [1000n * E8, 100n * E8], total: 1000n, shares: { [OWNER]: 100n } }],
    koindx,
    tokens: {
      [KOIN]: { name: 'Koin', symbol: 'KOIN', decimals: 8 },
      [VUSDT]: { name: 'Tether', symbol: 'vUSDT', decimals: 8 },
      [UP]: { name: 'Liquidity', symbol: evil ? '<img src=x onerror=alert(1)>' : 'UP', decimals: 8 },
    },
    history: {
      [OWNER]: [
        tx(2, [ev(pair, 'token.mint_event', await lpMint(OWNER, 50n)), ev(pair, 'core.mint_event', await koindxMint(OWNER, 200n * E8, 7n * E8))]),
        tx(1, [ev(afpContract, 'pool.liquidity_event', await afpLiquidity({ account: OWNER, tokenA: UP, tokenB: KOIN, amountA: 90n * E8, amountB: 9n * E8, shares: 100n, added: true }))]),
      ],
    },
  };
}

test('liquidity positions page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/liquidity-positions/`;

  async function open(query, state) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const answer = makeAnswer(state);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    for (const node of ['https://api.koinos.io', 'http://127.0.0.1:8280']) {
      await page.route(`${node}/**`, async (route) => {
        const call = JSON.parse(route.request().postData());
        let body;
        try {
          body = { jsonrpc: '2.0', id: call.id, result: await answer(call.method, call.params) };
        } catch (e) {
          body = { jsonrpc: '2.0', id: call.id, error: { message: e.message } };
        }
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
      });
    }
    await page.goto(base + query);
    return { page, errors, dialogs };
  }

  await t.test('mainnet: A Few Pools first, one ahead of holding, one behind', async () => {
    const state = await chainState({ evil: true });
    const { page, errors, dialogs } = await open(`?address=${OWNER}`, state);
    assert.equal(await page.inputValue('#owner'), OWNER);
    // An address in the link is read right away: no extra tap.
    await page.waitForSelector('#results:not([hidden])');
    const summary = await page.textContent('#summary');
    assert.match(summary, /2\s*pool shares\s*1\s*doing better than just holding\s*1\s*doing worse/);
    assert.match(summary, /What this means: This compares each pool share with just holding its two tokens\. 1 of 2 is worth less than holding right now/);
    assert.equal(await page.locator('#summary .meaning-info').count(), 1, 'explained, not coloured as an alarm');
    for (const href of await page.$$eval('#results .next-actions a[href*="afewpools.com"]', (as) => as.map((a) => a.href))) assert.match(href, /ref=tools/);
    assert.ok(await page.locator('#positions .card a:has-text("A Few Pools")').count() >= 2, 'each card offers its next step on A Few Pools');
    const cards = page.locator('#positions .card');
    assert.equal(await cards.count(), 2);
    const first = await cards.nth(0).textContent();
    assert.match(first, /on A Few Pools.*10% of the pool.*ahead of holding.*Beat holding/s);
    assert.match(first, /imgsrcxonerr \/ KOIN/, 'a symbol from the chain keeps only letters and digits');
    assert.equal(await page.locator('#positions img').count(), 0);
    assert.match(await cards.nth(1).textContent(), /KOIN \/ vUSDT on KoinDX.*behind holding.*Behind holding/s);
    assert.match(await page.textContent('#related'), /KoinCity stakes/);
    assert.ok(state.calls.every((c) => ['chain.get_chain_id', 'chain.read_contract', 'account_history.get_account_history'].includes(c.method)));
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('local test chain: asks for the test copies, then reads them', async () => {
    const state = { ...(await chainState({ afpContract: LOCAL_AFP, pair: LOCAL_PAIR })), chainId: 'local-test-chain' };
    state.koindx = { [LOCAL_PAIR]: state.koindx[LOCAL_PAIR] };
    const { page, errors } = await open(`?address=${OWNER}&network=local`, state);
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    await page.click('#show');
    assert.match(await page.textContent('#status'), /test pool contract/);
    await page.fill('#afp-contract', LOCAL_AFP);
    await page.fill('#koindx-pairs', `${LOCAL_PAIR}\nnot-an-address`);
    await page.click('#show');
    assert.match(await page.textContent('#status'), /not a pair contract address/);
    await page.fill('#koindx-pairs', LOCAL_PAIR);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    assert.match(await page.textContent('#summary'), /2\s*pool shares/, 'the A Few Pools pair is found from the history');
    assert.equal(await page.locator('#positions a[href*="koinosscan"]').count(), 0, 'no explorer links off mainnet');
    assert.deepEqual(errors, []);
    await page.close();
  });
});
