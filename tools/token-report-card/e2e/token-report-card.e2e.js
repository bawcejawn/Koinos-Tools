// The token report card page in a real browser (Chromium). Never touches mainnet: every call the page
// makes to a node is answered by a pretend node (test/fake-node.js) in A Few Pools' and KoinDX's layouts.
// Not part of "npm test". Run it with:  npm run test:token-report-card  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { makeAnswer } from '../test/fake-node.js';
import { knownLabels } from '../../chain-memory/src/summary.js';
import { AFP, KOIN, LOCKER, LOCK_SHA, NEW_TOKEN, STAKING, UP, WALLETS, mainnetState, pairsFile } from '../test/fixtures.js';
import { transfer } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const READS = ['chain.get_chain_id', 'chain.read_contract', 'chain.invoke_system_call', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id', 'block_store.get_blocks_by_height', 'chain.get_head_info'];

test('token report card page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/token-report-card/`;

  async function open(query, state, { uploads = null } = {}) {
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
    // The pretend chain's KoinDX pairs (the real list names real pairs this pretend node does not have).
    await page.route('**/known-contracts/koindx-pairs.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(pairsFile()) }));
    // The pretend lock's build counts as a published one here.
    await page.route('**/lib/tools/token-lock/src/builds.js', async (route) => {
      const real = await (await route.fetch()).text();
      return route.fulfill({ contentType: 'text/javascript', body: real.replace('TEMPLATE_CODE = Object.freeze({', `TEMPLATE_CODE = Object.freeze({ '${LOCK_SHA}': TEMPLATE,`) });
    });
    if (uploads) await page.route('**/lib/chain-memory/mainnet/uploads.jsonl', (route) => route.fulfill({ contentType: 'application/x-ndjson', body: uploads }));
    await page.goto(base + query);
    return { page, errors, dialogs };
  }

  await t.test('a link grades the token at once: reasons, holders, and the A Few Pools button', async () => {
    const state = await mainnetState({ evil: true });
    const { page, errors, dialogs } = await open(`?token=${UP}`, state);
    await page.waitForSelector('#results:not([hidden])');
    assert.equal(await page.textContent('.grade-letter'), 'B');
    // Pick as you type: the verified token list fills the box's suggestions (symbol and name; the value is the address).
    await page.waitForFunction(() => document.querySelectorAll('#known-tokens option').length > 10);
    assert.match(await page.getAttribute(`#known-tokens option[value="${UP}"]`, 'label'), /^UP · /); // fair grading: taxes we can't read cost nothing
    // Fair ways up, with links that stay on this site
    assert.equal(await page.isVisible('#improve'), true);
    assert.match(await page.textContent('#improve-promise'), /No one can pay for a better grade/);
    const tips = await page.locator('#improve-list li').allTextContents();
    // Its code (the KoinCity template, read by hand) mints once and takes no tax: no fix needed for powers or taxes.
    assert.deepEqual(tips.map((x) => x.split(':')[0]), ['Code', 'Changes']);
    assert.match(tips[0], /^Code: .*Source verification →$/);
    assert.equal(await page.getAttribute('#improve-list li:first-child a', 'href'), '../source-verification/');
    const head = await page.textContent('#head');
    assert.match(head, /<img src=x onerror=alert\(1\)> \(UP\)/, 'the name from the chain is shown as text');
    assert.equal(await page.locator('#head img, #reasons img').count(), 0);
    const reasons = await page.locator('.findings li').allTextContents();
    assert.ok(reasons.some((r) => /^Good: Name: the real UP/.test(r)));
    assert.equal(await page.locator('#reasons li.level-good').count(), 0, 'what is good is folded: risks come first');
    assert.match(await page.textContent('#good-count'), /^\d+ things look good$/);
    assert.ok(reasons.some((r) => /^Good: Locks: 10% of the supply is in a token lock/.test(r)));
    assert.ok(reasons.some((r) => /^Good: Pools: deep.*A Few Pools: about 60,000 KOIN.*KoinDX: about 5,000 KOIN on the other side, plus 2 pools against other tokens\..*40% of the supply is in these pools/s.test(r)));
    assert.ok(reasons.some((r) => /^Good: Powers: no more coins can ever be made/.test(r)));
    assert.ok(reasons.some((r) => /^Good: Taxes: none/.test(r)));
    assert.equal(await page.getAttribute('#swap', 'href'), `https://afewpools.com/?from=${KOIN}&to=${UP}#trade`);
    assert.equal(await page.isVisible('#swap-row'), true);
    const rows = await page.locator('#holder-rows tr').allTextContents();
    assert.ok(rows.some((r) => r.includes('A pool')) && rows.some((r) => r.includes('A token lock')));
    assert.ok(rows.some((r) => r.includes(LOCKER.slice(0, 6))) && rows.some((r) => r.includes(AFP.slice(0, 6))));
    assert.match(await page.getAttribute('#share', 'href'), new RegExp(`\\?token=${UP}$`));
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    await page.waitForSelector('#maker:not([hidden])');
    assert.match(await page.textContent('#maker-line'), /Put on chain at block 10,391,239\. Who paid for it is still being read/);
    assert.match(await page.getAttribute('#maker-more a', 'href'), new RegExp(`chain-memory/\\?address=${UP}$`));
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('a long history: read every holder right here, with progress, then holders are graded', async () => {
    const state = await mainnetState();
    // 3,600 entries: more than the quick read (3,000), and 12% of UP in the real KoinCity staking contract.
    const owners = [...WALLETS.slice(0, 25), LOCKER, AFP, STAKING];
    state.tokens[UP].history = Array.from({ length: 3600 }, (_, i) => transfer(i, UP, owners[i % owners.length]));
    state.tokens[UP].balances[STAKING] = 12_000_000n * 100000000n;
    state.code[STAKING] = { sha: '093f8e27ce12674eacb778ec4db69e18415ebe8f1587b0b94fb05e26e4471850' };
    const { page, errors } = await open(`?token=${UP}`, state);
    await page.waitForSelector('#results:not([hidden])');
    const first = await page.locator('.findings li').allTextContents();
    assert.ok(first.some((r) => /^Not checked: Holders: a long history \(3,000 of 3,600 entries read\)/.test(r)));
    assert.ok(first.some((r) => /12% of the supply sits in staking and lock contracts \(KoinCity staking pools\)/.test(r)), 'read straight from the chain');
    assert.match(await page.textContent('#read-all'), /Read every holder here \(600 entries left/);
    assert.match(await page.getAttribute('#reasons a[target="_blank"]', 'href'), new RegExp(`^https://afewpools\\.com/holders\\.html\\?token=${UP}`));
    await page.click('#read-all');
    await page.waitForFunction(() => /Every holder read/.test(document.getElementById('status').textContent));
    const after = await page.locator('.findings li').allTextContents();
    assert.ok(after.some((r) => /^Good: Holders: spread out/.test(r)), after.join('\n'));
    assert.equal(await page.locator('#read-all').count(), 0);
    const rows = await page.locator('#holder-rows tr').allTextContents();
    assert.ok(rows.some((r) => r.includes('A staking or lock contract')));
    assert.ok(state.calls.every((c) => READS.includes(c.method)), 'read calls only');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('who made this token: the paying wallet and its other tokens, with a warning', async () => {
    const memory = new URL('../../chain-memory/data/mainnet/', import.meta.url);
    const index = JSON.parse(readFileSync(new URL('contract-index.json', memory), 'utf8'));
    const lines = readFileSync(new URL('uploads.jsonl', memory), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const PAYER = '1PayerWa11etAddress3333333333333';
    const siteJson = (p) => JSON.parse(readFileSync(new URL(p, new URL('../../../site/', import.meta.url)), 'utf8'));
    const labels = knownLabels({ known: siteJson('known-contracts/mainnet.json'), tokenList: siteJson('token-list/mainnet.json') });
    const others = index.contracts.filter((c) => c.token && c.token.symbol !== 'KOINDX-LP' && !labels.has(c.address) && c.address !== UP).slice(50, 54);
    const mine = new Set([UP, ...others.map((c) => c.address)]);
    const uploads = lines.map((u) => JSON.stringify(mine.has(u.contract) ? { ...u, payer: PAYER } : u)).join('\n');
    const { page, errors } = await open(`?token=${UP}`, await mainnetState(), { uploads });
    await page.waitForSelector('#maker:not([hidden])');
    const line = await page.textContent('#maker-line');
    assert.match(line, /Paid for by wallet 1Payer…3333\. The same wallet made 4 other contracts\./);
    assert.equal(await page.getAttribute('#maker-line a', 'href'), `../wallet-history/?address=${PAYER}`);
    assert.match(await page.textContent('#maker-warn'), /made 4 tokens that are not on our verified list/);
    const trail = await page.locator('#maker-trail li').allTextContents();
    assert.equal(trail.length, 4);
    assert.ok(others.every((c) => trail.some((li) => li.includes(`${c.token.symbol} · grade it`))));
    assert.equal(await page.getAttribute('#maker-trail li:first-child a', 'href'), `?token=${others[0].address}`);
    // Following a link grades that token, and its maker card points back to UP.
    await page.click('#maker-trail li:first-child a');
    await page.waitForFunction((a) => document.getElementById('token').value === a && !document.getElementById('maker').hidden && /other contracts/.test(document.getElementById('maker-line').textContent), others[0].address);
    assert.ok((await page.locator('#maker-trail li').allTextContents()).some((li) => li.includes('UP · grade it')));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a token newer than the chain memory says so', async () => {
    const { page, errors } = await open(`?token=${NEW_TOKEN}`, await mainnetState());
    await page.waitForSelector('#maker:not([hidden])');
    assert.match(await page.textContent('#maker-line'), /not in the chain memory yet/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('pasting a risky token: an F, red reasons, and no swap button', async () => {
    const state = await mainnetState();
    const { page, errors } = await open('', state);
    assert.equal(state.calls.length, 0, 'nothing is read before a token is given');
    await page.fill('#token', 'not-a-token');
    await page.click('#grade');
    assert.match(await page.textContent('#status'), /not a valid Koinos address/);
    await page.fill('#token', NEW_TOKEN);
    await page.press('#token', 'Enter');
    await page.waitForSelector('#results:not([hidden])');
    assert.equal(await page.textContent('.grade-letter'), 'F');
    assert.equal(await page.locator('#reasons li.level-bad').count(), 2);
    assert.ok((await page.locator('#improve-list a[href="../token-lock/"]').count()) >= 1, 'lock the big share');
    assert.equal(await page.isVisible('#swap-row'), false);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('local test chain: opens Advanced, no explorer links, no mainnet swap button', async () => {
    const state = { ...(await mainnetState()), chainId: 'local-test-chain' };
    const { page, errors } = await open(`?token=${UP}&network=local`, state);
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    await page.waitForSelector('#results:not([hidden])');
    assert.match(await page.textContent('#where'), /test chain/);
    assert.equal(await page.locator('#holder-rows a').count(), 0);
    assert.equal(await page.isVisible('#swap-row'), false);
    assert.match(await page.textContent('#notes'), /test chain/);
    assert.equal(await page.isHidden('#maker'), true, 'the chain memory is mainnet only');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a node that cannot be reached gives one plain message', async () => {
    const { page } = await open('', await mainnetState());
    await page.unroute('https://api.koinos.io/**');
    await page.fill('#token', UP);
    await page.click('#grade');
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.getElementById('status').textContent));
    assert.equal(await page.isHidden('#results'), true);
    await page.close();
  });
});
