// The Contract playground page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:contract-playground  (needs Playwright's Chromium).
// Answers are built with the checked KOIN ABI, in the real on-chain layout.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Serializer } from 'koilib';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { bytesToBase64url, uint64Field } from '../../kit/src/chain-read.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const ME = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const koinAbi = JSON.parse(readFileSync(new URL('abi-registry/abis/koin.json', `file://${SITE}`), 'utf8'));
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

test('contract-playground page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/contract-playground/`;
  const s = new Serializer(koinAbi.types);
  const balance = b64url(await s.serialize({ value: '123456789' }, koinAbi.methods.balance_of.return));

  await t.test('pick KOIN, ask balance_of: a read call only, answer decoded, code example follows', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: { 'chain.read_contract': { result: balance } } });
    await page.goto(base);
    await page.waitForFunction(() => document.querySelectorAll('#contract option').length > 5);
    await page.selectOption('#contract', KOIN);
    await page.waitForSelector('#result:not([hidden])');
    const fns = await page.$$eval('#function option', (o) => o.map((x) => x.value));
    assert.ok(fns.includes('balance_of'));
    assert.ok(!fns.includes('transfer') && !fns.includes('burn') && !fns.includes('mint'));
    await page.selectOption('#function', 'balance_of');
    assert.deepEqual(JSON.parse(await page.inputValue('#args')), { owner: '1...' });
    await page.fill('#args', JSON.stringify({ owner: ME }));
    await page.click('#ask');
    await page.waitForSelector('#answer-box:not([hidden])');
    assert.match(await page.textContent('#answer'), /"value": "123456789"/);
    assert.equal(node.calls.length, 1);
    assert.equal(node.calls[0].method, 'chain.read_contract');
    assert.equal(node.calls[0].params.contract_id, KOIN);
    assert.equal(node.calls[0].params.entry_point, Number(koinAbi.methods.balance_of['entry-point'] ?? koinAbi.methods.balance_of.entry_point));
    assert.match(await page.textContent('#code-example'), new RegExp(`balance_of\\(\\{"owner":"${ME}"\\}\\)`));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a link opens a contract and function; bad arguments are caught before any call', async () => {
    const page = await browser.newPage();
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?address=${KOIN}&fn=balance_of`);
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.inputValue('#function'), 'balance_of');
    await page.fill('#args', '{owner:');
    await page.click('#ask');
    await page.waitForFunction(() => /not valid JSON/.test(document.querySelector('#ask-status').textContent));
    await page.fill('#args', '{"owner":"1bad"}');
    await page.click('#ask');
    await page.waitForFunction(() => /Could not ask/.test(document.querySelector('#ask-status').textContent));
    assert.equal(node.calls.length, 0);
    await page.close();
  });

  await t.test('Try the KOIN contract: one button opens it with no typing (upgrade pass)', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.click('button.try-example');
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.inputValue('#address'), KOIN);
    assert.match(await page.textContent('#contract-name'), /KOIN/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('an address with no checked ABI is refused, and the chain is never asked', async () => {
    const page = await browser.newPage();
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.fill('#address', ME);
    await page.click('#open');
    await page.waitForFunction(() => /no checked ABI/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#result').isHidden());
    assert.equal(node.calls.length, 0);
    await page.close();
  });

  await t.test('a ready question: one press, one sentence; with no node, one plain reason', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: { 'chain.read_contract': { result: bytesToBase64url(uint64Field(1, 12_345_678_00000000n)) } } });
    await page.goto(base);
    await page.click('[data-question="koin-supply"]');
    await page.waitForFunction(() => /exist right now/.test(document.querySelector('#big-answer').textContent));
    assert.equal(await page.textContent('#big-answer'), '12,345,678 KOIN exist right now.');
    await page.click('[data-question="fund-koin"]');
    await page.waitForFunction(() => /Koinos Fund holds 12,345,678 KOIN/.test(document.querySelector('#big-answer').textContent));
    await page.click('[data-question="vhp-supply"]');
    await page.waitForFunction(() => /12,345,678 VHP exist/.test(document.querySelector('#big-answer').textContent));
    assert.equal(node.calls.filter((c) => c.method === 'chain.read_contract').length, 3);
    assert.deepEqual(seen.errors, []);
    await page.close();
    const down = await browser.newPage();
    await pretendNode(down, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await down.goto(base);
    await down.click('[data-question="koin-supply"]');
    await down.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#big-answer').textContent), null, { timeout: 60_000 });
    await down.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(`${base}?address=${KOIN}&fn=total_supply`);
    await page.waitForSelector('#result:not([hidden])');
    await page.click('#ask');
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#ask-status').textContent), null, { timeout: 60_000 });
    assert.ok(await page.locator('#answer-box').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
