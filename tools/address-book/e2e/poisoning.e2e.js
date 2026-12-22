// Address poisoning alarm (item 69) on the address book page, in a real browser (Chromium), with a pretend
// mainnet node that answers account history in the real layout. A real look-alike can't be made on a local
// chain (it takes about 10^12 tries), so the history holds crafted look-alike addresses. Never mainnet.
// Part of "npm run test:address-book".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { base58Decode, base58Encode, bytesField, bytesToBase64url, concatBytes, uint64Field } from '../../kit/src/chain-read.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const ME = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC';
const MOM = '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis';
const CHARS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeOf = (real) => {
  const f = real.slice(0, 4) + [...real.slice(4, -4)].map((c, i) => CHARS[(CHARS.indexOf(c) + 1 + i) % CHARS.length]).join('') + real.slice(-4);
  assert.equal(base58Encode(base58Decode(f)), f);
  return f;
};
const FAKE = fakeOf(MOM);

let seq = 50;
function entry(from, to, value) {
  seq -= 1;
  const data = bytesToBase64url(concatBytes(bytesField(1, base58Decode(from)), bytesField(2, base58Decode(to)), uint64Field(3, value)));
  return { seq_num: String(seq), trx: { transaction: { id: `0x1220${String(seq).padStart(64, '0')}`, header: { payer: from }, operations: [] }, receipt: { events: [{ source: KOIN, name: 'koinos.contracts.token.transfer_event', data, impacted: [from, to] }] } } };
}

test('address poisoning alarm on the address book page', { timeout: 3 * 60_000 }, async (t) => {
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
  const answers = (history) => ({
    'chain.get_chain_id': { chain_id: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==' },
    'account_history.get_account_history': ({ address }) => ({ values: address === ME ? history : [] }),
    'chain.read_contract': () => { throw new Error('not needed'); },
  });

  await t.test('a zero transfer from a look-alike of Mom is shown side by side, the middle marked', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: answers([entry(FAKE, ME, 0n), entry(ME, MOM, 250000000n)]) });
    await page.goto(`${site}/address-book/#poisoning`); // the link opens that job
    assert.equal(await page.isVisible('#target'), false);
    await page.fill('#poison-owner', ME);
    await page.click('#poison-scan');
    await page.waitForSelector('#poison-found:not([hidden]) .poison-row');
    assert.match(await page.textContent('#poison-status'), /Found 1 look-alike address in 2 entries \(your whole history\)/);
    const row = await page.textContent('.poison-row');
    assert.match(row, /Fake look-alike/);
    assert.match(row, /the smallest 0 KOIN/);
    assert.match(row, /someone you sent coins to/);
    assert.equal(await page.locator('.poison-row mark').count(), 2);
    assert.equal((await page.locator('.poison-row .poison-addr').first().textContent()), FAKE);
    for (const c of node.calls) assert.ok(['chain.get_chain_id', 'account_history.get_account_history'].includes(c.method), c.method);
    assert.deepEqual(seen.errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await page.close();
  });

  await t.test('a clean history, and a bad address, each get one plain line', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: answers([entry(ME, MOM, 1n)]) });
    await page.goto(`${site}/address-book/`);
    await page.click('#jobs [data-pane="poisoning"]');
    await page.click('#poison-scan');
    assert.match(await page.textContent('#poison-status'), /Paste your own Koinos address/);
    await page.fill('#poison-owner', ME);
    await page.click('#poison-scan');
    await page.waitForFunction(() => /No look-alikes found/.test(document.querySelector('#poison-status').textContent));
    assert.ok(await page.locator('#poison-found').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('from the site search box: the check runs by itself and lists the tools for a wallet', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: { ...answers([entry(MOM, ME, 1n)]), 'chain.invoke_system_call': () => ({}) } });
    await page.goto(`${site}/`);
    await page.fill('.site-search input', ME);
    const first = page.locator('.site-search-results a').first();
    // The search box opens the address's profile; its safety check is this page.
    assert.match(await first.textContent(), /Profile of 1AFMFj…5FeC/);
    assert.match(await first.getAttribute('href'), /wallet-profile\/\?address=/);
    await page.goto(`${site}/address-book/?address=${ME}&check=1#target`);
    await page.waitForFunction(() => /Checked:|Could not/.test(document.querySelector('#status')?.textContent ?? ''), null, { timeout: 60_000 });
    assert.match(await page.textContent('#status'), /Checked:/);
    const links = await page.$$eval('#result-links a', (as) => as.map((a) => [a.textContent, new URL(a.href).pathname.split('/').at(-2), new URL(a.href).searchParams.get('address')]));
    assert.deepEqual(links.map((l) => l[1]), ['wallet-scanner', 'wallet-history', 'portfolio', 'allowances']);
    for (const l of links) assert.equal(l[2], ME);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
