// The Wallet profile page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:wallet-profile  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { addressBytes, base64urlToBytes, bytesField, bytesToBase64url, concatBytes, uint64Field, NETWORKS } from '../../kit/src/chain-read.js';
import { KOIN, TEMPLATES, entryOf } from '../src/wallet-profile.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const OTHER = '1AYz8RCnoafLnifMjJbgNb2aeW5CbZj8Tp';
const STATION = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const READS = new Set(['chain.get_chain_id', 'chain.get_account_rc', 'chain.read_contract', 'chain.invoke_system_call', 'account_history.get_account_history',
  'chain.get_head_info', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id']);

async function answers() {
  const station = TEMPLATES.find((t) => t.id === 'mana-sponsor');
  const stationBytes = Buffer.from(await addressBytes(STATION)).toString('hex');
  const me = await addressBytes(ME);
  const reads = {
    [`${KOIN}:1550980247:${bytesToBase64url(bytesField(1, me))}`]: uint64Field(1, 1_250_000_000n),
    [`${STATION}:${await entryOf('get_station_info')}`]: bytesField(3, me),
  };
  const meta = bytesToBase64url(bytesField(1, concatBytes(bytesField(1, Uint8Array.from([0x12, 0x20, ...Buffer.from(station.sha, 'hex')])), uint64Field(3, 1))));
  return {
    'chain.get_chain_id': { chain_id: NETWORKS.mainnet.chainId },
    'chain.get_head_info': { head_topology: { height: '100', id: '0x01' }, head_block_time: String(Date.now()) },
    'chain.get_account_rc': { rc: '700000000' },
    'chain.invoke_system_call': ({ args }) => (Buffer.from(base64urlToBytes(args).subarray(2)).toString('hex') === stationBytes ? { value: meta } : {}),
    'chain.read_contract': (p) => {
      const r = reads[`${p.contract_id}:${p.entry_point}:${p.args}`] ?? reads[`${p.contract_id}:${p.entry_point}`];
      return { result: r ? bytesToBase64url(r) : '' };
    },
    'account_history.get_account_history': (p) => (p.address !== ME ? { values: [] } : { values: [
      { seq_num: '2', trx: { transaction: { id: `0x1220${'ab'.repeat(32)}`, header: { payer: ME }, operations: [{ call_contract: { contract_id: STATION, entry_point: 1, args: '' } }] }, receipt: {} } },
      { seq_num: '1', block: { header: { height: '90', timestamp: String(Date.now() - 60_000), signer: ME }, receipt: {} } },
    ] }),
    'transaction_store.get_transactions_by_id': { transactions: [] },
    'block_store.get_blocks_by_id': { block_items: [] },
  };
}

test('wallet-profile page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/wallet-profile/`;
  const done = (page) => page.waitForFunction(() => /Done:|Could not/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 90_000 });
  const links = (page) => page.$$eval('.profile-actions a', (as) => as.map((a) => [a.textContent, a.getAttribute('href')]));

  await t.test('someone else\'s wallet: balance, the contract it runs, producer, read-only links; read calls only', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: await answers() });
    await page.goto(`${base}?address=${ME}`);
    await done(page);
    assert.match(await page.textContent('#status'), /Done:/);
    assert.match(await page.textContent('#balance'), /12\.5[\s\S]*KOIN[\s\S]*7[\s\S]*Mana/);
    assert.match(await page.textContent('#contracts'), new RegExp(`Mana Station: ${STATION}`));
    assert.ok(await page.locator('#producer-card').isVisible());
    await page.waitForFunction(() => /Everything together/.test(document.querySelector('#tokens-status').textContent), null, { timeout: 60_000 });
    assert.match(await page.textContent('#tokens-status'), /^Everything together: about 12\.5 KOIN\. The value is in KOIN, with no dollar value for now\. .*paused since December 12\.$/);
    assert.equal(await page.textContent('#headline'), 'This wallet holds 12.5 KOIN, has made blocks and runs 1 contract.');
    assert.match(await page.textContent('#badges'), /Wallet[\s\S]*Block producer[\s\S]*Runs 1 contract/);
    assert.doesNotMatch(await page.textContent('#badges'), /You/);
    assert.match(await page.getAttribute('#share-row button', 'data-copy-text'), new RegExp(`/wallet-profile/\\?address=${ME}$`), 'a link to share');
    assert.match(await page.textContent('#viewer-line'), /Read only/);
    const l = await links(page);
    assert.ok(l.some(([text, href]) => text === 'Open: Mana Station' && href === `../mana-sponsor/?station=${STATION}`));
    assert.ok(l.some(([, href]) => href === `../health-board/?producer=${ME}`));
    assert.ok(l.some(([, href]) => href === `../address-book/?address=${ME}&check=1#target`));
    assert.ok(!l.some(([text]) => /Pay me link|Who may spend|Koinos card/.test(text)), 'no owner buttons');
    for (const c of node.calls) assert.ok(READS.has(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('your own wallet (connected): the page opens on it with buttons that act', async () => {
    const page = await browser.newPage();
    await page.addInitScript((a) => localStorage.setItem('koinos-tools.wallet.koinos', JSON.stringify([a])), ME);
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: await answers() });
    await page.goto(base);
    await done(page);
    assert.equal(await page.inputValue('#address'), ME);
    assert.match(await page.textContent('#badges'), /You/);
    assert.match(await page.textContent('#viewer-line'), /your connected wallet/);
    const l = await links(page);
    for (const text of ['Manage: Mana Station', 'Make a Pay me link', 'Who may spend my tokens', 'My Koinos card to share']) assert.ok(l.some(([x]) => x === text), text);
    // Someone else's wallet from the same browser: read only again.
    await page.fill('#address', OTHER);
    await page.click('#check');
    await done(page);
    assert.match(await page.textContent('#viewer-line'), /not your connected wallet/);
    assert.ok(!(await links(page)).some(([x]) => /Manage|Pay me link/.test(x)));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the search box opens a profile; with a wallet connected it offers My profile', async () => {
    const page = await browser.newPage();
    await page.addInitScript((a) => localStorage.setItem('koinos-tools.wallet.koinos', JSON.stringify([a])), ME);
    await pretendNode(page, { site, answers: await answers() });
    await page.goto(`${site}/portfolio/`);
    await page.waitForSelector('.site-search input');
    await page.focus('.site-search input');
    const mine = page.locator('.site-search-results a', { hasText: 'My profile' });
    assert.match(await mine.getAttribute('href'), new RegExp(`wallet-profile/\\?address=${ME}$`));
    await page.fill('.site-search input', OTHER);
    const first = page.locator('.site-search-results a').first();
    assert.match(await first.textContent(), /Profile of 1AYz8R…j8Tp/);
    await first.click();
    await page.waitForURL(/wallet-profile\/\?address=/);
    await done(page);
    assert.match(await page.textContent('#contracts'), /No Koinos Tools contracts/);
    await page.close();
  });

  await t.test('bad input and no node: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(base);
    await page.fill('#address', 'hello');
    await page.click('#check');
    assert.match(await page.textContent('#status'), /not a Koinos address/);
    await page.goto(`${base}?address=${ME}`);
    await page.waitForFunction(() => /Could not/.test(document.querySelector('#status').textContent), null, { timeout: 90_000 });
    assert.ok(await page.locator('#result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
