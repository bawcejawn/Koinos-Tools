// Producer report cards (item 98) in a real browser (Chromium), against a pretend Koinos mainnet node: 500 blocks
// from three producers (one a Fogata pool from producers.json), each one's VHP, and two weeks of published checks.
// Never touches mainnet. Run it with:  npm run test:producer-cards  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { MAINNET_CHAIN_ID } from '../src/health.js';
import { HISTORY_FORMAT } from '../src/history.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const FOGATA = '1DGNQQimsyBQajzQdWXY96m84YyDC2pUpB'; // a Fogata pool in producers.json
const BIG = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB'; // a plain wallet address, only as text
const QUIET = '17MkpQsacSdEr5GVLhP5AkPwUZBTY1enMd';
const HEAD = 41_700_000;
const E8 = 100_000_000n;
// The newest 500 blocks: FOGATA makes 250, BIG 240, QUIET 10, although QUIET's VHP suggests about 60.
const signerAt = (i) => (i % 50 === 0 ? QUIET : i % 2 === 0 ? BIG : FOGATA);
const VHP = { [BIG]: 2_200n * E8, [FOGATA]: 2_200n * E8, [QUIET]: 600n * E8 };

// The balance_of answer: field 1, a uint64 varint, base64url.
function uint64Answer(v) {
  const bytes = [8];
  let n = v;
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n) b |= 0x80;
    bytes.push(b);
  } while (n);
  return Buffer.from(bytes).toString('base64url');
}
import { base58Encode, base64urlToBytes } from '../../kit/src/chain-read.js';

async function answer(method, params, now) {
  if (method === 'chain.get_chain_id') return { chain_id: MAINNET_CHAIN_ID };
  if (method === 'chain.get_head_info') return { head_topology: { id: '0x1220aa', height: String(HEAD) }, head_block_time: String(now - 2000), last_irreversible_block: String(HEAD - 60) };
  if (method === 'block_store.get_blocks_by_height') {
    const items = [];
    for (let h = params.ancestor_start_height; h < params.ancestor_start_height + params.num_blocks; h += 1) {
      items.push({ block_height: String(h), block_id: `0x1220${h.toString(16)}`, block: { header: { signer: signerAt(HEAD - h), timestamp: String(now - (HEAD - h) * 3000) } } });
    }
    return { block_items: items };
  }
  if (method === 'chain.read_contract') {
    const owner = base58Encode(base64urlToBytes(params.args).slice(2)); // balance_of_arguments: field 1, 25 bytes
    return { result: VHP[owner] === undefined ? '' : uint64Answer(VHP[owner]) };
  }
  throw new Error(`unexpected ${method}`);
}

test('producer report cards', { timeout: 5 * 60_000 }, async (t) => {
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
  const page = await browser.newPage();
  const errors = [];
  const methods = new Set();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
  await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
  const now = Date.now();
  for (const node of ['https://api.koinos.io', 'https://api.koinosblocks.com']) {
    await page.route(`${node}/**`, async (route) => {
      const { method, params } = JSON.parse(route.request().postData());
      methods.add(method);
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: await answer(method, params, now) }) });
    });
  }
  const entries = [];
  for (let i = 10; i >= 1; i -= 1) entries.push({ t: now - i * 3600_000, nodes: {}, alerts: [], confirmed: [], prod: i > 4 ? { [BIG]: 300, [FOGATA]: 190, [QUIET]: 10 } : { [BIG]: 400, [FOGATA]: 100 } });
  await page.route('**/health-board/data/history.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ format: HISTORY_FORMAT, entries }) }));
  await page.route('**/health-board/data/latest.json', (route) => route.fulfill({ status: 404, body: 'none' }));
  await page.goto(`http://127.0.0.1:${port}/health-board/`);
  await page.click('#every > summary');
  // The cards show first and fill in as each producer's VHP arrives: wait for all three, not for the word "VHP",
  // which the "Its VHP was not read" line has too.
  await page.waitForFunction(() => document.querySelectorAll('#producers .card').length === 3
    && !/VHP was not read/.test(document.querySelector('#producers').textContent), null, { timeout: 60_000 });

  const cards = page.locator('#producers .card');
  assert.equal(await cards.count(), 3);
  const text = async (address) => cards.filter({ hasText: address }).textContent();
  assert.match(await text(FOGATA), /Fogata pool.*Burn pool.*Fogata \(Koinos Box\).*250 blocks.*On track.*2,200 VHP, 44\.0% of the producers here.*about 220 blocks\./s);
  assert.match(await text(BIG), /^Producer Producer.*240 blocks.*On track.*about 220 blocks\./s);
  assert.match(await text(QUIET), /10 blocks.*Fewer blocks than its VHP suggests.*about 60 blocks: 50 fewer than that.*Making blocks in 6 of 10 checks/s);
  assert.match(await text(BIG), /Making blocks in 10 of 10 checks over two weeks \(100%\)/);
  assert.doesNotMatch(await page.textContent('#producers'), /missed/i);
  assert.equal(await cards.first().locator('a.addr').getAttribute('rel'), 'noopener noreferrer');
  for (const m of methods) assert.ok(['chain.get_chain_id', 'chain.get_head_info', 'block_store.get_blocks_by_height', 'chain.read_contract'].includes(m), m);
  assert.deepEqual(errors, []);
});
