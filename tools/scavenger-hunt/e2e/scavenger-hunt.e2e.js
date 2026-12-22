// The Chain scavenger hunt page in a real browser (Chromium), with a fake clock and a pretend node in the real block
// layout: never mainnet. Run it with:  npm run test:scavenger-hunt  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { DAY_MS, makeHunt, weekOf } from '../src/scavenger-hunt.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KEY = 'koinos-tools.scavenger-hunt.v1';
const NOW = Date.parse('2026-12-09T09:00:00Z');
const WEEK = weekOf(NOW);
const HEAD = 45_000_000;
const tokenList = JSON.parse(readFileSync(new URL('token-list/mainnet.json', `file://${SITE}`), 'utf8'));
const known = JSON.parse(readFileSync(new URL('known-contracts/mainnet.json', `file://${SITE}`), 'utf8'));

const hex = (h) => createHash('sha256').update(`block ${h}`).digest('hex');
const idOf = (h) => `0x1220${hex(h)}`;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const signerOf = (h) => `1${[...hex(h).slice(0, 33)].map((c) => BASE58[parseInt(c, 16) + 20]).join('')}`;
const timeOf = (h) => Date.parse('2021-11-01T00:00:00Z') + h * 3000;
const txsOf = (h) => h % 7;

const answers = {
  'chain.get_head_info': { head_topology: { height: String(HEAD), id: idOf(HEAD), previous: idOf(HEAD - 1) }, head_block_time: String(timeOf(HEAD)), last_irreversible_block: String(HEAD - 60) },
  'block_store.get_blocks_by_height': ({ head_block_id, ancestor_start_height: h }) => {
    if (head_block_id !== idOf(HEAD) || h > HEAD || h < 1) throw new Error('no such block');
    return { block_items: [{ block_id: idOf(h), block_height: String(h), block: { id: idOf(h), header: { height: String(h), timestamp: String(timeOf(h)), previous: idOf(h - 1), signer: signerOf(h) }, transactions: Array.from({ length: txsOf(h) }, () => ({ id: '0x1220' })) } }] };
  },
};

function rightAnswer(clue) {
  if (clue.kind !== 'block') return clue.answer;
  const h = clue.height;
  return { txs: String(txsOf(h)), day: new Date(timeOf(h)).toISOString().slice(0, 10), signer: signerOf(h).slice(0, 6), 'id-end': idOf(h).slice(-4) }[clue.ask];
}

