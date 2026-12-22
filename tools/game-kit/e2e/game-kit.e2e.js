// The Game kit page in a real browser (Chromium), against a pretend node giving answers in the contract's real
// layout: never mainnet. Not part of "npm test". Run it with:  npm run test:game-kit  (also runs the chain test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { base58Decode, bytesField, bytesToBase64url, concatBytes, uint64Field } from '../../kit/src/chain-read.js';
import { setupBlocks, setupFields } from '../../kit/testing/setup-proof.js';
import { ENTRY } from '../src/abi.js';
import { TEMPLATE_SHA256, weekBoard } from '../src/game-kit.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const G = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir'; // real address shapes, only as text
const O = '17Ufp79MpoKSppwg6aieg119jQdTSnCgPY';
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const B = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
const WASM = readFileSync(new URL('../contract/build/game-kit.wasm', import.meta.url));
const READS = ['chain.get_head_info', 'block_store.get_blocks_by_height', 'chain.invoke_system_call', 'chain.read_contract'];
const DAY = 86_400_000;
const TODAY = 20431;

const str = (n, s) => bytesField(n, new TextEncoder().encode(s));
const ab = (a) => base58Decode(a);
const entry = (p, score, at) => bytesField(2, concatBytes(bytesField(1, ab(p)), uint64Field(2, score), uint64Field(3, at)));

function answers({ code = TEMPLATE_SHA256, name = 'Bakery dash', player, board, setup = {} } = {}) {
  const hash = Uint8Array.from([0x12, 0x20, ...Buffer.from(code, 'hex')]);
  const meta = concatBytes(bytesField(1, hash), uint64Field(3, 1), uint64Field(4, 1), uint64Field(5, 1));
  const reads = {
    [ENTRY.get_settings]: concatBytes(str(1, name), bytesField(2, ab(O)), str(4, 'koinos-tools-game-kit/2'), uint64Field(6, 42), setupFields()),
    [ENTRY.get_player]: player ?? new Uint8Array(),
    [ENTRY.get_board]: board ?? new Uint8Array(),
    [ENTRY.get_badges]: concatBytes(
      bytesField(1, concatBytes(uint64Field(1, 1), str(2, '3-day streak'))),
      bytesField(1, concatBytes(uint64Field(1, 5), str(2, '<b>Baker</b>'))),
    ),
  };
  return {
    'chain.get_head_info': { head_topology: { height: '100', id: '0x01' }, head_block_time: String(TODAY * DAY + 5000) },
    'block_store.get_blocks_by_height': setupBlocks(G, ENTRY.initialize, { bytecode: WASM, ...setup }),
    'chain.invoke_system_call': { value: bytesToBase64url(bytesField(1, meta)) },
    'chain.read_contract': (p) => ({ result: bytesToBase64url(reads[p.entry_point] ?? new Uint8Array()) }),
  };
}

test('game-kit page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/game-kit/`;

  await t.test('a game, its top 10 and a player\'s streak and badges, read calls only, all as text', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const player = concatBytes(uint64Field(1, 9), uint64Field(2, 5), uint64Field(3, 6), uint64Field(4, TODAY - 1), uint64Field(5, TODAY - 20), uint64Field(6, (1n << 1n) | (1n << 5n)));
    const board = concatBytes(uint64Field(1, 2900), entry(B, 420, TODAY * DAY), entry(ME, 300, TODAY * DAY - 1000));
    const node = await pretendNode(page, { site, answers: answers({ name: 'Bakery <dash>', player, board }) });
    await page.goto(base);
    assert.equal(await page.inputValue('#board'), String(weekBoard(Date.now())));
    // the example game first: three days in a row earn the badge, with no node asked
    for (let day = 1; day <= 3; day += 1) {
      await page.click('#practice-check');
      if (day < 3) await page.click('#practice-sleep');
    }
    assert.match(await page.textContent('#practice-says'), /earned the 3-day badge/);
    assert.equal(await page.locator('#practice-badges .won').count(), 1);
    await page.click('#practice-score');
    assert.equal(await page.locator('#practice-board .me').count(), 1);
    assert.equal(node.calls.length, 0);
    await page.fill('#game', G);
    await page.fill('#address', ME);
    await page.fill('#board', '2900');
    await page.click('#check');
    await page.waitForSelector('#board-box:not([hidden])');
    const text = await page.textContent('#result');
    assert.match(text, /Bakery <dash>/);
    assert.match(text, /5 days/);
    assert.match(text, /keep the 5-day streak going/);
    assert.match(text, /2 more days in a row for the 7-day badge/);
    assert.match(text, /3-day streak, <b>Baker<\/b>/);
    assert.match(text, /just for fun/);
    assert.equal(await page.locator('#result b').count(), 0, 'chain text is never HTML');
    const rows = await page.locator('#board-list li').allTextContents();
    assert.equal(rows.length, 2);
    assert.match(rows[0], /420/);
    assert.match(rows[1], /\(you\).*300/);
    assert.match(await page.textContent('#board-title'), /Top 10 on board 2900/);
    for (const c of node.calls) assert.ok(READS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('links open a game; an empty board and a new player say so', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: answers() });
    await page.goto(`${base}?game=${G}&address=${ME}&board=7`);
    await page.waitForSelector('#board-box:not([hidden])');
    assert.match(await page.textContent('#board-list'), /No scores on this board yet/);
    assert.match(await page.textContent('#result'), /Never checked in here/);
    await page.close();
  });

  await t.test('not a game kit build, a bad board, no node: plain messages, nothing shown', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: answers({ code: 'ab'.repeat(32) }) });
    await page.goto(`${base}?game=${G}`);
    await page.waitForFunction(() => /not a game kit build/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#board-box').isHidden());
    await page.fill('#board', '1.5');
    await page.click('#check');
    assert.match(await page.textContent('#status'), /Board: a whole number/);
    await page.close();
    const unclean = await browser.newPage();
    await pretendNode(unclean, { site, answers: answers({ setup: { reverted: true } }) });
    await unclean.goto(`${base}?game=${G}`);
    await unclean.waitForFunction(() => /set-up transaction was reverted\. Don't trust this game/.test(document.querySelector('#status').textContent));
    assert.ok(await unclean.locator('#board-box').isHidden());
    await unclean.close();
    const down = await browser.newPage();
    await pretendNode(down, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await down.goto(`${base}?game=${G}`);
    await down.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.ok(await down.locator('#result').isHidden());
    await down.close();
  });
});
