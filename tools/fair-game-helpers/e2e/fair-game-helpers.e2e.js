// The Fair game helpers page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:fair-game-helpers  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const READS = ['chain.get_head_info', 'block_store.get_blocks_by_height'];
const BLOCK = `0x1220${'cd'.repeat(32)}`;

test('fair-game-helpers page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/fair-game-helpers/`;

  await t.test('secret move: lock, copy the reveal, check it; a changed move fails; nothing is read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    assert.ok(await page.locator('#fair-dice').isHidden(), 'one job at a time');
    await page.click('[data-show="secret-moves"]');
    await page.fill('#move', 'rock');
    await page.click('#lock');
    await page.waitForSelector('#locked:not([hidden])');
    assert.match(await page.textContent('#fingerprint'), /^[0-9a-f]{64}$/);
    const reveal = await page.textContent('#reveal');
    assert.match(reveal, /^fingerprint: [0-9a-f]{64}\nmove: rock\ncode: [0-9a-f]{64}$/);
    await page.fill('#check-text', reveal);
    await page.click('#check-move');
    await page.waitForFunction(() => /Fair: the move "rock"/.test(document.querySelector('#move-status').textContent));
    await page.fill('#check-text', reveal.replace('move: rock', 'move: paper'));
    await page.click('#check-move');
    await page.waitForFunction(() => /Does not match/.test(document.querySelector('#move-status').textContent));
    await page.fill('#move', '');
    await page.click('#lock');
    await page.waitForFunction(() => /move is empty/.test(document.querySelector('#move-status').textContent));
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('fair dice: pick a future block, wait for it, then roll the same dice as the library', async () => {
    const { rollDice } = await import('../src/fair-game-helpers.js');
    const page = await browser.newPage();
    const seen = watchPage(page);
    let lib = 100;
    const node = await pretendNode(page, { site, answers: {
      'chain.get_head_info': () => ({ head_topology: { height: '1000', id: '0x1220aa' }, last_irreversible_block: String(lib) }),
      'block_store.get_blocks_by_height': (p) => ({ block_items: [{ block_id: BLOCK, block_height: p.ancestor_start_height }] }),
    } });
    await page.goto(base);
    await page.click('[data-show="fair-dice"]');
    await page.click('#future');
    await page.waitForFunction(() => document.querySelector('#height').value === '1020');
    await page.click('#check');
    await page.waitForFunction(() => /not done yet: 920 blocks to go/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#result').isHidden());
    lib = 1100;
    await page.fill('#label', 'round 1');
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    const want = (await rollDice(BLOCK, { sides: 6, count: 2, label: 'round 1' })).join(' · ');
    assert.match(await page.textContent('#result'), new RegExp(want.replace(/[·]/g, '.')));
    assert.match(await page.textContent('#result'), /Block id: 0x1220cd/);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    // bad dice: refused before any read
    const before = node.calls.length;
    await page.fill('#sides', '1');
    await page.click('#check');
    await page.waitForFunction(() => /2 to/.test(document.querySelector('#status').textContent));
    assert.equal(node.calls.length, before);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('game night: teams from a block a minute ahead; it waits by itself; the shared link shows the same teams', async () => {
    const { makeTeams } = await import('../src/game-night.js');
    let lib = 100;
    const answers = {
      'chain.get_head_info': () => ({ head_topology: { height: '1000', id: '0x1220aa' }, last_irreversible_block: String(lib) }),
      'block_store.get_blocks_by_height': (p) => ({ block_items: [{ block_id: BLOCK, block_height: p.ancestor_start_height }] }),
    };
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.goto(base);
    await page.selectOption('#night-kind', 'teams');
    assert.ok(await page.locator('#night-names').isVisible());
    await page.fill('#night-game', 'Friday');
    await page.fill('#night-names', 'Sam\nLee\n<b>Ana</b>\nJo\nMo');
    await page.click('#night-start');
    await page.waitForFunction(() => /Waiting for block 1,020 to be final: 920 blocks to go/.test(document.querySelector('#night-status').textContent));
    const link = await page.textContent('#night-link');
    assert.match(link, /\?night=teams&block=1020&game=Friday&names=Sam%0ALee/);
    lib = 1100;
    await page.waitForSelector('#night-result:not([hidden])', { timeout: 30_000 }); // checks again by itself
    const want = (await makeTeams(BLOCK, ['Sam', 'Lee', '<b>Ana</b>', 'Jo', 'Mo'], 2, 'Friday')).map((t, i) => `Team ${i + 1}: ${t.join(', ')}`);
    assert.deepEqual(await page.locator('#night-answer p').allTextContents(), want);
    assert.equal(await page.locator('#night-answer b').count(), 0, 'names are text');
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    await page.close();
    // a friend opens the link: same teams, nothing to type
    const friend = await browser.newPage();
    const friendSeen = watchPage(friend);
    await pretendNode(friend, { site, answers });
    await friend.goto(link.replace('https://koinos-tools.pages.dev', site).replace(/^https?:\/\/[^/]+/, site));
    await friend.waitForSelector('#night-result:not([hidden])');
    assert.deepEqual(await friend.locator('#night-answer p').allTextContents(), want);
    // a coin needs no names; too few names are refused before any read
    await friend.selectOption('#night-kind', 'turns');
    await friend.fill('#night-names', 'Sam');
    await friend.click('#night-start');
    await friend.waitForFunction(() => /at least two names/.test(document.querySelector('#night-status').textContent));
    assert.deepEqual([...seen.errors, ...friendSeen.errors], []);
    await friend.close();
  });

  await t.test('no node answers: one plain message', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await page.goto(`${base}?block=120`);
    await page.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#result').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

});
