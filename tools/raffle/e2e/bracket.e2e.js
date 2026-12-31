// The bracket maker on the raffle page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:bracket-maker  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { seedPlayers } from '../src/bracket.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const PLAYERS = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay'];
const idAt = (h) => `0x1220${Number(h).toString(16).padStart(64, '0')}`;
const BLOCKS = [1060, 1061, 1062, 1063, 1064].map(idAt);

test('bracket maker on the raffle page', { timeout: 5 * 60_000 }, async (t) => {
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
        return { block_id: idAt(h), block_height: String(h), block: { header: { timestamp: '1765000000000' } } };
      }),
    }),
  };
  const context = await browser.newContext();
  const { seeds } = await seedPlayers(PLAYERS, BLOCKS);
  let share;

  await t.test('organizer: lock, wait for final blocks, seeded bracket with byes for the top seeds, tick to a champion', async () => {
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.goto(base);
    assert.ok(await page.locator('#bracket').isHidden(), 'the raffle shows first');
    await page.click('[data-mode="bracket"]');
    assert.ok(await page.locator('section.app-card').isHidden());
    assert.match(page.url(), /mode=bracket/);
    await page.fill('#bracket-players', 'Ana');
    await page.click('#bracket-lock');
    await page.waitForFunction(() => /at least 2/.test(document.querySelector('#bracket-lock-status').textContent));
    await page.fill('#bracket-players', PLAYERS.join('\n'));
    await page.click('#bracket-lock');
    await page.waitForSelector('#bracket-lock-box:not([hidden])');
    const message = await page.textContent('#bracket-message');
    assert.match(message, /^Bracket for 6 players/);
    assert.match(message, /Fingerprint: [0-9a-f]{64}\nStart block: 1060\n/);
    await page.click('#bracket-make');
    await page.waitForFunction(() => /Not yet: the 5 blocks from block 1060/.test(document.querySelector('#bracket-status').textContent));
    assert.ok(await page.locator('#bracket-view').isHidden());
    lib = 1100;
    await page.click('#bracket-make');
    await page.waitForSelector('#bracket-view:not([hidden])');
    const heads = await page.$$eval('.bracket-round h3', (hs) => hs.map((h) => h.textContent));
    assert.deepEqual(heads, ['Quarter-finals', 'Semi-finals', 'Final']);
    // Seeds 1 and 2 have byes: they already wait in the semi-finals.
    const semis = await page.$$eval('.bracket-round:nth-child(2) .bracket-match', (ms) => ms.map((m) => m.textContent));
    assert.ok(semis[0].includes(seeds[0]) && semis[1].includes(seeds[1]), 'top seeds through on byes');
    // Play every match, round by round: the first player listed wins.
    for (let r = 1; r <= 3; r += 1) {
      const matches = page.locator(`.bracket-round:nth-child(${r}) .bracket-match`);
      for (let i = 0; i < await matches.count(); i += 1) {
        const m = matches.nth(i);
        if ((await m.locator('button').count()) === 2 && !(await m.locator('.won').count())) await m.locator('button').first().click();
      }
    }
    await page.waitForSelector('#bracket-champion:not([hidden])');
    assert.match(await page.textContent('#bracket-champion'), /^🏆 Champion: /);
    share = await page.textContent('#bracket-link');
    assert.match(share, /^http:\/\/127\.0\.0\.1:\d+\/raffle\/\?bracket=1#bracket=[A-Za-z0-9_-]+$/);
    // Taking back a first-round tick clears what came from it.
    await page.click('.bracket-round:nth-child(1) .bracket-match button.won');
    assert.ok(await page.locator('#bracket-champion').isHidden());
    await page.reload();
    await page.waitForFunction(() => /Your last bracket: 6 players, start block 1060/.test(document.querySelector('#bracket-lock-status').textContent));
    assert.deepEqual(new Set(node.calls.map((c) => c.method)), new Set(['chain.get_head_info', 'block_store.get_blocks_by_height']));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('the share link shows the same seeding and ticks; a damaged link says so', async () => {
    const page = await context.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers });
    await page.goto(share);
    await page.waitForSelector('#bracket-champion:not([hidden])');
    assert.ok(await page.locator('#bracket-organizer').isHidden());
    assert.match(await page.textContent('#bracket-status'), /Seeded from blocks 1060 to 1064.*Block 1060 was made on .* \(your time\)/);
    const firstRound = await page.$$eval('.bracket-round:nth-child(1) .bracket-match', (ms) => ms.map((m) => m.textContent));
    assert.equal(firstRound.length, 4);
    await page.goto(`${base}?bracket=1#bracket=not!a!link`);
    await page.reload();
    await page.waitForFunction(() => /damaged/.test(document.querySelector('#bracket-status').textContent));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
