// Holder snapshot at a past block (item 88) on the token holders page in a real browser (Chromium), with a pretend
// mainnet node holding a made-up token history at known block heights. Never mainnet.
// Not part of "npm test". Run it with:  npm run test:holder-snapshot  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { MAINNET_CHAIN_ID, READ_METHODS } from '../src/holders.js';
import { chain, randomAddress } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ev = (token, name, fields) => ({ source: token, name, data: bytesToBase64url(encodeMessage(fields)) });
const transfer = (t, from, to, v) => ev(t, 'token.transfer_event', [[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]]);
const mint = (t, to, v) => ev(t, 'token.mint_event', [[1, base58Decode(to)], [2, BigInt(v)]]);

test('holder snapshot at a past block, in the browser', { timeout: 5 * 60_000 }, async (t) => {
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
  const [TK, A, B, C] = [randomAddress(), randomAddress(), randomAddress(), randomAddress()];
  const moves = [
    [100, [mint(TK, A, 100_000_000_000)]],
    [200, [transfer(TK, A, B, 30_000_000_000)]],
    [300, [transfer(TK, A, C, 5_000_000_000)]], // after the snapshot block (250)
  ];

  async function open(balancesNow, query, extraMoves = []) {
    const node = chain(TK, [...moves, ...extraMoves], balancesNow, { chainId: MAINNET_CHAIN_ID, symbol: 'SNAP' });
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const methods = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    await page.route('https://api.koinos.io/**', async (route) => {
      const body = route.request().postData();
      methods.push(JSON.parse(body).method);
      const res = await node.fetchFn('https://api.koinos.io', { body });
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
    });
    await page.goto(`http://127.0.0.1:${port}/token-holders/${query}`);
    // A link with a block opens the past-block part by itself; without one it is a fold.
    if (query.includes('block=')) assert.equal(await page.getAttribute('#past', 'open'), '');
    else await page.click('#past > summary');
    return { page, errors, methods, context };
  }

  await t.test('only what was held at the end of block 250 counts; saves JSON and CSV; read calls only', async () => {
    const { page, errors, methods, context } = await open({ [A]: 65_000_000_000n, [B]: 30_000_000_000n, [C]: 5_000_000_000n }, `?node=https://api.koinos.io&block=250`);
    await page.fill('#token', TK);
    assert.equal(await page.inputValue('#snap-block'), '250');
    await page.click('#snap');
    await page.waitForSelector('#snap-result:not([hidden])');
    assert.match(await page.textContent('#snap-status'), /At the end of block 250: 2 holders, 1,000 SNAP in all\./);
    const rows = await page.$$eval('#snap-rows tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    assert.deepEqual(rows, [['1', A, '700 SNAP'], ['2', B, '300 SNAP']]);
    assert.match(await page.textContent('#snap-run'), new RegExp(`${TK} --at-block 250`));
    const [json] = await Promise.all([page.waitForEvent('download'), page.click('#snap-json')]);
    const file = JSON.parse(readFileSync(await json.path(), 'utf8'));
    assert.equal(file.atBlock, 250);
    assert.equal(file.checked, undefined, 'not checked against now: things happened after the block');
    const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#snap-csv')]);
    assert.equal(readFileSync(await csv.path(), 'utf8').split('\r\n')[1], `${A},700,70000000000`);
    assert.ok(methods.every((m) => READ_METHODS.includes(m)), methods.join());
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('a block after the last entry is checked against the token now, and a mismatch is flagged', async () => {
    const good = await open({ [A]: 65_000_000_000n, [B]: 30_000_000_000n, [C]: 5_000_000_000n }, '');
    await good.page.fill('#token', TK);
    await good.page.fill('#snap-block', '9999');
    await good.page.click('#snap');
    await good.page.waitForSelector('#snap-result:not([hidden])');
    assert.match(await good.page.textContent('#snap-status'), /3 holders.*it matches/);
    await good.context.close();
    const bad = await open({ [A]: 1n, [B]: 30_000_000_000n, [C]: 5_000_000_000n }, '');
    await bad.page.fill('#token', TK);
    await bad.page.fill('#snap-block', '9999');
    await bad.page.click('#snap');
    await bad.page.waitForSelector('#snap-status.bad');
    assert.match(await bad.page.textContent('#snap-status'), /do not match.*Don't use this snapshot/);
    await bad.context.close();
  });

  await t.test('bad input and a too-big token get plain answers', async () => {
    const { page, context } = await open({}, '', Array.from({ length: 20_001 }, (_, i) => [400 + i, []]));
    await page.click('#snap');
    assert.match(await page.textContent('#snap-status'), /Pick a token above first/);
    await page.fill('#token', TK);
    await page.fill('#snap-block', 'yesterday');
    await page.click('#snap');
    assert.match(await page.textContent('#snap-status'), /Type a block number/);
    await page.fill('#snap-block', '250');
    await page.click('#snap');
    await page.waitForSelector('#snap-status.warn');
    assert.match(await page.textContent('#snap-status'), /20,004 history entries: too many for a browser/);
    await context.close();
  });
});
