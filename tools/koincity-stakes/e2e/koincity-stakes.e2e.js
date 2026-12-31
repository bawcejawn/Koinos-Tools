// The KoinCity stakes page in a real browser (Chromium). Never touches mainnet: every call the page makes
// to a node is answered by a pretend node (test/fake-node.js) in the same layout as KoinCity's mainnet
// contracts, checked against real mainnet answers in test/stakes.test.js.
// Not part of "npm test". Run it with:  npm run test:koincity-stakes  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { makeAnswer } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const A = '15qL1J9nMqs3aaNqh2CipJCkF2R8KS4MT3';
const B = '162GhJwsciDiKsgwzj2t6VoFHt3RMzGKdG';
const KOIN = { address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', name: 'Koin', symbol: 'KOIN', decimals: 8 };
const VHP = { address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq', name: 'Virtual Hash Power', symbol: 'VHP', decimals: 8 };
const FAKE = { address: '1DvxckhWxqbnbyXZPEYjbvQLqYQno7nmh5', name: '<img src=x onerror=alert(1)>', symbol: 'K0IN', decimals: 8 };
const E8 = 100000000n;
const LOCAL = { staking: '1DvxckhWxqbnbyXZPEYjbvQLqYQno7nmh5', locks: '143CLkKmfqa6trCbjxDMKojjeLq2q4RGD8' };

const pool = (id, over = {}) => ({ id, title: `Pool ${id}`, creator: B, staking: VHP, rewards: KOIN, start: 1700000000000, end: 1900000000000, total: 1000n * E8, status: 'active', users: {}, ...over });

function chainState() {
  const pools = Array.from({ length: 12 }, (_, i) => pool(i + 1));
  pools[2].users[A] = { staked: 5n * E8, rewards: 2n * E8 };
  pools[10] = pool(11, { title: '<b>Free money</b>', rewards: FAKE, users: { [A]: { rewards: 9n * E8 } } });
  const now = Date.now();
  return {
    pools,
    locks: { [A]: [
      { id: 4, token: KOIN, owner: B, receiver: A, start: now - 9e6, end: now - 1000, amount: 3n * E8, description: 'Team', claimed: false },
      { id: 5, token: KOIN, owner: A, receiver: B, start: now, end: now + 9e6, amount: E8, description: 'Not mine', claimed: false },
    ] },
  };
}

test('KoinCity stakes page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/koincity-stakes/`;

  async function open(query = '', { chainId, contracts } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    const state = { ...chainState(), chainId };
    const answer = makeAnswer(state, contracts);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${server.address().port}`) ? route.continue() : route.abort('internetdisconnected')));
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
    return { page, errors, dialogs, state };
  }

  await t.test('mainnet: stakes, a copied reward token in red, locks I receive, A Few Pools first', async () => {
    const { page, errors, dialogs, state } = await open(`?address=${A}`);
    assert.equal(await page.inputValue('#owner'), A, 'the link fills the address');
    // A mainnet link with a wallet in it reads right away: public data, nothing to sign.
    await page.waitForSelector('#results:not([hidden])');
    const summary = await page.textContent('#summary');
    assert.match(summary, /2 KOIN\s*rewards waiting to claim/);
    assert.match(summary, /1\s*pool with tokens staked/);
    assert.match(summary, /1\s*lock ready to unlock/);
    assert.match(summary, /What this means/);
    assert.match(await page.textContent('#summary .careful'), /^Careful: 1 pool pays in a copy of a real token/);
    assert.match(summary, /Checked 12 pools/);
    assert.match(summary, /1\s*pool pays in a copied token/);
    assert.match(await page.getAttribute('#summary a:has-text("A Few Pools")', 'href'), /afewpools\.com\/swap\.html\?.*ref=tools/);
    const cards = page.locator('#stakes .card');
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.nth(0).locator('h3').textContent(), '<b>Free money</b>', 'chain text is shown as text');
    assert.match(await cards.nth(0).textContent(), /Warning.*copy of KOIN/);
    assert.match(await cards.nth(1).textContent(), /Staked: 5 VHP\..*Rewards waiting to claim: 2 KOIN\..*Verified/);
    assert.equal(await page.locator('#stakes b, #stakes img').count(), 0);
    assert.ok(await page.isVisible('#vhp-word'), 'VHP is said in plain words');
    const locks = await page.textContent('#locks-out');
    assert.match(locks, /Team.*can be claimed now/);
    assert.doesNotMatch(locks, /Not mine/);
    const order = await page.$$eval('#results a[href^="https://"]', (as) => as.map((a) => new URL(a.href).hostname));
    assert.ok(order.includes('afewpools.com'), order.join(' '));
    assert.deepEqual(await page.$$eval('#results .actions a', (as) => as.map((a) => a.textContent)), ['Swap on A Few Pools']);
    assert.ok(!order.includes('koincity.com'), 'the closed KoinCity site is never linked');
    assert.equal(await page.getAttribute('#stakes a:has-text("K0IN")', 'href'), `https://koinosscan.com/address/${FAKE.address}`);
    assert.match(await page.textContent('#related'), /Portfolio/);
    assert.ok(state.calls.every((c) => ['chain.get_chain_id', 'chain.read_contract'].includes(c.method)));
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('local test chain: asks for the contract copies, then reads them', async () => {
    const { page, errors } = await open(`?address=${A}&network=local`, { chainId: 'local-test-chain', contracts: LOCAL });
    assert.equal(await page.getAttribute('details.advanced', 'open'), '', 'a link that picks the test chain opens Advanced');
    assert.equal(await page.isVisible('#contracts-row'), true);
    await page.click('#show');
    assert.match(await page.textContent('#status'), /test copy of the staking contract/);
    await page.fill('#staking', LOCAL.staking);
    await page.fill('#locks', LOCAL.locks);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    assert.match(await page.textContent('#summary'), /1\s*pool with tokens staked/);
    assert.equal(await page.locator('#stakes a').count(), 0, 'no explorer links off mainnet');
    assert.match(await page.getAttribute('#share', 'href'), /network=local/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a mainnet node that is not mainnet, and a bad address, are refused plainly', async () => {
    const { page } = await open('', { chainId: 'something-else' });
    await page.fill('#owner', 'hello');
    await page.click('#show');
    assert.match(await page.textContent('#status'), /not a valid Koinos address/);
    await page.fill('#owner', A);
    await page.click('#show');
    await page.waitForFunction(() => /not on Koinos mainnet/.test(document.querySelector('#status').textContent));
    assert.equal(await page.isHidden('#results'), true);
    await page.close();
  });
});