test('scavenger-hunt page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/scavenger-hunt/`;
  const hunt = makeHunt({ week: WEEK, tokenList, known });

  await t.test('the week\'s ten clues: a wrong answer, then all ten found, the badge, kept on reload, a new week', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.clock.setFixedTime(NOW);
    await page.goto(base);
    await page.waitForFunction(() => document.querySelectorAll('#clues .hunt-clue').length === 10);
    assert.match(await page.textContent('#week'), /Monday 2026-12-07/);
    assert.match(await page.textContent('#status'), /0 of 10 found/);
    for (const clue of hunt) assert.equal(await page.textContent(`[data-clue="${clue.n}"] .hunt-text`), clue.text);
    // links go to this site's tools, in a new tab
    for (const a of await page.locator('#clues a').all()) {
      assert.equal(await a.getAttribute('target'), '_blank');
      assert.match(await a.getAttribute('href'), /^\.\.\/[a-z-]+\//);
    }

    // one clue is open at a time; opening another shuts it
    const openOnes = () => page.locator('.hunt-clue:not(.is-shut)').evaluateAll((ls) => ls.map((l) => Number(l.dataset.clue)));
    assert.deepEqual(await openOnes(), [1]);
    assert.deepEqual(node.calls, [], 'the clues open without waiting for a node');
    const first = hunt.find((c) => c.kind === 'block');
    const box = page.locator(`[data-clue="${first.n}"]`);
    if (first.n !== 1) await box.locator('.hunt-open').click();
    assert.deepEqual(await openOnes(), [first.n]);
    await box.locator('.hunt-check').click();
    assert.match(await box.locator('.hunt-say').textContent(), /Type an answer first/);
    await box.locator('input').fill('definitely wrong');
    await box.locator('input').press('Enter');
    await page.waitForFunction((n) => /Not quite/.test(document.querySelector(`[data-clue="${n}"] .hunt-say`).textContent), first.n);
    assert.equal(await page.locator('.hunt-clue.is-found').count(), 0);
    // a second miss gives a hint; the block itself can be read right here
    await box.locator('input').press('Enter');
    await page.waitForFunction((n) => /Hint: the answer is \d+ character/.test(document.querySelector(`[data-clue="${n}"] .hunt-say`).textContent), first.n);
    await box.locator('.hunt-look').click();
    await page.waitForFunction(([n, h]) => document.querySelector(`[data-clue="${n}"] .hunt-block`)?.textContent.includes(h), [first.n, idOf(first.height)]);

    for (const [i, clue] of hunt.entries()) {
      const c = page.locator(`[data-clue="${clue.n}"]`);
      if (await c.locator('.hunt-open').getAttribute('aria-expanded') === 'false') await c.locator('.hunt-open').click();
      await c.locator('input').fill(` ${rightAnswer(clue).toUpperCase()} `);
      await c.locator('.hunt-check').click();
      await page.waitForFunction((n) => document.querySelector(`[data-clue="${n}"]`)?.classList.contains('is-found'), clue.n);
      if (i === 0) assert.match(await page.textContent('#final'), /1 of 10 found/);
    }
    await page.waitForSelector('#end:not([hidden])');
    assert.match(await page.textContent('#final'), /All ten found/);
    const share = await page.textContent('#share');
    assert.equal(share, 'Chain scavenger hunt, week of 2026-12-07: 10/10 🏅\n🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩\nhttps://koinos-tools.pages.dev/scavenger-hunt/');
    assert.match(await page.textContent('#badges'), /🏅/);
    // each block was read once, and only blocks and the head were read
    const blockReads = node.calls.filter((c) => c.method === 'block_store.get_blocks_by_height').map((c) => c.params.ancestor_start_height);
    assert.deepEqual([...new Set(blockReads)].sort(), hunt.filter((c) => c.kind === 'block').map((c) => c.height).sort());
    assert.equal(blockReads.length, 4);
    for (const call of node.calls) assert.ok(['chain.get_head_info', 'block_store.get_blocks_by_height'].includes(call.method), call.method);

    // reload: everything found comes back from this browser
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#clues .hunt-clue.is-found').length === 10);
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    assert.deepEqual(saved, { week: WEEK, solved: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], badges: [WEEK] });
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);

    // next Monday: new clues, nothing found yet, the badge stays
    const next = await context.newPage();
    await pretendNode(next, { site, answers });
    await next.clock.setFixedTime(NOW + 7 * DAY_MS);
    await next.goto(base);
    await next.waitForFunction(() => document.querySelectorAll('#clues .hunt-clue').length === 10);
    assert.match(await next.textContent('#week'), /Monday 2026-12-14/);
    assert.equal(await next.locator('.hunt-clue.is-found').count(), 0);
    assert.notEqual(await next.textContent('[data-clue="1"] .hunt-text'), hunt[0].text);
    assert.match(await next.textContent('#badges'), /🏅/);
    await context.close();
  });

  await t.test('broken saved data starts fresh; a node that is down only stops the block clues', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    await page.addInitScript((k) => localStorage.setItem(k, '{not json'), KEY);
    // the head answers once, then the node goes quiet for block reads
    await pretendNode(page, { site, answers: { ...answers, 'block_store.get_blocks_by_height': () => { throw new Error('busy'); } } });
    await page.clock.setFixedTime(NOW);
    await page.goto(base);
    await page.waitForFunction(() => document.querySelectorAll('#clues .hunt-clue').length === 10);
    assert.equal(await page.locator('.hunt-clue.is-found').count(), 0);
    const block = hunt.find((c) => c.kind === 'block');
    const b = page.locator(`[data-clue="${block.n}"]`);
    if (block.n !== 1) await b.locator('.hunt-open').click();
    await b.locator('input').fill(rightAnswer(block));
    await b.locator('.hunt-check').click();
    await page.waitForFunction((n) => /did not load/.test(document.querySelector(`[data-clue="${n}"] .hunt-say`).textContent), block.n, { timeout: 120_000 });
    assert.ok(await b.locator('.hunt-check').isEnabled());
    const word = hunt.find((c) => c.kind === 'knowledge');
    const w = page.locator(`[data-clue="${word.n}"]`);
    await w.locator('.hunt-open').click();
    await w.locator('input').fill(word.answer);
    await w.locator('.hunt-check').click();
    await page.waitForSelector(`[data-clue="${word.n}"].is-found`);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('a list that does not load: one plain message; no node at all: the clues still open', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await pretendNode(page, { site, answers });
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ status: 404, body: 'gone' }));
    await page.clock.setFixedTime(NOW);
    await page.goto(base);
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#clues .hunt-clue').count(), 0);
    await context.close();

    const ctx2 = await browser.newContext();
    const p2 = await ctx2.newPage();
    await pretendNode(p2, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await p2.clock.setFixedTime(NOW);
    await p2.goto(base);
    await p2.waitForFunction(() => document.querySelectorAll('#clues .hunt-clue').length === 10);
    const n = hunt.find((c) => c.kind === 'block').n;
    if (n !== 1) await p2.click(`[data-clue="${n}"] .hunt-open`);
    await p2.click(`[data-clue="${n}"] .hunt-look`);
    await p2.waitForFunction((k) => /did not load/.test(document.querySelector(`[data-clue="${k}"] .hunt-say`).textContent), n, { timeout: 120_000 });
    await ctx2.close();
  });
});
