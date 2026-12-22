// The Word of the block page in a real browser (Chromium), with a fake clock and a pretend node in the real block
// layout: never mainnet. Run it with:  npm run test:word-of-the-block  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { ANSWERS, DAY_MS, answerFor, dayOf } from '../src/word-of-the-block.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KEY = 'koinos-tools.word-of-the-block.v1';
const NOW = Date.parse('2026-12-09T09:00:00Z');
const DAY = dayOf(NOW);
const T0 = DAY * DAY_MS - 50_000 * 3000 + 1500; // block h at T0 + 3 s * h
const idOf = (h) => `0x1220${createHash('sha256').update(`block ${h}`).digest('hex')}`;

function chain({ head = 50_000 + Math.floor((NOW - DAY * DAY_MS) / 3000), libBehind = 60 } = {}) {
  const time = (h) => T0 + h * 3000;
  return {
    time,
    seedHeight: 49_999,
    answers: {
      'chain.get_head_info': { head_topology: { height: String(head), id: idOf(head), previous: idOf(head - 1) }, head_block_time: String(time(head)), last_irreversible_block: String(head - libBehind) },
      'block_store.get_blocks_by_height': ({ head_block_id, ancestor_start_height: h }) => {
        if (head_block_id !== idOf(head) || h > head || h < 1) throw new Error('no such block');
        return { block_items: [{ block_id: idOf(h), block_height: String(h), block: { id: idOf(h), header: { height: String(h), timestamp: String(time(h)), previous: idOf(h - 1) } } }] };
      },
    },
  };
}

test('word-of-the-block page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/word-of-the-block/`;
  const c = chain();
  const answer = await answerFor(idOf(c.seedHeight));
  const wrong = ANSWERS.filter((w) => w !== answer);

  await t.test('today\'s word from the last block of yesterday: a miss, a win, the squares, the streak, kept on reload', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: c.answers });
    await page.clock.setFixedTime(NOW);
    await page.goto(base);
    await page.waitForFunction(() => /Guess 1 of 6/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#proof'), new RegExp(`block 49,999 \\(${idOf(c.seedHeight)}\\), the last block of 2026-12-08`));
    await page.keyboard.type('xyz');
    await page.keyboard.press('Enter');
    assert.match(await page.textContent('#status'), /Five letters/);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Backspace');
    // the letter keys on the page, as on a phone
    for (const l of wrong[0]) await page.click(`#keys [data-key="${l}"]`);
    await page.click('#keys [data-key="Enter"]');
    assert.match(await page.textContent('#status'), /Guess 2 of 6/);
    assert.equal(await page.locator('#board .word-row').first().locator('.word-cell.is-right, .word-cell.is-near, .word-cell.is-no').count(), 5);
    assert.match(await page.getAttribute(`#keys [data-key="${wrong[0][0]}"]`, 'class'), /is-(right|near|no)/);
    await page.keyboard.type(answer.toUpperCase());
    await page.keyboard.press('Enter');
    await page.waitForSelector('#end:not([hidden])');
    assert.match(await page.textContent('#final'), new RegExp(`got it in 2! The word was ${answer.toUpperCase()}`));
    const share = await page.textContent('#share');
    assert.match(share, /^Word of the block 2026-12-09: 2\/6\n/);
    assert.doesNotMatch(share.split('\n').slice(1, -1).join(''), /[a-z]/i);
    assert.equal(await page.textContent('#streak'), '🔥 Streak: 1 day · best 1');
    assert.ok(await page.locator('#keys').isHidden());
    // reload: the finished game and streak come back from this browser
    await page.reload();
    await page.waitForSelector('#end:not([hidden])');
    assert.equal(await page.locator('#board .word-cell.is-right').count(), 5);
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    assert.equal(saved.streak, 1);
    for (const call of node.calls) assert.ok(['chain.get_head_info', 'block_store.get_blocks_by_height'].includes(call.method), call.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('the first guess can be typed while the word is still on its way; Enter waits for it', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    let open;
    const gate = new Promise((r) => { open = r; });
    const slow = Object.fromEntries(Object.entries(c.answers).map(([k, a]) => [k, async (...args) => { await gate; return typeof a === 'function' ? a(...args) : a; }]));
    await pretendNode(page, { site, answers: slow });
    await page.clock.setFixedTime(NOW);
    await page.goto(base);
    await page.waitForSelector('#keys button');
    assert.match(await page.textContent('#status'), /on its way/);
    await page.keyboard.type(wrong[1]);
    await page.keyboard.press('Enter');
    assert.match(await page.textContent('#status'), new RegExp(`${wrong[1].toUpperCase()} is in`));
    await page.keyboard.press('Backspace'); // already in: nothing changes
    assert.equal(await page.locator('#board .is-right, #board .is-near, #board .is-no').count(), 0);
    open();
    await page.waitForFunction(() => /Guess 2 of 6/.test(document.querySelector('#status').textContent));
    assert.equal((await page.locator('#board .word-row').first().locator('.word-cell').allTextContents()).join('').toLowerCase(), wrong[1]);
    await context.close();
  });

  await t.test('just after midnight the word is still being locked; no node answers: one plain message', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const early = chain({ head: 50_010, libBehind: 60 });
    await pretendNode(page, { site, answers: early.answers });
    await page.clock.setFixedTime(DAY * DAY_MS + 30_000);
    await page.goto(base);
    await page.waitForFunction(() => /being locked/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#keys').isHidden());
    await context.close();

    const ctx2 = await browser.newContext();
    const p2 = await ctx2.newPage();
    await pretendNode(p2, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await p2.clock.setFixedTime(NOW);
    await p2.goto(base);
    await p2.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent), null, { timeout: 120_000 });
    await ctx2.close();
  });
});
