// The Secret Santa draw on the raffle page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:secret-santa  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { drawSanta } from '../src/santa.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const NAMES = ['Ana', 'Ben', 'Cleo', 'Dev'];
const idAt = (h) => `0x1220${Number(h).toString(16).padStart(64, '0')}`;

test('secret santa on the raffle page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/raffle/`;
  let lib = 100;
  const answers = {
    'chain.get_head_info': () => ({ head_topology: { height: '1000', id: idAt(1000) }, last_irreversible_block: String(lib), head_block_time: '1765000000000' }),
    'block_store.get_blocks_by_height': (p) => ({
      block_items: Array.from({ length: Number(p.num_blocks) }, (_, i) => {
        const h = Number(p.ancestor_start_height) + i;
        return { block_id: idAt(h), block_height: String(h), block: { header: { timestamp: String(1765000000000 + (h - 1000) * 3000) } } };
      }),
    }),
  };
  const context = await browser.newContext();
  let links;
  let check;
  let stored;

  await t.test('organizer: lock, post the message, wait for final blocks, then one link per person', async () => {
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.goto(base);
    assert.ok(await page.locator('#santa').isHidden(), 'the raffle shows first');
    await page.click('[data-mode="santa"]');
    assert.ok(await page.locator('section.app-card').isHidden());
    assert.match(page.url(), /mode=santa/);
    await page.fill('#santa-names', 'Ana\nBen');
    await page.click('#santa-lock');
    await page.waitForFunction(() => /at least 3/.test(document.querySelector('#santa-lock-status').textContent));
    await page.fill('#santa-names', NAMES.join('\n'));
    await page.click('#santa-lock');
    await page.waitForSelector('#santa-lock-box:not([hidden])');
    const message = await page.textContent('#santa-message');
    assert.match(message, /^Secret Santa for 4 people/);
    assert.match(message, /Fingerprint: [0-9a-f]{64}\nStart block: 1060\n/);
    for (const n of NAMES) assert.ok(!message.includes(n), 'the message names nobody');
    await page.click('#santa-draw');
    await page.waitForFunction(() => /Not yet: the 5 blocks from block 1060/.test(document.querySelector('#santa-draw-status').textContent));
    assert.ok(await page.locator('#santa-links-box').isHidden());
    lib = 1100;
    await page.click('#santa-draw');
    await page.waitForFunction(() => /Send each person their own link/.test(document.querySelector('#santa-draw-status').textContent));
    links = await page.$$eval('#santa-links button[data-copy-text]', (bs) => bs.map((b) => b.dataset.copyText));
    assert.equal(links.length, 4);
    for (const l of links) assert.match(l, /^http:\/\/127\.0\.0\.1:\d+\/raffle\/\?santa=1#santa=[A-Za-z0-9_-]+$/);
    check = await page.textContent('#santa-check-link');
    assert.match(check, /#santa-check=/);
    stored = JSON.parse(await page.evaluate(() => localStorage.getItem('koinos-tools.secret-santa.v1')));
    assert.deepEqual(new Set(node.calls.map((c) => c.method)), new Set(['chain.get_head_info', 'block_store.get_blocks_by_height']));
    // coming back later shows the same lock
    await page.reload();
    await page.waitForFunction(() => /Your last Secret Santa: 4 names, start block 1060/.test(document.querySelector('#santa-lock-status').textContent));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  const blockIds = [1060, 1061, 1062, 1063, 1064].map(idAt);

  await t.test('each person link shows only their own match, the same as the library draws', async () => {
    const expected = await drawSanta({ names: NAMES, secret: stored.secret, fingerprint: stored.fingerprint, blockIds });
    const got = [];
    for (const link of links) {
      const page = await context.newPage();
      const seen = watchPage(page);
      const node = await pretendNode(page, { site, answers });
      await page.goto(link);
      await page.waitForSelector('#santa-person:not([hidden])');
      const from = await page.textContent('#santa-you');
      const to = await page.textContent('#santa-to');
      got.push({ from, to });
      assert.ok(await page.locator('#santa-organizer').isHidden());
      assert.match(await page.textContent('#santa-person-status'), new RegExp(`fingerprint ${stored.fingerprint} and start block 1060`));
      await page.waitForFunction(() => /Block 1060 was made on .*2025.* \(your time\)\. .*posted later than that, ask for a new draw/.test(document.querySelector('#santa-person-status').textContent));
      assert.deepEqual(node.calls.map((c) => c.method), ['chain.get_head_info', 'block_store.get_blocks_by_height'], 'it only looks up the blocks');
      assert.deepEqual(seen.errors, []);
      await page.close();
    }
    got.sort((a, b) => (a.from < b.from ? -1 : 1));
    assert.deepEqual(got, expected.pairs);
    for (const p of got) assert.notEqual(p.from, p.to);
  });

  await t.test('a person link: blocks that are not final yet are called out; a silent node takes nothing away', async () => {
    for (const [block, words] of [[() => ({ ...answers['chain.get_head_info'](), last_irreversible_block: '1050' }), /does not show the blocks from 1060 as final yet.*may be behind: reload/], [() => { throw new Error('busy'); }, /could not look up when block 1060 was made: reload/]]) {
      const page = await context.newPage();
      await pretendNode(page, { site, answers: { ...answers, 'chain.get_head_info': block } });
      await page.goto(links[0]);
      await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#santa-person-status').textContent), words.source);
      assert.ok((await page.textContent('#santa-to')).length > 0);
      await page.close();
    }
  });

  await t.test('the check link shows every match again from the blocks; a damaged link says so', async () => {
    const page = await context.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers });
    await page.goto(check);
    await page.waitForFunction(() => /Every match, worked out again from blocks 1060 to 1064/.test(document.querySelector('#santa-check-status').textContent));
    assert.match(await page.textContent('#santa-check-status'), /Block 1060 was made on .* \(your time\)/);
    const rows = await page.$$eval('#santa-pairs tr', (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent)));
    const expected = await drawSanta({ names: NAMES, secret: stored.secret, blockIds });
    assert.deepEqual(rows, expected.pairs.map((p) => [p.from, '→', p.to]));
    await page.goto(`${base}?santa=1#santa=not-a-link`);
    await page.reload();
    await page.waitForFunction(() => /damaged/.test(document.querySelector('#santa-person-status').textContent));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
